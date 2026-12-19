/* Session-only exact-profile power guard; never writes the system script.
 * Watcher holds the session flock until its own mount is gone. No PID signals.
 */
#include <sys/mount.h>
#include <poll.h>
#if defined(ASSIST_PRODUCTION_BUILD) && defined(ASSIST_POWER_TRANSPORT_TEST)
#error "Transport-only test bypass is forbidden in production"
#endif
#ifdef ASSIST_POWER_TRANSPORT_TEST
/* Local transport tests only. Production build never defines this macro. */
static int power_refresh(void){return 1;}
static void power_cleanup(int normal){(void)normal;}
static void power_gate(int argc,char **argv){(void)argc;(void)argv;_exit(94);}
#else
#include "assist_power_profile.h"
#ifndef POWER_TARGET
#define POWER_TARGET "/usr/bin/system_sleep_wakeup"
#endif
#ifndef POWER_WAKELOCK
#define POWER_WAKELOCK "/sys/power/wake_lock"
#define POWER_WAKEUNLOCK "/sys/power/wake_unlock"
#endif
static int power_mounted=0;
static unsigned long power_mountid=0;
static pid_t power_owner=0;
static unsigned long long power_start=0;
static char power_dir[PATH_MAX],power_exe[PATH_MAX],power_lockname[96];
static dev_t power_dev;
static ino_t power_ino;

static int power_path(const char *p){
    if(!p || p[0]!='/' || strlen(p)>PATH_MAX-128)return 0;
    for(;*p;p++)if(!isalnum((unsigned char)*p) && !strchr("/._-",*p))return 0;
    return 1;
}
static unsigned long power_mount_id(void){
    FILE *f=fopen("/proc/self/mountinfo","re");if(!f)return ULONG_MAX;
    char *line=NULL;size_t cap=0;unsigned long answer=0;
    while(getline(&line,&cap,f)>0){
        unsigned long id;char target[PATH_MAX];
        if(sscanf(line,"%lu %*u %*s %*s %4095s",&id,target)==2 && !strcmp(target,POWER_TARGET)){
            if(answer){answer=ULONG_MAX;break;} /* Stacked mounts are foreign/ambiguous. */
            answer=id;
        }
    }
    free(line);fclose(f);return answer;
}
static int power_profile(int fd){
    struct stat st;
    if(fstat(fd,&st) || !S_ISREG(st.st_mode) || st.st_uid!=0 || (st.st_mode&022) || st.st_size<=0 || st.st_size>(off_t)POWER_PROFILE_MAX)return 0;
    unsigned char b[POWER_PROFILE_MAX];
    if(lseek(fd,0,SEEK_SET)<0)return 0;
    ssize_t n=read(fd,b,sizeof b);
    for(size_t i=0;i<sizeof power_profiles/sizeof power_profiles[0];i++){
        if(n==(ssize_t)power_profiles[i].length && !memcmp(b,power_profiles[i].bytes,power_profiles[i].length))return (int)i+1;
    }
    return 0;
}
static int power_running_original(void){
    DIR *d=opendir("/proc");if(!d)return 1;
    struct dirent *e;int found=0;
    while((e=readdir(d))){
        char *tail;long p=strtol(e->d_name,&tail,10);if(!*e->d_name || *tail || p<=1 || p==getpid())continue;
        char path[64],buf[8192];snprintf(path,sizeof path,"/proc/%ld/cmdline",p);
        int f=open(path,O_RDONLY|O_CLOEXEC);if(f<0){if(errno!=ENOENT && errno!=ESRCH){found=1;break;}continue;}
        ssize_t n=read(f,buf,sizeof buf-1);close(f);if(n<0){found=1;break;}if(!n)continue;buf[n]=0;
        for(ssize_t pos=0;pos<n;){
            const char *arg=buf+pos;
            const char *name=strrchr(arg,'/');name=name?name+1:arg;
            if(!strcmp(name,"system_sleep_wakeup") || !strcmp(name,"power-original.sh")){found=1;break;}
            pos+=(ssize_t)strlen(arg)+1;
        }
        if(found)break;
    }
    closedir(d);return found;
}
static int power_inode(void){
    struct stat st;
    return !stat(POWER_TARGET,&st) && st.st_dev==power_dev && st.st_ino==power_ino;
}
static int power_owned_mount(void){
    return power_mounted && power_mountid && power_mountid!=ULONG_MAX && power_mount_id()==power_mountid && power_inode();
}
static void power_unlock(void){
    if(!*power_lockname)return;
    int f=open(POWER_WAKEUNLOCK,O_WRONLY|O_CLOEXEC|O_NOFOLLOW);
    if(f>=0){ssize_t ignored=write(f,power_lockname,strlen(power_lockname));(void)ignored;close(f);}
}
static int power_wakelock(long long deadline){
    char text[160];long long left=deadline-nowsec();if(left<=0 || left>TTL)return 0;
    snprintf(text,sizeof text,"%s %lld",power_lockname,left*1000000000LL);
    int f=open(POWER_WAKELOCK,O_WRONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return errno==ENOENT;
    ssize_t n=write(f,text,strlen(text));close(f);return n==(ssize_t)strlen(text);
}
static int power_lease(long long deadline){
    if(!power_owner || !power_start || deadline<=nowsec() || deadline-nowsec()>TTL)return 0;
    char b[128];snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)power_owner,power_start,deadline);
    return atomictext("power.lease",b);
}
static int power_readlease(pid_t *owner,unsigned long long *start,long long *deadline){
    char b[128],extra;long p;unsigned long long t;long long until;
    if(!readtext("power.lease",b,sizeof b) || sscanf(b,"PAP1 %ld %llu %lld %c",&p,&t,&until,&extra)!=3 || p<=1 || p>INT_MAX || !t)return 0;
    *owner=(pid_t)p;*start=t;*deadline=until;return 1;
}
static int power_valid(void){
    pid_t p;unsigned long long t;long long deadline;
    if(!power_readlease(&p,&t,&deadline) || p!=power_owner || t!=power_start || deadline<=nowsec() || deadline-nowsec()>TTL)return 0;
    return procstart(p)==t && sameexe(p) && !kill(p,0);
}
static int power_generation(void){
    pid_t p;unsigned long long t;long long deadline;
    return power_readlease(&p,&t,&deadline) && p==power_owner && t==power_start;
}
static void power_cleanup(int normal){
    if(!power_owner)return;
    if(power_generation()){
        if(normal){char b[128];snprintf(b,sizeof b,"%ld %llu\n",(long)power_owner,power_start);atomictext("power.release",b);}
        unlinkat(rootfd,"power.lease",0);
    }
    if(power_owned_mount())umount2(POWER_TARGET,MNT_DETACH);
    power_unlock();power_mounted=0;
}
static int power_screen_off(void){
    pid_t p=fork();if(p<0)return 0;
    if(!p){
        prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()==1)_exit(125);
        childclose();clearenv();setenv("PATH","/usr/sbin:/usr/bin:/sbin:/bin",1);
        execlp("hal-screen","hal-screen","off",(char*)NULL);_exit(127);
    }
    int status=0;
    for(int i=0;i<100;i++){
        if(waitpid(p,&status,WNOHANG)==p)return WIFEXITED(status) && !WEXITSTATUS(status);
        struct timespec pause={0,20000000};nanosleep(&pause,NULL);
    }
    kill(p,SIGKILL);waitpid(p,&status,0);return 0;
}
static void power_gate(int argc,char **argv){
    unsigned long long p,t;
    if(argc<5 || !number(argv[3],&p) || p<=1 || p>INT_MAX || !number(argv[4],&t) || !t)_exit(94);
    power_owner=(pid_t)p;power_start=t;
    /* Stock dev_suspend turns off the panel before closing WiFi. Preserve
     * that display action while deferring only network shutdown and mem. */
    if(power_valid())power_screen_off();
    while(power_valid())nap();
    /* Old sleep requests are consumed, never replayed at session teardown.
     * Stock RTC/poweroff paths must only run on a future system request. */
    _exit(0);
}
static void power_watch(int fd){
    /* Preinstalled watcher covers a daemon crash at every mount/setup step.
     * Its inherited flock blocks a successor until cleanup completes. */
    closeothers(rootfd,fd); /* Keep lock below by a duplicate in the caller. */
    signal(SIGTERM,SIG_IGN);signal(SIGUSR1,SIG_IGN);signal(SIGINT,SIG_IGN);signal(SIGHUP,SIG_IGN);signal(SIGPIPE,SIG_IGN);
    struct pollfd ready={fd,POLLIN,0};
    int readable=poll(&ready,1,3000);
    unsigned long id=0;ssize_t n=readable>0?read(fd,&id,sizeof id):0;
    if(n==(ssize_t)sizeof id && id && id!=ULONG_MAX){power_mountid=id;power_mounted=1;}
    else if(power_inode()){
        /* Parent died immediately after mount, before sending mount ID.
         * Unique private wrapper inode plus singleton ownership identifies it. */
        power_mountid=power_mount_id();power_mounted=power_mountid && power_mountid!=ULONG_MAX;
    }
    char ack='K';ssize_t ignored=write(fd,&ack,1);(void)ignored;close(fd);
    while(power_valid() && (!power_mounted || power_owned_mount()))nap();
    if(!power_mounted && power_inode()){
        power_mountid=power_mount_id();power_mounted=power_mountid && power_mountid!=ULONG_MAX;
    }
    if(power_owned_mount())umount2(POWER_TARGET,MNT_DETACH);
    power_unlock();close(rootfd);_exit(0);
}
static int power_install(void){
    if(power_mount_id()!=0 || power_running_original())return 0;
    int target=open(POWER_TARGET,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);
    if(target<0)return 0;
    int profile=power_profile(target);if(!profile){close(target);return 0;}
    struct stat before;if(fstat(target,&before)){close(target);return 0;}close(target);
    char link[64];snprintf(link,sizeof link,"/proc/self/fd/%d",rootfd);
    ssize_t n=readlink(link,power_dir,sizeof power_dir-1);if(n<=0)return 0;power_dir[n]=0;
    n=readlink("/proc/self/exe",power_exe,sizeof power_exe-1);if(n<=0)return 0;power_exe[n]=0;
    if(!power_path(power_dir) || !power_path(power_exe))return 0;
    /* Copy the exact matched profile. P5 and X7 stock logic differs. */
    const struct power_profile_entry *approved=&power_profiles[profile-1];
    int original=safeopen("power-original.sh",O_WRONLY|O_CREAT|O_TRUNC);if(original<0)return 0;
    ssize_t wrote=write(original,approved->bytes,approved->length);close(original);
    if(wrote!=(ssize_t)approved->length)return 0;
    power_owner=getpid();power_start=born;
    snprintf(power_lockname,sizeof power_lockname,"penassist-%ld-%llu",(long)power_owner,power_start);
    char wrapper[PATH_MAX*5];
    snprintf(wrapper,sizeof wrapper,"#!/bin/sh\n# PENASSIST_SESSION_POWER_GUARD_V2\nexec '%s' power-gate '%s' %ld %llu \"$@\"\n",power_exe,power_dir,(long)power_owner,power_start);
    if(!atomictext("power-wrapper.sh",wrapper) || fchmodat(rootfd,"power-wrapper.sh",0700,0))return 0;
    struct stat st;if(fstatat(rootfd,"power-wrapper.sh",&st,AT_SYMLINK_NOFOLLOW))return 0;
    power_dev=st.st_dev;power_ino=st.st_ino;
    unlinkat(rootfd,"power.release",0);
    if(!power_lease(endtime) || !power_wakelock(endtime)){power_cleanup(0);return 0;}
    int channel[2];if(socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,channel)){power_cleanup(0);return 0;}
    pid_t watcher=fork();
    if(watcher<0){close(channel[0]);close(channel[1]);power_cleanup(0);return 0;}
    if(!watcher){
        close(channel[0]);
        /* closeothers accepts two descriptors; watcher retains lock by moving
         * it onto stdin, which closeothers intentionally leaves untouched. */
        if(dup2(lockfd,0)<0)_exit(95);
        power_watch(channel[1]);
    }
    close(channel[1]);
    char source[PATH_MAX];snprintf(source,sizeof source,"%s/power-wrapper.sh",power_dir);
    struct stat current;
    int ok=power_mount_id()==0 && !stat(POWER_TARGET,&current) && current.st_dev==before.st_dev && current.st_ino==before.st_ino && !power_running_original();
    int verify=open(POWER_TARGET,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);
    if(verify<0 || power_profile(verify)!=profile)ok=0;
    if(verify>=0)close(verify);
    if(ok && !mount(source,POWER_TARGET,NULL,MS_BIND,NULL)){
        power_mounted=1;power_mountid=power_mount_id();
        ok=power_owned_mount() && !power_running_original();
    }else ok=0;
    if(!ok)power_cleanup(1);
    unsigned long sent=ok?power_mountid:0;
    ssize_t sentn=write(channel[0],&sent,sizeof sent);
    struct pollfd ready={channel[0],POLLIN,0};char ack=0;
    int got=sentn==(ssize_t)sizeof sent && poll(&ready,1,2000)>0 && read(channel[0],&ack,1)==1 && ack=='K';
    close(channel[0]);
    if(!ok || !got){power_cleanup(1);return 0;}
    char state[256];snprintf(state,sizeof state,"PAP1 %ld %llu %lu %llu %llu\n",(long)power_owner,power_start,power_mountid,(unsigned long long)power_dev,(unsigned long long)power_ino);
    if(!atomictext("power.mount",state)){power_cleanup(1);return 0;}
    return 1;
}
static int power_refresh(void){
    return power_mounted && power_owned_mount() && power_generation() && power_lease(endtime) && power_wakelock(endtime);
}
#endif
