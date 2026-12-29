/* Manual LAN fallback. No cloud traffic, no packaged credentials.
 * Executor lifecycle follows assist_device.c; watchdog owns/reaps its group. */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <linux/seccomp.h>
#include <linux/filter.h>
#include <linux/audit.h>
#include <sched.h>
#include <stddef.h>
#include <poll.h>
#include <signal.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <dlfcn.h>
#include <dirent.h>
#define BODY 65536
#define OUT 131072
static volatile sig_atomic_t stop;
static pid_t master;
static int dirfd_, listener, ready=-1;
static char principal[65];
static unsigned mask_, network_;
static void stopped(int s){(void)s;stop=1;}
static long long ms(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return (long long)t.tv_sec*1000+t.tv_nsec/1000000;}
/* Opaque ABI: runtime OpenSSL 1.1/3 and cJSON, no target headers required. */
#define API(R,N,A) static R (*N) A
API(void*,TLS_server_method,(void)); API(void*,SSL_CTX_new,(const void*));
API(int,SSL_CTX_use_certificate_chain_file,(void*,const char*));
API(int,SSL_CTX_use_PrivateKey_file,(void*,const char*,int));
API(int,SSL_CTX_check_private_key,(const void*));
API(int,SSL_CTX_load_verify_locations,(void*,const char*,const char*));
API(void,SSL_CTX_set_verify,(void*,int,void*));
API(long,SSL_CTX_ctrl,(void*,int,long,void*));
API(void*,SSL_new,(void*)); API(int,SSL_set_fd,(void*,int));
API(int,SSL_accept,(void*)); API(long,SSL_get_verify_result,(const void*));
API(void*,SSL_get_peer_certificate,(const void*));
API(int,SSL_read,(void*,void*,int)); API(int,SSL_write,(void*,const void*,int));
API(void,SSL_free,(void*)); API(void,SSL_CTX_free,(void*));
API(void*,X509_get_subject_name,(const void*));
API(int,X509_NAME_get_index_by_NID,(const void*,int,int));
API(void*,X509_NAME_get_entry,(const void*,int));
API(void*,X509_NAME_ENTRY_get_data,(const void*));
API(int,ASN1_STRING_length,(const void*));
API(const unsigned char*,ASN1_STRING_get0_data,(const void*)); API(void,X509_free,(void*));
typedef struct Json {struct Json *next,*prev,*child;int type;char *text;int integer;double number;char *name;} Json;
API(Json*,cJSON_ParseWithOpts,(const char*,const char**,int));
API(void,cJSON_Delete,(Json*));
static int libraries(void){
 void *s=dlopen("libssl.so.3",RTLD_NOW|RTLD_LOCAL);if(!s)s=dlopen("libssl.so.1.1",RTLD_NOW|RTLD_LOCAL);
 void *j=dlopen("libcjson.so.1",RTLD_NOW|RTLD_LOCAL);if(!j)j=dlopen("libcjson.so",RTLD_NOW|RTLD_LOCAL);
 if(!s||!j)return 0;
#define LOAD(N,H) do{*(void**)(&N)=dlsym(H,#N);if(!N)return 0;}while(0)
 LOAD(TLS_server_method,s);LOAD(SSL_CTX_new,s);LOAD(SSL_CTX_use_certificate_chain_file,s);LOAD(SSL_CTX_use_PrivateKey_file,s);
 LOAD(SSL_CTX_check_private_key,s);LOAD(SSL_CTX_load_verify_locations,s);LOAD(SSL_CTX_set_verify,s);LOAD(SSL_CTX_ctrl,s);
 LOAD(SSL_new,s);LOAD(SSL_set_fd,s);LOAD(SSL_accept,s);LOAD(SSL_get_verify_result,s);
 *(void**)(&SSL_get_peer_certificate)=dlsym(s,"SSL_get1_peer_certificate");
 if(!SSL_get_peer_certificate)LOAD(SSL_get_peer_certificate,s);
 LOAD(SSL_read,s);LOAD(SSL_write,s);LOAD(SSL_free,s);LOAD(SSL_CTX_free,s);
 LOAD(X509_get_subject_name,s);LOAD(X509_NAME_get_index_by_NID,s);LOAD(X509_NAME_get_entry,s);LOAD(X509_NAME_ENTRY_get_data,s);
 LOAD(ASN1_STRING_length,s);LOAD(ASN1_STRING_get0_data,s);LOAD(X509_free,s);
 LOAD(cJSON_ParseWithOpts,j);LOAD(cJSON_Delete,j);return 1;
}
static int securefile(const char *n){
 int f=openat(dirfd_,n,O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK);struct stat s;
 if(f<0)return -1;
 if(fstat(f,&s)||!S_ISREG(s.st_mode)||s.st_uid||s.st_nlink!=1||(s.st_mode&077)||s.st_size>1048576){close(f);return -1;}return f;
}
static int directory(const char *path){
 if(path[0]!='/'||strlen(path)>4095)return 0;
 char b[4096];strcpy(b,path);int d=open("/",O_RDONLY|O_DIRECTORY|O_CLOEXEC);char *save,*p=strtok_r(b,"/",&save);
 if(!p){close(d);return 0;}
 while(p){if(!strcmp(p,".")||!strcmp(p,"..")){close(d);return 0;}int n=openat(d,p,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);close(d);if(n<0)return 0;d=n;p=strtok_r(NULL,"/",&save);}
 struct stat s;if(fstat(d,&s)||s.st_uid||!S_ISDIR(s.st_mode)||(s.st_mode&0777)!=0700){close(d);return 0;}dirfd_=d;
 int f=securefile("principal");if(f<0)return 0;ssize_t n=read(f,principal,65);close(f);if(n<1||n>64)return 0;
 principal[n]=0;for(int i=0;i<n;i++)if(!principal[i]||!strchr("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-",principal[i]))return 0;
 return 1;
}
static int localip(const char *ip,struct in_addr *a){
 if(inet_pton(AF_INET,ip,a)!=1)return 0;
 struct ifaddrs *all;if(getifaddrs(&all))return 0;int ok=0;
 for(struct ifaddrs *i=all;i;i=i->ifa_next){if(!i->ifa_addr||!i->ifa_netmask||i->ifa_addr->sa_family!=AF_INET||!(i->ifa_flags&IFF_UP))continue;
 unsigned v=((struct sockaddr_in*)i->ifa_addr)->sin_addr.s_addr;
 if(v!=a->s_addr)continue;
 unsigned h=ntohl(v);if(h==0x7f000001){mask_=htonl(0xff000000);network_=htonl(0x7f000000);ok=1;break;}
 if((h&0xffff0000)!=0xc0a80000||strncmp(i->ifa_name,"wlan",4))continue;
 mask_=((struct sockaddr_in*)i->ifa_netmask)->sin_addr.s_addr;network_=v&mask_;
 if(mask_&&ntohl(mask_)>=0xffff0000)ok=1;
 }freeifaddrs(all);return ok;
}
static int peer(void *ssl){
 if(SSL_get_verify_result(ssl))return 0;
 void *x=SSL_get_peer_certificate(ssl);if(!x)return 0;void *n=X509_get_subject_name(x);int i=X509_NAME_get_index_by_NID(n,13,-1),ok=0;
 if(i>=0&&X509_NAME_get_index_by_NID(n,13,i)<0){void *v=X509_NAME_ENTRY_get_data(X509_NAME_get_entry(n,i));int z=ASN1_STRING_length(v);ok=z==(int)strlen(principal)&&!memcmp(ASN1_STRING_get0_data(v),principal,(size_t)z);}
 X509_free(x);return ok;
}
static int filter(void){
#if defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
#elif defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
#else
#error Unsupported architecture
#endif
#define DENY(N) BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,(N),0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM)
 struct sock_filter b[]={BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,arch)),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,ARCH,1,0),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL),BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),
 BPF_JUMP(BPF_JMP|BPF_JSET|BPF_K,0x40000000U,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL),
 DENY(SYS_setsid),DENY(SYS_setpgid),DENY(SYS_unshare),DENY(SYS_setns),DENY(SYS_ptrace),DENY(SYS_bpf),DENY(SYS_prctl),
#ifdef SYS_clone3
 DENY(SYS_clone3),
#endif
 BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_clone,0,3),BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,args[0])),BPF_JUMP(BPF_JMP|BPF_JSET|BPF_K,CLONE_NEWNS|CLONE_NEWCGROUP|CLONE_NEWUTS|CLONE_NEWIPC|CLONE_NEWUSER|CLONE_NEWPID|CLONE_NEWNET,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)};
 struct sock_fprog p={(unsigned short)(sizeof b/sizeof b[0]),b};
 (void)p;
 if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0))return 0;
#ifdef RELAY_TEST_FORCE_PTRACE
 errno=EINVAL;return -1;
#else
 if(!prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&p))return 1;
 return errno==EINVAL?-1:0;
#endif
}
#include "internal_lan_relay_trace.h"
static void closeexcept(int a,int b){
 DIR *d=opendir("/proc/self/fd");if(!d)_exit(125);
 int keep=dirfd(d);struct dirent *e;
 while((e=readdir(d))){char *end;long f=strtol(e->d_name,&end,10);if(*e->d_name&&!*end&&f>=3&&f!=a&&f!=b&&f!=keep)close((int)f);}
 closedir(d);
}
static void writeall(int f,const void *b,size_t n){const char *p=b;while(n){ssize_t z=write(f,p,n);if(z<0&&errno==EINTR)continue;if(z<=0)return;p+=z;n-=(size_t)z;}}
/* Watchdog is command's parent: keeps leader PID reserved until group is killed. */
static void watchdog(int control,int result,const char *cmd,int timeout){
 closeexcept(control,result);fcntl(result,F_SETFL,fcntl(result,F_GETFL)&~O_NONBLOCK);
 stop=0;signal(SIGTERM,stopped);int q[2],mode[2];if(pipe2(q,O_CLOEXEC|O_NONBLOCK)||pipe2(mode,O_CLOEXEC|O_NONBLOCK))_exit(125);
 struct trace_state trace={0};int backend=0;
 pid_t owner=getpid(),p=fork();if(p<0)_exit(125);
 if(!p){close(mode[0]);prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()!=owner)_exit(125);if(setpgid(0,0))_exit(125);
 int f=fcntl(q[1],F_GETFL);fcntl(q[1],F_SETFL,f&~O_NONBLOCK);dup2(q[1],1);dup2(q[1],2);int z=open("/dev/null",O_RDONLY);if(z<0)_exit(125);dup2(z,0);closeexcept(mode[1],-1);
 chdir("/");clearenv();setenv("PATH","/usr/sbin:/usr/bin:/sbin:/bin",1);setenv("HOME","/",1);umask(077);
 struct rlimit l={32,32};setrlimit(RLIMIT_CPU,&l);l.rlim_cur=l.rlim_max=128;setrlimit(RLIMIT_NOFILE,&l);l.rlim_cur=l.rlim_max=0;setrlimit(RLIMIT_CORE,&l);
 int protection=filter();if(!protection)_exit(125);
 if(protection<0){if(ptrace(PTRACE_TRACEME,0,0,0))_exit(125);writeall(mode[1],"T",1);close(mode[1]);raise(SIGSTOP);}
 else{writeall(mode[1],"S",1);close(mode[1]);}
 execl("/bin/sh","sh","-c",cmd,(char*)NULL);_exit(127);}
 setpgid(p,p);close(mode[1]);close(q[1]);char out[OUT*2+256],buf[2048];size_t total=0;int trunc=0,timed=0,status=0;long long end=ms()+timeout*1000;
 for(;;){for(int k=0;k<32;k++){ssize_t n=read(q[0],buf,sizeof buf);if(n<=0)break;for(ssize_t j=0;j<n;j++){if(total<OUT){static const char h[]="0123456789abcdef";unsigned c=(unsigned char)buf[j];out[total*2]=h[c>>4];out[total*2+1]=h[c&15];total++;}else trunc=1;}}
 if(!backend){char m;ssize_t n=read(mode[0],&m,1);if(n==1){backend=m=='T'?2:1;if(backend==2){trace.root=p;trace_add(&trace,p,1,1);}}}
 if(backend==2){trace_tick(&trace);if(trace.failed||trace.rootdone){status=trace.status;break;}}
 else{siginfo_t si;memset(&si,0,sizeof si);waitid(P_PID,(id_t)p,&si,WEXITED|WNOHANG|WNOWAIT);if(si.si_pid==p)break;}
 struct pollfd f={control,POLLIN,0};poll(&f,1,backend==2?0:10);if(stop||ms()>=end||f.revents){timed=1;break;}
 }
 close(mode[0]);
 if(backend==2){trace_kill(&trace);status=trace.status;}
 else{kill(-p,SIGKILL);kill(p,SIGKILL);waitpid(p,&status,0);}
 for(;;){ssize_t n=read(q[0],buf,sizeof buf);if(n<=0)break;for(ssize_t j=0;j<n;j++){if(total<OUT){static const char h[]="0123456789abcdef";unsigned c=(unsigned char)buf[j];out[total*2]=h[c>>4];out[total*2+1]=h[c&15];total++;}else trunc=1;}}
 close(q[0]);out[total*2]=0;char head[160];int code=trace.failed?125:timed?124:WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);
 int n=snprintf(head,sizeof head,"{\"exit\":%d,\"truncated\":%s,\"output_hex\":\"",code,trunc?"true":"false");writeall(result,head,(size_t)n);writeall(result,out,total*2);writeall(result,"\"}",2);_exit(0);
}
static void response(void *s,int code,const char *body){char h[256];size_t n=strlen(body);int z=snprintf(h,sizeof h,"HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n",code,code==200?"OK":"Rejected",n);if(SSL_write(s,h,z)!=z)return;while(n){int w=SSL_write(s,body,(int)n);if(w<=0)return;body+=w;n-=(size_t)w;}}
static int request(void *ssl,char *path,char *body){
 char h[8193];size_t n=0;while(n<sizeof h-1){int z=SSL_read(ssl,h+n,1);if(z!=1)return 0;n++;if(n>=4&&!memcmp(h+n-4,"\r\n\r\n",4))break;}
 h[n]=0;if(n<4||memcmp(h+n-4,"\r\n\r\n",4))return 0;
 char *e=strstr(h,"\r\n");if(!e)return 0;*e=0;
 if(!strcmp(h,"POST /exec HTTP/1.1"))strcpy(path,"exec");else if(!strcmp(h,"POST /end HTTP/1.1"))strcpy(path,"end");else return 0;
 size_t len=0;int have=0,host=0;char *p=e+2;
 while(*p&&strcmp(p,"\r\n")){e=strstr(p,"\r\n");if(!e)return 0;*e=0;char *colon=strchr(p,':');if(!colon||p[0]==' '||p[0]=='\t')return 0;*colon++=0;while(*colon==' '||*colon=='\t')colon++;
 if(!strcasecmp(p,"Content-Length")){if(have++||!*colon)return 0;for(char *t=colon;*t;t++)if(*t<'0'||*t>'9')return 0;char *t;unsigned long v=strtoul(colon,&t,10);if(*t||v>BODY)return 0;len=(size_t)v;}
 else if(!strcasecmp(p,"Transfer-Encoding")||!strcasecmp(p,"Expect"))return 0;
 else if(!strcasecmp(p,"Host")){if(host++||!*colon)return 0;}
 p=e+2;}
 if(!have||host!=1)return 0;
 size_t got=0;while(got<len){int z=SSL_read(ssl,body+got,(int)(len-got));if(z<=0)return 0;got+=(size_t)z;}body[len]=0;if(memchr(body,0,len))return 0;return 1;
}
static int command(const char *body,char **cmd,int *timeout,Json **root,int ending){
 const char *end=NULL;*root=cJSON_ParseWithOpts(body,&end,1);if(!*root||((*root)->type&255)!=64)return 0;
 int seen=0;*timeout=30;*cmd=NULL;
 for(Json *j=(*root)->child;j;j=j->next){if(!j->name)return 0;
 if(!strcmp(j->name,"cmd")&&!ending){if(seen&1||((j->type&255)!=16)||!j->text||!j->text[0]||strlen(j->text)>BODY-128)return 0;seen|=1;*cmd=j->text;}
 else if(!strcmp(j->name,"timeout")&&!ending){if(seen&2||(j->type&255)!=8||j->number<1||j->number>30||j->number!=(double)(int)j->number)return 0;seen|=2;*timeout=(int)j->number;}
 else return 0;}
 /* cJSON stores strings as C text: disallow encoded NUL rather than truncate. */
 for(const char *p=body;*p;p++)if(*p=='\\'){if(!strncmp(p,"\\u0000",6))return 0;if(p[1])p++;}
 return ending||*cmd;
}
static void connection(void *ctx,int fd){
 stop=0;signal(SIGTERM,stopped);prctl(PR_SET_PDEATHSIG,SIGTERM);if(getppid()!=master)_exit(0);alarm(5);
 struct timeval tv={5,0};setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&tv,sizeof tv);setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&tv,sizeof tv);
 void *ssl=SSL_new(ctx);if(!ssl||SSL_set_fd(ssl,fd)!=1||SSL_accept(ssl)!=1||!peer(ssl))_exit(0);
 char path[8],body[BODY+1];if(!request(ssl,path,body)){response(ssl,400,"{\"error\":\"request\"}");_exit(0);}
 char *cmd=NULL;int timeout;Json *root=NULL;int ending=!strcmp(path,"end");
 if(!command(body,&cmd,&timeout,&root,ending)){if(root)cJSON_Delete(root);response(ssl,400,"{\"error\":\"json\"}");_exit(0);}
 if(ending){response(ssl,200,"{\"ended\":true}");kill(master,SIGTERM);_exit(0);}
 alarm(35);int lock=openat(dirfd_,"exec.lock",O_RDWR|O_CREAT|O_NOFOLLOW|O_CLOEXEC,0600);struct stat st;
 if(lock<0||fstat(lock,&st)||!S_ISREG(st.st_mode)||st.st_uid||st.st_nlink!=1||(st.st_mode&077)||flock(lock,LOCK_EX|LOCK_NB)){response(ssl,409,"{\"error\":\"busy\"}");_exit(0);}
 int ctrl[2],out[2];if(pipe2(ctrl,O_CLOEXEC)||pipe2(out,O_CLOEXEC|O_NONBLOCK))_exit(125);
 pid_t w=fork();if(w<0)_exit(125);if(!w){close(ctrl[1]);close(out[0]);watchdog(ctrl[0],out[1],cmd,timeout);}
 close(ctrl[0]);close(out[1]);cJSON_Delete(root);memset(body,0,sizeof body);
 char result[OUT*2+256];size_t used=0;long long until=ms()+32000;int eof=0;
 while(!stop&&ms()<until){struct pollfd f={out[0],POLLIN,0};poll(&f,1,20);ssize_t z=read(out[0],result+used,sizeof result-1-used);if(z>0)used+=(size_t)z;else if(!z){eof=1;break;}if(used==sizeof result-1)break;}
 close(ctrl[1]);close(out[0]);waitpid(w,NULL,0);if(!eof||stop)response(ssl,503,"{\"error\":\"cancelled\"}");else {result[used]=0;response(ssl,200,result);}SSL_free(ssl);_exit(0);
}
int main(int argc,char **argv){
 pid_t controller=getppid();
 signal(SIGTERM,stopped);signal(SIGINT,stopped);signal(SIGCHLD,SIG_DFL);signal(SIGHUP,SIG_IGN);
 if(controller<=1||prctl(PR_SET_PDEATHSIG,SIGTERM)||getppid()!=controller)return 6;
 if(argc<5||argc>6||strcmp(argv[1],"run")||geteuid()){fprintf(stderr,"usage (root): relay run DIR IP PORT [readyfd]\n");return 2;}
 if(!directory(argv[2])||!libraries()){fprintf(stderr,"private directory or TLS/JSON runtime unavailable\n");return 3;}
 struct in_addr ip;if(!localip(argv[3],&ip))return 4;char *tail;long port=strtol(argv[4],&tail,10);if(!*argv[4]||*tail||port<1||port>65535)return 4;
 if(argc==6){long r=strtol(argv[5],&tail,10);if(!*argv[5]||*tail||r<3||r>65535||fcntl((int)r,F_GETFD)<0)return 4;ready=(int)r;}
 void *ctx=SSL_CTX_new(TLS_server_method());if(!ctx)return 5;
 /* TLS1.2 minimum; disable TLS tickets and TLS1.2 session cache/resumption.
  * Every request uses a fresh full handshake and current certificate validity. */
 if(SSL_CTX_ctrl(ctx,123,0x0303,NULL)!=1)return 5;
 SSL_CTX_ctrl(ctx,44,0,NULL); /* SSL_SESS_CACHE_OFF */
 int f[3];const char *names[]={"server.crt","server.key","client-ca.pem"};char files[3][64];
 for(int i=0;i<3;i++){f[i]=securefile(names[i]);if(f[i]<0)return 5;snprintf(files[i],sizeof files[i],"/proc/self/fd/%d",f[i]);}
 if(SSL_CTX_use_certificate_chain_file(ctx,files[0])!=1||SSL_CTX_use_PrivateKey_file(ctx,files[1],1)!=1||SSL_CTX_check_private_key(ctx)!=1||SSL_CTX_load_verify_locations(ctx,files[2],NULL)!=1)return 5;
 for(int i=0;i<3;i++)close(f[i]);
 SSL_CTX_set_verify(ctx,3,NULL);
 /* Disable TLS1.3 tickets too (SSL_CTX_set_num_tickets is a function in 1.1.1+). */
 void *lib=dlopen("libssl.so.3",RTLD_NOW|RTLD_LOCAL);if(!lib)lib=dlopen("libssl.so.1.1",RTLD_NOW|RTLD_LOCAL);
 int (*tickets)(void*,size_t)=NULL;unsigned long(*options)(void*,unsigned long)=NULL;*(void**)(&options)=dlsym(lib,"SSL_CTX_set_options");if(!options||!(options(ctx,0x00004000UL)&0x00004000UL))return 5;*(void**)(&tickets)=dlsym(lib,"SSL_CTX_set_num_tickets");if(!tickets||tickets(ctx,0)!=1)return 5;
 if(getsid(0)!=getpid()&&setsid()<0)return 6;
 umask(077);signal(SIGPIPE,SIG_IGN);signal(SIGTERM,stopped);signal(SIGINT,stopped);prctl(PR_SET_CHILD_SUBREAPER,1);
 listener=socket(AF_INET,SOCK_STREAM|SOCK_CLOEXEC,0);if(listener<0)return 6;struct sockaddr_in a={.sin_family=AF_INET,.sin_port=htons((unsigned short)port),.sin_addr=ip};
 if(bind(listener,(struct sockaddr*)&a,sizeof a)||listen(listener,4))return 6;
 master=getpid();
 if(ready>=0){writeall(ready,"READY\n",6);close(ready);ready=-1;}
 pid_t workers[4]={0};
 while(!stop){for(int i=0;i<4;i++)if(workers[i]&&waitpid(workers[i],NULL,WNOHANG)==workers[i])workers[i]=0;
 struct pollfd p={listener,POLLIN,0};if(poll(&p,1,100)<=0)continue;struct sockaddr_in remote;socklen_t n=sizeof remote;int c=accept4(listener,(struct sockaddr*)&remote,&n,SOCK_CLOEXEC);if(c<0)continue;
 if((remote.sin_addr.s_addr&mask_)!=network_){close(c);continue;}int slot;for(slot=0;slot<4&&workers[slot];slot++){}if(slot==4){close(c);continue;}
 pid_t w=fork();if(!w){close(listener);connection(ctx,c);}if(w>0)workers[slot]=w;close(c);
 }
 close(listener);for(int i=0;i<4;i++)if(workers[i])kill(workers[i],SIGTERM);
 /* Workers close watchdog control pipes; watchdogs finish group cleanup first. */
 while(waitpid(-1,NULL,0)>0||errno==EINTR){}SSL_CTX_free(ctx);close(dirfd_);return 0;
}
