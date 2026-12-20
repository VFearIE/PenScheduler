/* Parent side of the isolated transport. The optional glibc ELF is embedded
 * after the static ELF and a fixed trailer, so existing packaging stays valid. */
#include <stdint.h>
static pid_t transport_pid=0;
static int transport_in=-1,transport_out=-1,transport_disabled=0;
static int response_ttl_request=0,response_waited=0,poll_wait=0;
struct transport_request { uint32_t action,length,timeout; };
struct transport_response { uint32_t result,length,ttl_request,waited; };
static void transport_close(void) {
    if(transport_in>=0)close(transport_in);
    if(transport_out>=0)close(transport_out);
    transport_in=transport_out=-1;
    if(transport_pid>0){kill(transport_pid,SIGKILL);while(waitpid(transport_pid,NULL,0)<0&&errno==EINTR){}}
    transport_pid=0;
}
static int transport_io(int fd,void *buf,size_t size,int writing,long long until,const char *action) {
    char *p=buf;
    while(size){
        controls();
        if((stopflag&&strcmp(action,"stop"))||nowsec()>=until||(endtime&&nowsec()>=endtime))return 0;
        ssize_t n=writing?write(fd,p,size):read(fd,p,size);
        if(n>0){p+=n;size-=(size_t)n;continue;}
        if(!n)return 0;
        if(errno==EINTR)continue;
        if(errno!=EAGAIN&&errno!=EWOULDBLOCK)return 0;
        struct timespec tick={0,20000000};nanosleep(&tick,NULL);
    }
    return 1;
}
static int transport_start(void) {
    if(transport_pid>0)return 1;
    if(transport_disabled)return 0;
    transport_disabled=1;
    int elf=open("/proc/self/exe",O_RDONLY|O_CLOEXEC);if(elf<0)return 0;
    struct stat st;unsigned char trailer[16];uint64_t length=0;
    if(fstat(elf,&st)||st.st_size<16||pread(elf,trailer,16,st.st_size-16)!=16||memcmp(trailer,"PSATRN12",8)){close(elf);return 0;}
    memcpy(&length,trailer+8,8);
    if(!length||length>524288||length>(uint64_t)st.st_size-16){close(elf);return 0;}
    unlinkat(rootfd,"transport.new",0);
    int out=safeopen("transport.new",O_WRONLY|O_CREAT|O_EXCL);
    if(out<0){close(elf);return 0;}
    unsigned char block[8192];uint64_t copied=0;int ok=1;
    while(copied<length){size_t n=length-copied;if(n>sizeof block)n=sizeof block;
        if(pread(elf,block,n,st.st_size-16-(off_t)length+(off_t)copied)!=(ssize_t)n||write(out,block,n)!=(ssize_t)n){ok=0;break;}copied+=n;
    }
    close(elf);if(fchmod(out,0700))ok=0;close(out);
    int executable=ok?openat(rootfd,"transport.new",O_RDONLY|O_NOFOLLOW|O_CLOEXEC):-1;
    if(executable<0){unlinkat(rootfd,"transport.new",0);return 0;}
    int input[2],output[2];
    if(pipe2(input,O_CLOEXEC)){close(executable);return 0;}
    if(pipe2(output,O_CLOEXEC)){close(executable);close(input[0]);close(input[1]);return 0;}
    transport_pid=fork();
    if(!transport_pid){
        prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()==1)_exit(125);
        dup2(input[0],0);dup2(output[1],1);
        int null=open("/dev/null",O_WRONLY);if(null>=0){dup2(null,2);if(null>2)close(null);}
        if(fchdir(rootfd))_exit(125);
        closeothers(executable,-1);clearenv();setenv("PATH","/usr/sbin:/usr/bin:/sbin:/bin",1);setenv("HOME","/",1);
        execl("./transport.new","assist-transport",base,cafile,(char*)NULL);_exit(127);
    }
    close(executable);close(input[0]);close(output[1]);
    /* The file remains private and linked until the exec handshake: this also
     * works under PRoot, whose /proc/self/fd emulation needs the pathname. */
    if(transport_pid<0){unlinkat(rootfd,"transport.new",0);transport_pid=0;close(input[1]);close(output[0]);return 0;}
    transport_in=input[1];transport_out=output[0];
    fcntl(transport_in,F_SETFL,O_NONBLOCK);fcntl(transport_out,F_SETFL,O_NONBLOCK);
    uint32_t ready=0;
    int ready_ok=transport_io(transport_out,&ready,sizeof ready,0,nowsec()+2,"register")&&ready==0x50534132;
    unlinkat(rootfd,"transport.new",0);
    if(!ready_ok){transport_close();return 0;}
    transport_disabled=0;atomictext("transport.status","libcurl-reuse\n");return 1;
}
/* -2 means unavailable BEFORE any request bytes were sent: safe curl fallback.
 * A broken in-flight pipe is never retried with the same sequence/action. */
static int transport_request(const char *action,char *payload,char *response,size_t size) {
    if(!transport_start())return -2;
    static const char *actions[]={"register","poll","renew","result","stop"};
    unsigned i=0;while(i<5&&strcmp(action,actions[i]))i++;
    if(i==5)return -1;
    struct transport_request req={i,(uint32_t)strlen(payload),(uint32_t)(poll_wait?16:7)};
    long long until=nowsec()+(poll_wait?17:8);
    struct transport_response res;
    if(!transport_io(transport_in,&req,sizeof req,1,until,action)||
       !transport_io(transport_in,payload,req.length,1,until,action)||
       !transport_io(transport_out,&res,sizeof res,0,until,action)||res.length>=size||res.length>RESP||res.result>255||
       !transport_io(transport_out,response,res.length,0,until,action)){
        transport_close();transport_disabled=1;return -1;
    }
    response[res.length]=0;response_ttl_request=res.ttl_request==1;response_waited=res.waited==1;
    return (int)res.result;
}
