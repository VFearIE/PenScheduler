/* PenAssist 1.1.0: POSIX/Linux detached consent-session daemon.
 * Crypto/TLS is exclusively curl's verified HTTPS implementation. No listener.
 * Build: cc -std=c11 -O2 -Wall -Wextra -Werror -o assist-device assist_device.c
 */
#define _GNU_SOURCE
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <sys/socket.h>
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <time.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <limits.h>
#include <dirent.h>

#define TTL 7200
#define OUTMAX 32768
#define CMDMAX 4096
#define RESP 10000
static int rootfd=-1, lockfd=-1;
static volatile sig_atomic_t stopflag=0, renewflag=0;
static int renew_pending=0;
static char sid[65], secret[65], code[7], phase[20]="waiting";
static char base[512], cafile[PATH_MAX], device_board[65];
static long long endtime=0, request_at=0;
static unsigned long long sequence=0;
static unsigned long long born=0;
static pid_t command_pid=0;

static long long nowsec(void) {
    struct timespec t;
    if(clock_gettime(CLOCK_BOOTTIME,&t)) _exit(90);
    return t.tv_sec;
}
static void sigstop(int n) { (void)n; stopflag=1; }
static void sigrenew(int n) { (void)n; /* Control file is authoritative; signal only interrupts wait. */ }
static void nap(void) { struct timespec t={1,0}; nanosleep(&t,NULL); }
static int validtoken(const char *s) {
    size_t n=strlen(s);
    if(n<32 || n>64) return 0;
    for(size_t i=0;i<n;i++) if(!isalnum((unsigned char)s[i]) && s[i]!='_' && s[i]!='-')return 0;
    return 1;
}
static int number(const char *s, unsigned long long *out) {
    if(!*s || strlen(s)>15)return 0;
    for(const char *p=s;*p;p++)if(!isdigit((unsigned char)*p))return 0;
    *out=strtoull(s,NULL,10);return 1;
}
static unsigned long long procstart(pid_t p) {
    char name[64], buf[4096];
    snprintf(name,sizeof name,"/proc/%ld/stat",(long)p);
    int f=open(name,O_RDONLY|O_CLOEXEC);if(f<0)return 0;
    ssize_t n=read(f,buf,sizeof(buf)-1);close(f);if(n<=0)return 0;buf[n]=0;
    char *q=strrchr(buf,')');if(!q || q[1]!=' ')return 0;
    q+=2;if(*q=='Z' || *q=='X')return 0;
    for(int field=3;field<22;field++){q=strchr(q,' ');if(!q)return 0;q++;}
    return strtoull(q,NULL,10);
}
static int sameexe(pid_t p) {
    char name[64]; struct stat a,b;
    snprintf(name,sizeof name,"/proc/%ld/exe",(long)p);
    return !stat(name,&a) && !stat("/proc/self/exe",&b) && a.st_ino==b.st_ino && a.st_dev==b.st_dev;
}
static int safeopen(const char *name,int flags) {
    int f=openat(rootfd,name,flags|O_CLOEXEC|O_NOFOLLOW,0600);
    struct stat st;
    if(f<0)return -1;
    if(fstat(f,&st) || !S_ISREG(st.st_mode) || st.st_uid!=geteuid() || st.st_nlink!=1 || (st.st_mode&077)) {close(f);return -1;}
    return f;
}
static int atomictext(const char *name,const char *text) {
    char tmp[64];snprintf(tmp,sizeof tmp,"%s.new",name);
    unlinkat(rootfd,tmp,0);
    int f=safeopen(tmp,O_WRONLY|O_CREAT|O_EXCL);if(f<0)return 0;
    size_t n=strlen(text);ssize_t w=write(f,text,n);close(f);
    if(w!=(ssize_t)n){unlinkat(rootfd,tmp,0);return 0;}
    return !renameat(rootfd,tmp,rootfd,name);
}
static int readtext(const char *name,char *buf,size_t size) {
    int f=safeopen(name,O_RDONLY);if(f<0)return 0;
    ssize_t n=read(f,buf,size-1);close(f);if(n<0)return 0;buf[n]=0;return 1;
}
static void controls(void) {
    char b[128],action[16];long p;unsigned long long start;
    if(!readtext("control",b,sizeof b))return;
    if(sscanf(b,"%ld %llu %15s",&p,&start,action)==3 && p==getpid() && start==born){
        if(!strcmp(action,"cancel"))stopflag=1;
        else if(!strcmp(action,"renew"))renewflag=1;
    }
    unlinkat(rootfd,"control",0);
}
static int livepid(pid_t *p,unsigned long long *start) {
    char b[128];long pid;
    if(!readtext("pid",b,sizeof b) || sscanf(b,"%ld %llu",&pid,start)!=2 || pid<=1 || pid>INT_MAX)return 0;
    *p=(pid_t)pid;
    return *start && procstart(*p)==*start && sameexe(*p) && !kill(*p,0);
}
static int cleanup_complete(void);
static int session_idle(void) {
    /* The daemon and its cleanup watcher share this lock. Missing/untrusted PID
     * metadata is not proof that cleanup is complete (nor permission to signal). */
    int f=safeopen("lock",O_RDWR);
    if(f<0)return errno==ENOENT && cleanup_complete()?1:-1;
    int rc=flock(f,LOCK_EX|LOCK_NB),saved=errno;
    int clean=!rc && cleanup_complete();
    close(f);
    if(!rc)return clean?1:-1;
    return saved==EWOULDBLOCK || saved==EAGAIN?0:-1;
}
static int validated_signal(pid_t p,unsigned long long start,int sig) {
    /* pidfd closes the final PID reuse window on kernels which provide it. */
#ifdef SYS_pidfd_open
    int fd=(int)syscall(SYS_pidfd_open,p,0);
    if(fd>=0){
        int ok=procstart(p)==start && sameexe(p);
        int rc=ok?(int)syscall(SYS_pidfd_send_signal,fd,sig,NULL,0):-1;
        close(fd);return rc==0;
    }
#endif
    return procstart(p)==start && sameexe(p) && !kill(p,sig);
}
static int setup(const char *path) {
    if(strlen(path)>=PATH_MAX || path[0]!='/')return 0;
    /* Caller supplies a private app data subdirectory; reject symlink components. */
    char copy[PATH_MAX];strcpy(copy,path);
    int d=open("/",O_RDONLY|O_DIRECTORY|O_CLOEXEC);if(d<0)return 0;
    char *save=NULL,*part=strtok_r(copy,"/",&save);
    while(part){
        if(!strcmp(part,".") || !strcmp(part,"..")){close(d);return 0;}
        char *next=strtok_r(NULL,"/",&save);
        if(!next && mkdirat(d,part,0700) && errno!=EEXIST){close(d);return 0;}
        int n=openat(d,part,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);close(d);if(n<0)return 0;
        d=n;part=next;
    }
    struct stat st;
    if(fstat(d,&st) || st.st_uid!=geteuid() || (st.st_mode&077)){close(d);return 0;}
    rootfd=d;return 1;
}
static void statusfile(const char *state) {
    char b[256];long long left=endtime?endtime-nowsec():0;if(left<0)left=0;
    snprintf(b,sizeof b,"PSA1\n%ld\n%llu\n%s\n%s\n%lld\n%lld\n%s\n",(long)getpid(),born,state,code,endtime,left,phase);
    if(!atomictext("state",b))stopflag=1;
}
static void nullio(void) {
    int f=open("/dev/null",O_RDWR|O_CLOEXEC);
    if(f>=0){dup2(f,0);dup2(f,1);dup2(f,2);if(f>2)close(f);}
}
static void closeothers(int keep1,int keep2) {
    DIR *d=opendir("/proc/self/fd");
    if(!d)_exit(93);
    int directoryfd=dirfd(d);struct dirent *e;
    while((e=readdir(d))){
        char *tail=NULL;long fd=strtol(e->d_name,&tail,10);
        if(*e->d_name && !*tail && fd>=3 && fd!=directoryfd && fd!=keep1 && fd!=keep2)close((int)fd);
    }
    closedir(d);
}
static void childclose(void) { closeothers(-1,-1); }
static int validurl(const char *s) {
    if(strncmp(s,"https://",8) || strlen(s)>450 || !s[8])return 0;
    for(const char *p=s+8;*p;p++)if(!(isalnum((unsigned char)*p) || strchr(".-:/",*p)))return 0;
    return s[strlen(s)-1]!='/' && !strstr(s+8,"//");
}
static int validca(const char *s) {
    if(!*s)return 1;
    if(s[0]!='/' || strlen(s)>=PATH_MAX)return 0;
    for(const char *p=s;*p;p++)if(!(isalnum((unsigned char)*p)||strchr("/._-",*p)))return 0;
    return 1;
}
static void identify_board(void){
    int pipes[2];if(pipe2(pipes,O_CLOEXEC|O_NONBLOCK))return;
    pid_t p=fork();if(p<0){close(pipes[0]);close(pipes[1]);return;}
    if(!p){dup2(pipes[1],1);childclose();execlp("get_pcba_version","get_pcba_version",(char*)NULL);_exit(127);}
    close(pipes[1]);int status=0,done=0;
    for(int i=0;i<100;i++){if(waitpid(p,&status,WNOHANG)==p){done=1;break;}struct timespec t={0,10000000};nanosleep(&t,NULL);}
    if(!done){kill(p,SIGKILL);waitpid(p,&status,0);}
    char b[128];ssize_t n=read(pipes[0],b,sizeof b-1);close(pipes[0]);
    if(n<=0||!done||!WIFEXITED(status)||WEXITSTATUS(status))return;
    b[n]=0;size_t len=strcspn(b,"\r\n");if(!len||len>64)return;
    for(size_t i=0;i<len;i++)if(!isalnum((unsigned char)b[i])&&!strchr("_.-",b[i]))return;
    memcpy(device_board,b,len);device_board[len]=0;
}
#include "assist_transport_parent.h"
static int request(const char *action,const char *extra,char *response,size_t size) {
    request_at=nowsec();response_ttl_request=response_waited=0;poll_wait=0;
    /* Leave time for the finite response near the hard local deadline. */
    if(!strcmp(action,"poll")){
        long long available=endtime-request_at-3;
        if(available>0)poll_wait=available>10?10:(int)available;
    }
    char payload[OUTMAX*2+1024], conf[PATH_MAX+4096];
    if(!strcmp(action,"register"))snprintf(payload,sizeof payload,"board=%s",device_board);
    else snprintf(payload,sizeof payload,"session=%s&token=%s&seq=%llu&board=%s%s",sid,secret,++sequence,device_board,extra?extra:"");
    if(poll_wait){size_t n=strlen(payload);snprintf(payload+n,sizeof payload-n,"&wait=%d",poll_wait);}
    int reused=transport_request(action,payload,response,size);
    if(reused!=-2){memset(payload,0,sizeof payload);return reused;}
    /* Optional worker/library unavailable: original curl short-poll transport. */
    poll_wait=0;char *wait_field=strstr(payload,"&wait=");if(wait_field)*wait_field=0;
    atomictext("transport.status","curl-shortpoll\n");
    if(!atomictext("request",payload))return -1;
    snprintf(conf,sizeof conf,
        "silent\nshow-error\nfail\nproto = \"=https\"\nproto-redir = \"=https\"\n"
        "tlsv1.2\nconnect-timeout = 4\nmax-time = 7\nmax-filesize = 10000\n"
        "url = \"%s/assist/v1/device/%s\"\nrequest = \"POST\"\n"
        "header = \"Content-Type: application/x-www-form-urlencoded\"\n"
        "data-binary = \"@request\"\n%s%s%s",base,action,*cafile?"cacert = \"":"",cafile,*cafile?"\"\n":"");
    if(!atomictext("curl.conf",conf))return -1;
    int out=safeopen("response",O_WRONLY|O_CREAT|O_TRUNC);if(out<0)return -1;
    pid_t p=fork();if(p<0){close(out);return -1;}
    if(!p){
        prctl(PR_SET_PDEATHSIG,SIGKILL); if(getppid()==1)_exit(125);
        fchdir(rootfd);dup2(out,1);close(out);
        int n=open("/dev/null",O_RDWR);if(n>=0){dup2(n,0);dup2(n,2);if(n>2)close(n);}
        childclose();
        clearenv();
        setenv("PATH","/usr/sbin:/usr/bin:/sbin:/bin",1);
        setenv("HOME","/",1);
        /* -q prevents reading unreviewed ~/.curlrc; no redirects, no TLS bypass. */
        execlp("curl","curl","-q","--config","curl.conf",(char*)NULL);_exit(127);
    }
    close(out);int status=0;long long until=nowsec()+8;
    for(;;){
        controls();
        pid_t w=waitpid(p,&status,WNOHANG);if(w==p)break;
        if(w<0 && errno!=EINTR)return -1;
        if((stopflag && strcmp(action,"stop")) || nowsec()>=until || (endtime && nowsec()>=endtime)){
            kill(p,SIGKILL);waitpid(p,&status,0);return -1;
        }
        /* A one-second reap interval used to add up to a second to EVERY
         * HTTP response, including command delivery and result upload. */
        struct timespec t={0,50000000};nanosleep(&t,NULL);
    }
    unlinkat(rootfd,"request",0);unlinkat(rootfd,"curl.conf",0);
    if(!WIFEXITED(status) || WEXITSTATUS(status))return WIFEXITED(status)?WEXITSTATUS(status):-1;
    return readtext("response",response,size)?0:-1;
}
static int parse(char *buf,int registration,char *cid,char *script,int *timeout) {
    char *line[10],*p=buf;
    for(int i=0;i<10;i++){line[i]=p;p=strchr(p,'\n');if(!p)return 0;*p++=0;}
    if(*p || strcmp(line[0],"PSA1"))return 0;
    unsigned long long seq,left,t;
    if(!number(line[1],&seq) || seq!=(registration?0:sequence) || !validtoken(line[2]) || !validtoken(line[3]))return 0;
    if(!registration && strcmp(line[2],sid))return 0;
    if(strlen(line[4])!=6 || strspn(line[4],"0123456789")!=6)return 0;
    if(!number(line[5],&left) || left>TTL || !left)return 0;
    if(strcmp(line[6],"paired") && strcmp(line[6],"waiting") && strcmp(line[6],"code_expired"))return 0;
    if(!number(line[8],&t) || t>8)return 0;
    if(strcmp(line[7],"-") && (!validtoken(line[7]) || !t || strcmp(line[6],"paired")))return 0;
    size_t n=strlen(line[9]);
    if(strcmp(line[7],"-")){
        if(!n || n>CMDMAX*2 || n%2 || strspn(line[9],"0123456789abcdef")!=n)return 0;
        for(size_t i=0;i<n;i+=2){unsigned int v;if(sscanf(line[9]+i,"%2x",&v)!=1 || !v)return 0;script[i/2]=(char)v;}
        script[n/2]=0;
    }else if(strcmp(line[9],"-") || t)return 0;
    strcpy(sid,line[2]);strcpy(secret,line[3]);strcpy(code,line[4]);strcpy(phase,line[6]);strcpy(cid,line[7]);
    /* Conservative server-relative expiry never extends a local session except renewal. */
    long long candidate=request_at+(long long)left-1;
    /* Never fork an executor at or beyond the conservative local deadline. */
    if(candidate<=nowsec())return 0;
    if(registration || !endtime || candidate<endtime || renew_pending)endtime=candidate;
    renew_pending=0;
    *timeout=(int)t;return 1;
}
static int execute(const char *script,int timeout,char *hex,int *truncated) {
    hex[0]=0;
    if(stopflag || nowsec()>=endtime || timeout<1 || timeout>8)return 124;
    int pipes[2];if(pipe2(pipes,O_CLOEXEC|O_NONBLOCK))return 125;
    pid_t p=fork();if(p<0){close(pipes[0]);close(pipes[1]);return 125;}
    if(!p){
        prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()==1)_exit(125);
        setpgid(0,0);
        int flags=fcntl(pipes[1],F_GETFL);fcntl(pipes[1],F_SETFL,flags&~O_NONBLOCK);
        dup2(pipes[1],1);dup2(pipes[1],2);close(pipes[0]);close(pipes[1]);
        int n=open("/dev/null",O_RDONLY);if(n>=0){dup2(n,0);if(n>2)close(n);}
        childclose();chdir("/");clearenv();
        setenv("PATH","/usr/sbin:/usr/bin:/sbin:/bin",1);setenv("HOME","/",1);setenv("TERM","dumb",1);
        struct rlimit limit={16,16};setrlimit(RLIMIT_CPU,&limit);
        limit.rlim_cur=limit.rlim_max=128;setrlimit(RLIMIT_NOFILE,&limit);
        limit.rlim_cur=limit.rlim_max=0;setrlimit(RLIMIT_CORE,&limit);
        umask(077);execl("/bin/sh","sh","-c",script,(char*)NULL);_exit(127);
    }
    setpgid(p,p);command_pid=p;close(pipes[1]);
    long long deadline=nowsec()+timeout;if(endtime<deadline)deadline=endtime;
    size_t total=0;int status=0,done=0,timed=0;unsigned char buf[2048];
    for(;;){
        controls();
        for(int rounds=0;rounds<32;rounds++){
            ssize_t n=read(pipes[0],buf,sizeof buf);if(n<=0)break;
            for(ssize_t i=0;i<n;i++){
                if(total<OUTMAX){static const char digits[]="0123456789abcdef";hex[total*2]=digits[buf[i]>>4];hex[total*2+1]=digits[buf[i]&15];total++;}
                else *truncated=1;
            }
        }
        if(!done){pid_t w=waitpid(p,&status,WNOHANG);if(w==p)done=1;}
        if(stopflag || nowsec()>=deadline){timed=1;break;}
        if(done)break;
        /* Brief read polling keeps cancellation responsive without busy loops. */
        struct timespec t={0,20000000};nanosleep(&t,NULL);
    }
    kill(-p,SIGKILL);if(!done)waitpid(p,&status,0);
    /* Drain final already-buffered bytes after killing descendants. */
    for(;;){ssize_t n=read(pipes[0],buf,sizeof buf);if(n<=0)break;for(ssize_t i=0;i<n;i++){if(total<OUTMAX){static const char d[]="0123456789abcdef";hex[2*total]=d[buf[i]>>4];hex[2*total+1]=d[buf[i]&15];total++;}else *truncated=1;}}
    close(pipes[0]);command_pid=0;hex[total*2]=0;
    return timed?124:WIFEXITED(status)?WEXITSTATUS(status):128+(WIFSIGNALED(status)?WTERMSIG(status):0);
}
static void renewal_ack(void){
    char ack[128];snprintf(ack,sizeof ack,"%ld %llu\n",(long)getpid(),born);
    atomictext("renew.ack",ack);
}
#include "assist_power.h"
static int cleanup_complete(void) {
#ifndef ASSIST_POWER_TRANSPORT_TEST
    /* Fail closed if our private wrapper is still the mounted target. A stale
     * metadata file is harmless; a live mount must never be reported ENDED.
     * This read-only check does not unmount or touch any third-party mount. */
    struct stat wrapper,target;
    if(!fstatat(rootfd,"power-wrapper.sh",&wrapper,AT_SYMLINK_NOFOLLOW)){
        if(!S_ISREG(wrapper.st_mode) || wrapper.st_uid!=geteuid())return 0;
        if(!stat(POWER_TARGET,&target)){
            if(target.st_dev==wrapper.st_dev && target.st_ino==wrapper.st_ino)return 0;
        }else if(errno!=ENOENT)return 0;
    }else if(errno!=ENOENT)return 0;
    /* The mount can outlive an unlinked wrapper; also check its recorded inode.
     * This only detects our residue and never removes a foreign replacement. */
    char mounted[256];long owner;unsigned long long stamp,dev,ino;unsigned long id;char extra;
    struct stat metadata;
    if(!fstatat(rootfd,"power.mount",&metadata,AT_SYMLINK_NOFOLLOW)){
        if(!readtext("power.mount",mounted,sizeof mounted) ||
           sscanf(mounted,"PAP1 %ld %llu %lu %llu %llu %c",&owner,&stamp,&id,&dev,&ino,&extra)!=5)return 0;
        if(!stat(POWER_TARGET,&target)){
            if((unsigned long long)target.st_dev==dev && (unsigned long long)target.st_ino==ino)return 0;
        }else if(errno!=ENOENT)return 0;
    }else if(errno!=ENOENT)return 0;
    struct stat lease;
    if(!fstatat(rootfd,"power.lease",&lease,AT_SYMLINK_NOFOLLOW)){
        pid_t owner;unsigned long long start;long long deadline;
        if(!power_readlease(&owner,&start,&deadline))return 0;
        if(procstart(owner)==start && sameexe(owner) && !kill(owner,0))return 0;
        /* Dead-owner metadata alone cannot keep a timed-out lease active. */
    }else if(errno!=ENOENT)return 0;
#endif
    return 1;
}
static void daemonrun(void) {
    born=procstart(getpid());char b[128];snprintf(b,sizeof b,"%ld %llu\n",(long)getpid(),born);
    if(!born || !atomictext("pid",b))_exit(91);
    signal(SIGTERM,sigstop);signal(SIGINT,sigstop);signal(SIGHUP,SIG_IGN);signal(SIGUSR1,sigrenew);signal(SIGPIPE,SIG_IGN);
    statusfile("connecting");char response[RESP+1],cid[65],script[CMDMAX+1];int timeout=0;
    if(request("register",NULL,response,sizeof response) || !parse(response,1,cid,script,&timeout) || stopflag)goto finish;
    int protected=0;
#ifdef ASSIST_POWER_TRANSPORT_TEST
    atomictext("power.status","local-test-transport-only\n");
#else
    protected=power_install();
    if(!protected)atomictext("power.status","unsupported\n");
    else atomictext("power.status","protected\n");
#endif
    statusfile("connected");int delay=1;
    while(!stopflag && nowsec()<endtime){
        controls();if(stopflag)break;
        int renewing=renewflag;renewflag=0;
        if(renewing)renew_pending=1;
        long long previous=endtime;
        int rc=request(renewing?"renew":"poll",NULL,response,sizeof response);
        if(rc){
            if(rc==22)break; /* HTTP rejection: revoked, expired or invalid. */
            statusfile("reconnecting");
            for(int i=0;i<delay && !stopflag && nowsec()<endtime;i++){controls();nap();}
            if(delay<8)delay*=2;
            continue;
        }
        if(stopflag)break;
        if(renewing)endtime=0;
        int awaiting_renewal=renew_pending;
        char previous_secret[sizeof secret];strcpy(previous_secret,secret);
        if(!parse(response,0,cid,script,&timeout)){memset(previous_secret,0,sizeof previous_secret);endtime=previous;break;}
        int renewed=awaiting_renewal && strcmp(previous_secret,secret);
        memset(previous_secret,0,sizeof previous_secret);
        /* Unknown/busy stock profiles retain normal network/reconnect behavior.
         * An installed protection which is lost still ends the session safely. */
        if(protected && !power_refresh())break;
        delay=1;statusfile("connected");
        int pace=!response_waited;
        if(renewed)renewal_ack();
        if(strcmp(cid,"-")){
            pace=0;
            char hex[OUTMAX*2+1],extra[OUTMAX*2+256];int trunc=0;
            int exitcode=execute(script,timeout,hex,&trunc);memset(script,0,sizeof script);
            if(stopflag || nowsec()>=endtime)break;
            snprintf(extra,sizeof extra,"&command=%s&status=%d&truncated=%d&output=%s",cid,exitcode,trunc,hex);
            memset(hex,0,sizeof hex);
            rc=request("result",extra,response,sizeof response);memset(extra,0,sizeof extra);
            if(rc){
                if(rc==22)break;
                statusfile("reconnecting");
                continue; /* Never replay an execution when result acknowledgement is lost. */
            }
            if(!parse(response,0,cid,script,&timeout))break;
            statusfile("connected");
        }
        if(!stopflag && nowsec()<endtime && pace)nap();
    }
finish:
    if(command_pid>0)kill(-command_pid,SIGKILL);
    power_cleanup(1);
    if(*sid){long long old=endtime;endtime=0;request("stop",NULL,response,sizeof response);endtime=old;}
    transport_close();
    memset(secret,0,sizeof secret);code[0]=0;endtime=0;statusfile("ended");
    const char *files[]={"request","response","curl.conf","pid","control",NULL};
    for(int i=0;files[i];i++)unlinkat(rootfd,files[i],0);
    /* Watcher shares this flock description and retains it through cleanup. */
    close(lockfd);close(rootfd);_exit(0);
}
int main(int argc,char **argv) {
    umask(077);
    struct rlimit core={0,0};setrlimit(RLIMIT_CORE,&core);
    if(argc<3 || (strcmp(argv[1],"start") && strcmp(argv[1],"status") && strcmp(argv[1],"renew") && strcmp(argv[1],"cancel") && strcmp(argv[1],"renew-status") && strcmp(argv[1],"power-gate")))return 2;
    if(geteuid()!=0 || !setup(argv[2])){puts("ERROR");return 3;}
    if(!strcmp(argv[1],"power-gate")){power_gate(argc,argv);return 0;}
    if(!strcmp(argv[1],"start")){
        if(argc<4 || argc>5 || !validurl(argv[3]) || !validca(argc==5?argv[4]:"")){puts("ERROR");return 2;}
        strcpy(base,argv[3]);if(argc==5)strcpy(cafile,argv[4]);
        lockfd=safeopen("lock",O_RDWR|O_CREAT);if(lockfd<0){puts("ERROR");return 3;}
        if(flock(lockfd,LOCK_EX|LOCK_NB)){puts("ALREADY");return 0;}
        if(!cleanup_complete()){puts("ERROR");return 3;}
#ifndef ASSIST_POWER_TRANSPORT_TEST
        /* Invalidate all previous gates before registration or network I/O. */
        unlinkat(rootfd,"power.release",0);unlinkat(rootfd,"power.lease",0);
#endif
        /* Fork twice and detach: app exit/death/HUP never ends this authorized session. */
        pid_t p=fork();if(p<0)return 4;
        if(p){close(lockfd);close(rootfd);puts("STARTED");return 0;}
        if(setsid()<0)_exit(92);
        p=fork();if(p<0)_exit(92);if(p)_exit(0);
        nullio();chdir("/");
        closeothers(rootfd,lockfd);
        identify_board();daemonrun();return 0;
    }
    pid_t p=0;unsigned long long start=0;
    if(!livepid(&p,&start)){
        int idle=session_idle();
        puts(idle>0?"ENDED":idle==0?"PENDING":"ERROR");return idle<0?3:0;
    }
    if(!strcmp(argv[1],"status")){
        char b[512];if(!readtext("state",b,sizeof b)){puts("CONNECTING");return 0;}
        /* Return fresh remaining time, independent of app clock and screen state. */
        long pid;unsigned long long recorded;char state[32],digits[8],pair[16];long long deadline,left;
        if(sscanf(b,"PSA1\n%ld\n%llu\n%31[^\n]\n%7[^\n]\n%lld\n%lld\n%15s",&pid,&recorded,state,digits,&deadline,&left,pair)!=7 || pid!=p || recorded!=start){puts("CONNECTING");return 0;}
        left=deadline?deadline-nowsec():0;if(left<0)left=0;
        printf("PSA1\n%s\n%s\n%lld\n%s\n",state,digits,left,pair);return 0;
    }
    if(!strcmp(argv[1],"renew-status")){
        char ack[128];long owner;unsigned long long stamp;
        int ok=readtext("renew.ack",ack,sizeof ack) && sscanf(ack,"%ld %llu",&owner,&stamp)==2 && owner==p && stamp==start;
        puts(ok?"CONFIRMED":"PENDING");return 0;
    }
    const char *action=!strcmp(argv[1],"renew")?"renew":"cancel";
    if(!strcmp(action,"renew"))unlinkat(rootfd,"renew.ack",0);
    char control[128];snprintf(control,sizeof control,"%ld %llu %s\n",(long)p,start,action);
    if(!atomictext("control",control)){puts("ERROR");return 3;}
    /* Notification is an optimization; validated control file remains authoritative. */
    validated_signal(p,start,!strcmp(action,"renew")?SIGUSR1:SIGTERM);
    puts("OK");return 0;
}
