/* Unprivileged unit/fault tests: all mount/sysfs effects are intercepted. */
#define _GNU_SOURCE
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/mount.h>
#include <sys/mman.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <errno.h>
#include <assert.h>
static const char *fake_target;
#define POWER_TARGET fake_target
#define POWER_WAKELOCK "/not-a-real-wakelock"
#define POWER_WAKEUNLOCK "/not-a-real-wakeunlock"
static unsigned long fake_id=0;
static int unmounts=0;
static int *watch_unmounts;
static FILE *mock_fopen(const char *path,const char *mode){
    if(!strcmp(path,"/proc/self/mountinfo")){
        FILE *f=tmpfile();assert(f);
        if(fake_id)fprintf(f,"%lu 1 0:1 / %s rw - tmpfs tmpfs rw\n",fake_id,fake_target);
        rewind(f);return f;
    }
    return fopen(path,mode);
}
static int mock_umount2(const char *path,int flags){
    assert(!strcmp(path,fake_target));assert(flags==MNT_DETACH);unmounts++;if(watch_unmounts)(*watch_unmounts)++;fake_id=0;return 0;
}
static int mock_mount(const char *a,const char *b,const char *c,unsigned long d,const void *e){
    (void)a;(void)b;(void)c;(void)d;(void)e;assert(!"no test may mount");return -1;
}
#define fopen mock_fopen
#define umount2 mock_umount2
#define mount mock_mount
#define main assist_application_main
#include "assist_device.c"
#undef main
#undef fopen
#undef umount2
#undef mount
#undef execv

static void writefile(const char *name,const void *buf,size_t n){
    int f=safeopen(name,O_CREAT|O_TRUNC|O_WRONLY);assert(f>=0);assert(write(f,buf,n)==(ssize_t)n);close(f);
}
static void record(const char *text){assert(atomictext("power.lease",text));}
int main(void){
    char tmp[]="/tmp/assist-power-test-XXXXXX";assert(mkdtemp(tmp));assert(setup(tmp));
    char target[PATH_MAX];snprintf(target,sizeof target,"%s/target",tmp);fake_target=target;
    writefile("target","x",1);struct stat st;assert(!stat(target,&st));
    power_owner=getpid();born=power_start=procstart(getpid());assert(born);
    power_dev=st.st_dev;power_ino=st.st_ino;power_mountid=fake_id=71;power_mounted=1;
    assert(power_owned_mount());fake_id=72;assert(!power_owned_mount());power_cleanup(0);assert(!unmounts);
    power_mounted=1;power_mountid=fake_id=71;power_ino++;assert(!power_owned_mount());power_cleanup(0);assert(!unmounts);power_ino--;
    power_mounted=1;assert(power_lease(nowsec()+60));assert(power_valid());
    power_cleanup(1);assert(unmounts==1 && !power_valid());
    assert(power_lease(nowsec()+10));assert(power_valid());
    char b[128];snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)getpid(),born,nowsec());record(b);assert(!power_valid());
    snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)getpid(),born,nowsec()+TTL+1);record(b);assert(!power_valid());
    snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)getpid(),born+1,nowsec()+30);record(b);assert(!power_valid());
    power_mounted=1;fake_id=71;power_cleanup(1);assert(unmounts==2);assert(power_generation()==0);
    char current[128];assert(readtext("power.lease",current,sizeof current));assert(!strcmp(current,b)); /* New generation survives. */
    snprintf(b,sizeof b,"PAP1 %ld %llu %lld extra\n",(long)getpid(),born,nowsec()+30);record(b);assert(!power_valid());
    pid_t child=fork();assert(child>=0);if(!child)_exit(0);waitpid(child,NULL,0);
    snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)child,born,nowsec()+30);record(b);assert(!power_valid());
    writefile("profile",power_original_p5,sizeof power_original_p5);int f=safeopen("profile",O_RDONLY);assert(f>=0 && power_profile(f)==1);close(f);
    writefile("profile",power_original_x7,sizeof power_original_x7);f=safeopen("profile",O_RDONLY);assert(f>=0 && power_profile(f)==2);close(f);
    writefile("profile","#!/bin/sh\necho foreign\n",23);f=safeopen("profile",O_RDONLY);assert(f>=0 && !power_profile(f));close(f);
    assert(power_lease(nowsec()+2));fake_id=71;
    watch_unmounts=mmap(NULL,sizeof(int),PROT_READ|PROT_WRITE,MAP_SHARED|MAP_ANONYMOUS,-1,0);assert(watch_unmounts!=MAP_FAILED);*watch_unmounts=0;
    int channel[2];assert(!socketpair(AF_UNIX,SOCK_STREAM,0,channel));
    child=fork();assert(child>=0);
    if(!child){close(channel[0]);power_mounted=0;power_watch(channel[1]);_exit(96);}
    close(channel[1]);unsigned long id=71;assert(write(channel[0],&id,sizeof id)==sizeof id);char ack;assert(read(channel[0],&ack,1)==1 && ack=='K');close(channel[0]);
    int status;assert(waitpid(child,&status,0)==child && WIFEXITED(status) && !WEXITSTATUS(status));assert(*watch_unmounts==1);
    /* Parent crashes before mount-ID handoff: watcher discovers only its inode. */
    assert(power_lease(nowsec()+1));assert(!socketpair(AF_UNIX,SOCK_STREAM,0,channel));fake_id=71;*watch_unmounts=0;
    child=fork();assert(child>=0);if(!child){close(channel[0]);power_mounted=0;power_watch(channel[1]);_exit(96);}
    close(channel[0]);close(channel[1]);assert(waitpid(child,&status,0)==child && WIFEXITED(status) && !WEXITSTATUS(status));assert(*watch_unmounts==1);
    /* Foreign replacement and later generation: no foreign unmount, no wait. */
    assert(power_lease(nowsec()+30));assert(!socketpair(AF_UNIX,SOCK_STREAM,0,channel));fake_id=72;*watch_unmounts=0;
    child=fork();assert(child>=0);if(!child){close(channel[0]);power_mounted=1;power_mountid=71;power_watch(channel[1]);_exit(96);}
    close(channel[1]);id=71;assert(write(channel[0],&id,sizeof id)==sizeof id);assert(read(channel[0],&ack,1)==1);close(channel[0]);
    assert(waitpid(child,&status,0)==child && WIFEXITED(status) && !WEXITSTATUS(status));assert(!*watch_unmounts);
    /* Consumed old requests must not run RTC/poweroff after cancellation. */
    writefile("power-original.sh",power_original_x7,sizeof power_original_x7);writefile("lock","",0);
    assert(power_lease(nowsec()+20));power_cleanup(1);*watch_unmounts=0;
    char pidarg[32],startarg[32];snprintf(pidarg,sizeof pidarg,"%ld",(long)power_owner);snprintf(startarg,sizeof startarg,"%llu",power_start);
    char *gateargs[]={"assist","power-gate",tmp,pidarg,startarg,"sleep","argument2",NULL};
    child=fork();assert(child>=0);if(!child){power_gate(7,gateargs);_exit(97);}
    assert(waitpid(child,&status,0)==child && WIFEXITED(status) && WEXITSTATUS(status)==0);assert(*watch_unmounts==0);
    /* Old gate cannot replay after successor changes the generation. */
    snprintf(b,sizeof b,"PAP1 %ld %llu %lld\n",(long)getpid(),born+1,nowsec()+30);record(b);unlinkat(rootfd,"power.release",0);*watch_unmounts=0;
    child=fork();assert(child>=0);if(!child){power_gate(7,gateargs);_exit(97);}
    assert(waitpid(child,&status,0)==child && WIFEXITED(status) && !WEXITSTATUS(status));assert(!*watch_unmounts);
    munmap(watch_unmounts,sizeof(int));watch_unmounts=NULL;
    /* ENDED requires the shared cleanup lock and no live private guard. */
    unlinkat(rootfd,"power.lease",0);assert(cleanup_complete());assert(session_idle()==1);
    int held=safeopen("lock",O_RDWR);assert(held>=0 && !flock(held,LOCK_EX|LOCK_NB));
    assert(session_idle()==0);close(held);assert(session_idle()==1);
    assert(power_lease(nowsec()+20));assert(!cleanup_complete());unlinkat(rootfd,"power.lease",0);
    assert(!linkat(rootfd,"target",rootfd,"power-wrapper.sh",0));assert(!cleanup_complete());
    char mountstate[256];snprintf(mountstate,sizeof mountstate,"PAP1 %ld %llu 71 %llu %llu\n",(long)getpid(),born,(unsigned long long)st.st_dev,(unsigned long long)st.st_ino);
    assert(atomictext("power.mount",mountstate));unlinkat(rootfd,"power-wrapper.sh",0);
    assert(!cleanup_complete()); /* Unlinked private wrapper still mounted. */
    assert(!renameat(rootfd,"target",rootfd,"old-target"));writefile("target","restored",8);
    assert(cleanup_complete()); /* Stale metadata, different restored inode. */
    /* No sudo, real mounts, sysfs writes or device networking used. */
    const char *files[]={"target","old-target","profile","power.lease","power.release","power.mount","power-original.sh","lock",NULL};for(int i=0;files[i];i++)unlinkat(rootfd,files[i],0);
    close(rootfd);rmdir(tmp);
    puts("PASS power: lease/cancel/expiry/dead owner/new generation/foreign mount+inode/profile/watcher");return 0;
}
