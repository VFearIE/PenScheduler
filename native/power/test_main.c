#define POWER_TEST
#include "awake.c"
/* Filesystem + signals are mocked; proc PID/start/executable identity stays real.
 * PRoot ptrace masks job-stop state; live stock tests exercise actual signals. */
static void test_proc_state(char *state,pid_t p){char path[128];snprintf(path,sizeof path,"/tmp/psawake-unit/stopped-%ld",(long)p);*state=access(path,F_OK)==0?'T':'S';}
#undef kill
static int test_signal(pid_t p,int sig){char path[128];snprintf(path,sizeof path,"/tmp/psawake-unit/stopped-%ld",(long)p);
 if(sig==SIGSTOP){int fd=open(path,O_WRONLY|O_CREAT,0600);if(fd<0)return -1;close(fd);return 0;}
 if(sig==SIGCONT){if(access("/tmp/psawake-unit/fail-cont",F_OK)==0){errno=EPERM;return -1;}unlink(path);return 0;}if(sig==SIGUSR1)return 0;return kill(p,sig);
}
#define kill test_signal
static unsigned long test_mount_id(void){char b[64];return textfile("/tmp/psawake-unit/mount-id",b,sizeof b)?strtoul(b,NULL,10):0;}
static int test_mount(const char *source,const char *target,const char *type,unsigned long flags,const void *data){
 (void)type;(void)flags;(void)data;
 if(access("/tmp/psawake-unit/fail-mount",F_OK)==0){errno=EPERM;return -1;}
 if(rename(target,"/tmp/psawake-unit/original"))return -1;
 if(link(source,target)){rename("/tmp/psawake-unit/original",target);return -1;}
 int fd=open("/tmp/psawake-unit/mount-id",O_WRONLY|O_CREAT|O_TRUNC,0600);if(fd<0)return -1;int ok=write_complete(fd,"77\n",3);close(fd);return ok?0:-1;
}
static int test_umount(const char *target,int flags){(void)flags;
 if(access("/tmp/psawake-unit/fail-umount",F_OK)==0){errno=EBUSY;return -1;}
 if(unlink(target)||rename("/tmp/psawake-unit/original",target))return -1;
 unlink("/tmp/psawake-unit/mount-id");return 0;
}
