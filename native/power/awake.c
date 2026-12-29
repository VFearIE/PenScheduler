#define _GNU_SOURCE
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/mount.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <fcntl.h>
#include <dirent.h>
#include <unistd.h>
#include <signal.h>
#include <poll.h>
#include <time.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>
#include <ctype.h>
#include "profiles.h"
#include "input_config_match.h"
#include "sleep_process.h"
#include "idle_capability.h"
#include "template_identity.h"

/* No stock sleep or display command is executed, even during rollback. */
#ifndef POWER_TEST
#define PROC "/proc"
#define SYS "/sys"
#define STOCK "/usr/bin/system_sleep_wakeup"
#define INPUT "/usr/bin/input-event-daemon"
#define CONFIG "/etc/input-event-daemon.conf"
#define HANDLE "/usr/bin/input-event-handle"
#define RECOVERY "/usr/bin/system_post_wakeup"
#else
#include "test_backend.h"
#endif
#ifndef POWER_TEST
#define INPUT_IDLE_RESTORE "/usr/bin/hal-gsensor"
#else
#define INPUT_IDLE_RESTORE "/tmp/psawake-unit/hal-gsensor"
#endif

#define VERSION "PSAW113"
#define MAXTTL 3600
static int rootfd=-1,lockfd=-1;
static char rootdir[PATH_MAX],exepath[PATH_MAX],bootid[64];
static const char *reason="idle";
static volatile sig_atomic_t stopping;
static int prof=-1;
static unsigned char actual_compatible[1024];
static size_t actual_compatible_n;
static char actual_compatible_hex[2049];
#define CAPABILITY_PROFILE (-2)
static unsigned char *cap_sleep,*cap_config;
static size_t cap_sleep_n,cap_config_n;
struct process {pid_t pid; unsigned long long start,dev,ino; char state;};
struct owners {int user; pid_t pid; unsigned long long start; long long until;};
struct tx {struct process idle; dev_t wrapper_dev; ino_t wrapper_ino; unsigned long mountid; int stop_intent,mount_intent; pid_t service; unsigned long long service_start;};
static struct tx *tx;
static long long mono(void){struct timespec t;clock_gettime(CLOCK_BOOTTIME,&t);return t.tv_sec;}
static void pause_ms(int ms){struct timespec t={ms/1000,(ms%1000)*1000000};nanosleep(&t,NULL);}
static int safe_path(const char *p){
 if(!p || *p!='/' || strlen(p)>PATH_MAX-128 || strstr(p,"//"))return 0;
 const char *s=p;for(;*p;p++)if(!isalnum((unsigned char)*p)&&!strchr("/._-",*p))return 0;
 for(p=s;*p;p++)if(*p=='/' && (p[1]=='.' && (p[2]=='/' || !p[2] || (p[2]=='.' && (p[3]=='/' || !p[3])))))return 0;
 return 1;
}
static ssize_t readfile(const char *path,void *b,size_t cap){int f=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return -1;ssize_t n=read(f,b,cap);close(f);return n;}
static int textfile(const char *path,char *b,size_t cap){ssize_t n=readfile(path,b,cap-1);if(n<0)return 0;b[n]=0;return 1;}
static int localread(const char *name,char *b,size_t cap){int f=openat(rootfd,name,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return 0;struct stat st;int ok=!fstat(f,&st)&&S_ISREG(st.st_mode)&&st.st_uid==0&&!(st.st_mode&077);ssize_t n=ok?read(f,b,cap-1):-1;close(f);if(n<0)return 0;b[n]=0;return 1;}
static int atom(const char *name,const char *text){
 char tmp[128];snprintf(tmp,sizeof tmp,".%s.%ld",name,(long)getpid());
 int f=openat(rootfd,tmp,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600);if(f<0)return 0;
 size_t n=strlen(text);int ok=write(f,text,n)==(ssize_t)n&&!fsync(f);close(f);
 if(ok)ok=!renameat(rootfd,tmp,rootfd,name);
 if(!ok)unlinkat(rootfd,tmp,0);else fsync(rootfd);return ok;
}
static int secure_root(const char *path){
 if(geteuid()!=0 || !safe_path(path))return 0;
 int fd=open("/",O_RDONLY|O_DIRECTORY|O_CLOEXEC);if(fd<0)return 0;
 char copy[PATH_MAX];snprintf(copy,sizeof copy,"%s",path+1);char *save=NULL,*part=strtok_r(copy,"/",&save);
 while(part){char *next=strtok_r(NULL,"/",&save);int n=openat(fd,part,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW);
  if(n<0 && errno==ENOENT && !next){if(!mkdirat(fd,part,0700))n=openat(fd,part,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW);}
  close(fd);if(n<0)return 0;fd=n;part=next;
 }
 struct stat st;if(fstat(fd,&st)||st.st_uid!=0||(st.st_mode&077)){close(fd);return 0;}
 rootfd=fd;snprintf(rootdir,sizeof rootdir,"%s",path);return 1;
}
static int lockfile(const char *name,int nonblock){int f=openat(rootfd,name,O_RDWR|O_CREAT|O_CLOEXEC|O_NOFOLLOW,0600);if(f<0)return -1;struct stat s;if(fstat(f,&s)||!S_ISREG(s.st_mode)||s.st_uid!=0||(s.st_mode&077)||flock(f,LOCK_EX|(nonblock?LOCK_NB:0))){close(f);return -1;}return f;}
static int procinfo(pid_t p,struct process *out){
 char path[128],b[4096];snprintf(path,sizeof path,PROC"/%ld/stat",(long)p);if(!textfile(path,b,sizeof b))return 0;
 char *end=strrchr(b,')');if(!end || end[1]!=' ')return 0;char state=end[2];unsigned long long start=0;
 char *s=end+2,*save=NULL,*t=strtok_r(s," ",&save);for(int field=3;t;field++,t=strtok_r(NULL," ",&save))if(field==22){start=strtoull(t,NULL,10);break;}
 if(!start)return 0;snprintf(path,sizeof path,PROC"/%ld/exe",(long)p);struct stat st;if(stat(path,&st))return 0;
 out->pid=p;out->start=start;out->dev=st.st_dev;out->ino=st.st_ino;out->state=state;
#ifdef POWER_TEST
 test_proc_state(&out->state,p);
#endif
 return state!='Z' && state!='X';
}
static int sameprocess(struct process *p){struct process q;return procinfo(p->pid,&q)&&q.start==p->start&&q.dev==p->dev&&q.ino==p->ino;}
static int signal_owned(struct process *p,int sig){
 if(!sameprocess(p))return 0;
#if defined(SYS_pidfd_open) && !defined(POWER_TEST)
 int fd=(int)syscall(SYS_pidfd_open,p->pid,0);
 if(fd>=0){int ok=sameprocess(p)&&!syscall(SYS_pidfd_send_signal,fd,sig,NULL,0);close(fd);return ok;}
#endif
 /* Older stock kernels lack pidfds. Revalidate start + executable inode immediately. */
 return sameprocess(p)&&!kill(p->pid,sig);
}
static int exact(const char *path,const unsigned char *bytes,size_t n){
 struct stat s;int f=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return 0;
 int ok=!fstat(f,&s)&&S_ISREG(s.st_mode)&&s.st_uid==0&&!(s.st_mode&022)&&s.st_size==(off_t)n;
 unsigned char *b=malloc(n+1);if(!b)ok=0;else if(ok)ok=read(f,b,n+1)==(ssize_t)n&&!memcmp(b,bytes,n);
 free(b);close(f);return ok;
}
static int reviewed_input_config(const char *path,const unsigned char *reference,size_t reference_n){
 /* Atomic stock rename is valid; partial/truncated reads are never accepted. */
 int fd=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(fd<0)return 0;
 struct stat before,after;int ok=!fstat(fd,&before)&&S_ISREG(before.st_mode)&&before.st_uid==0&&!(before.st_mode&022)&&before.st_size>0&&before.st_size<=65536;
 unsigned char *bytes=ok?malloc((size_t)before.st_size+1):NULL;
 if(!bytes)ok=0;
 if(ok){size_t total=0,need=(size_t)before.st_size+1;
  while(total<need){ssize_t n=read(fd,bytes+total,need-total);if(n<0&&errno==EINTR)continue;if(n<0){ok=0;break;}if(!n)break;total+=(size_t)n;}
  ok=ok&&total==(size_t)before.st_size&&!fstat(fd,&after)&&after.st_size==before.st_size&&after.st_mtim.tv_sec==before.st_mtim.tv_sec&&after.st_mtim.tv_nsec==before.st_mtim.tv_nsec;
  if(ok)ok=stock_idle_config_matches(bytes,total,reference,reference_n);
 }
 free(bytes);close(fd);return ok;
}
static int board_profile(void){
 ssize_t n=readfile(SYS"/firmware/devicetree/base/compatible",actual_compatible,sizeof actual_compatible);
 if(n<=0)n=readfile(PROC"/device-tree/compatible",actual_compatible,sizeof actual_compatible);
 actual_compatible_n=n>0?(size_t)n:0;actual_compatible_hex[0]=0;
 stock_identity_hex(actual_compatible,actual_compatible_n,actual_compatible_hex);
 /* Exact approved identities always retain priority over template reuse. */
 return stock_profile_match(actual_compatible,actual_compatible_n);
}
/* Read a bounded, root-owned ordinary file once; reject concurrent changes. */
static int capability_read(const char *path,unsigned char **bytes,size_t *n,int script){
 int fd=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(fd<0)return 0;struct stat a,b;int ok=!fstat(fd,&a)&&S_ISREG(a.st_mode)&&a.st_uid==0&&!(a.st_mode&022)&&a.st_size>0&&a.st_size<=65536&&(!script||(a.st_mode&0100));
 unsigned char *p=ok?malloc((size_t)a.st_size+1):NULL;if(!p)ok=0;
 if(ok){ssize_t got=read(fd,p,(size_t)a.st_size+1);ok=got==a.st_size&&!fstat(fd,&b)&&a.st_size==b.st_size&&a.st_mtim.tv_sec==b.st_mtim.tv_sec&&a.st_mtim.tv_nsec==b.st_mtim.tv_nsec;
  if(ok&&script)ok=(got>=10&&!memcmp(p,"#!/bin/sh\n",10))||(got>=11&&!memcmp(p,"#!/bin/ash\n",11));
 }
 close(fd);if(!ok){free(p);return 0;}*bytes=p;*n=(size_t)a.st_size;return 1;
}
static int capability_profile(void){
 free(cap_sleep);free(cap_config);cap_sleep=cap_config=NULL;cap_sleep_n=cap_config_n=0;
 reason="capability-sleep-file";if(!capability_read(STOCK,&cap_sleep,&cap_sleep_n,1))return 0;
 reason="capability-config-file";if(!capability_read(CONFIG,&cap_config,&cap_config_n,0))return 0;
 if(!power_idle_capability(cap_config,cap_config_n,&reason))return 0;
 /* The handler and recovery are NOT executed or replaced by us. Their source
  * is opaque; only require safe script files at the fixed stock boundaries. */
 unsigned char *other=NULL;size_t n=0;reason="capability-handler-file";
 if(!capability_read(HANDLE,&other,&n,1))return 0;free(other);
 reason="capability-recovery-file";if(!capability_read(RECOVERY,&other,&n,1))return 0;free(other);
 return 1;
}
static int save_profile_identity(void){
 char b[2304];int n=snprintf(b,sizeof b,"PSAWID1 %s %d %s %s\n",bootid,prof,prof==CAPABILITY_PROFILE?"idle-capability":"exact",actual_compatible_hex);
 return n>0&&(size_t)n<sizeof b&&atom("profile.identity",b);
}
static unsigned long mount_id(void){
#ifdef POWER_TEST
 return test_mount_id();
#endif
 FILE *f=fopen(PROC"/self/mountinfo","re");if(!f)return ULONG_MAX;char *line=NULL;size_t cap=0;unsigned long found=0;
 while(getline(&line,&cap,f)>0){unsigned long id;char target[PATH_MAX];if(sscanf(line,"%lu %*u %*s %*s %4095s",&id,target)==2&&!strcmp(target,STOCK)){if(found){found=ULONG_MAX;break;}found=id;}}
 free(line);fclose(f);return found;
}
static int wrapper_at_target(void){struct stat s;return !stat(STOCK,&s)&&s.st_dev==tx->wrapper_dev&&s.st_ino==tx->wrapper_ino;}
static int owned_mount(void){unsigned long id=mount_id();return tx->mount_intent&&id&&id!=ULONG_MAX&&(!tx->mountid||tx->mountid==id)&&wrapper_at_target();}
static int find_idle(struct process *out){
 DIR *d=opendir(PROC);if(!d)return 0;struct dirent *e;struct stat exe;if(stat(INPUT,&exe)){closedir(d);return 0;}int count=0;
 while((e=readdir(d))){char *tail;long p=strtol(e->d_name,&tail,10);if(*tail||p<=1||p>INT_MAX)continue;struct process s;if(procinfo((pid_t)p,&s)&&s.dev==(unsigned long long)exe.st_dev&&s.ino==(unsigned long long)exe.st_ino){*out=s;count++;}}
 closedir(d);return count==1 && out->state!='T'&&out->state!='t';
}
static int running_sleep(void){
 DIR *d=opendir(PROC);if(!d)return 1;struct dirent *e;int found=0;
 while((e=readdir(d))){char *tail;long p=strtol(e->d_name,&tail,10);if(*tail||p<=1||p>INT_MAX||p==getpid())continue;
  char path[128],b[8192];snprintf(path,sizeof path,PROC"/%ld/cmdline",p);ssize_t n=readfile(path,b,sizeof b-1);
  if(n<0){if(errno!=ENOENT&&errno!=ESRCH){found=1;break;}continue;}b[n]=0;
  found=sleep_invocation(b,(size_t)n);
  if(found)break;
 }
 closedir(d);return found;
}
static int owner_live(struct owners *o){struct process p;return o->pid>1&&o->until>mono()&&o->until-mono()<=MAXTTL&&procinfo(o->pid,&p)&&p.start==o->start;}
static void readowners(struct owners *o){memset(o,0,sizeof *o);char b[256],extra,boot[64];long p;unsigned long long s;long long until;
 o->user=localread("user.intent",b,sizeof b)&&!strcmp(b,"1\n");
 if(localread("assist.lease",b,sizeof b)&&sscanf(b,VERSION" %63s %ld %llu %lld %c",boot,&p,&s,&until,&extra)==4&&!strcmp(boot,bootid)&&p>1&&p<=INT_MAX){o->pid=(pid_t)p;o->start=s;o->until=until;}
}
static int writelease(pid_t p,unsigned long long s,int ttl){char b[256];snprintf(b,sizeof b,VERSION" %s %ld %llu %lld\n",bootid,(long)p,s,mono()+ttl);return atom("assist.lease",b);}
static void setstatus(int protected,const char *why){char b[384];struct process p;memset(&p,0,sizeof p);procinfo(getpid(),&p);snprintf(b,sizeof b,VERSION" %s %ld %llu %llu %llu %d %d %s\n",bootid,(long)getpid(),p.start,p.dev,p.ino,protected,prof,why);atom("service.status",b);}
static int service_live(int *protected,int *profile,char *why,pid_t *pid){char b[384],boot[64];long p;unsigned long long start,dev,ino;struct process current;
 if(!localread("service.status",b,sizeof b)||sscanf(b,VERSION" %63s %ld %llu %llu %llu %d %d %95s",boot,&p,&start,&dev,&ino,protected,profile,why)!=8||strcmp(boot,bootid)||p<=1||p>INT_MAX)return 0;
 *pid=(pid_t)p;return procinfo(*pid,&current)&&current.start==start&&current.dev==dev&&current.ino==ino;}
static void output(int ok,const char *why){struct owners o;readowners(&o);int protected=0,profile=prof;pid_t pid=0;char state[96]="idle";int live=service_live(&protected,&profile,state,&pid);
 if(live&&!strncmp(state,"cleanup-",8)){ok=0;if(!why)why=state;}
 if(!live){protected=0;profile=prof;pid=0;char pending[512];if(localread("cleanup.receipt",pending,sizeof pending)){ok=0;if(!why)why="cleanup-pending";}}printf("{\"ok\":%s,\"protected\":%s,\"user\":%s,\"assist\":%s,\"profile\":\"%s\",\"identity_match\":\"%s\",\"compatible_hex\":\"%s\",\"reason\":\"%s\",\"service_pid\":%ld}\n",ok?"true":"false",protected?"true":"false",o.user?"true":"false",owner_live(&o)?"true":"false",profile==CAPABILITY_PROFILE?"idle-capability":stock_profile_name(profile),profile==CAPABILITY_PROFILE?"idle-capability":stock_profile_match(actual_compatible,actual_compatible_n)>=0?"exact":"unmatched",actual_compatible_hex,why?why:(live?state:"idle"),(long)pid);}
static int preflight(void){prof=board_profile();
 if(mount_id()!=0){reason="foreign-mount";return 0;}
 int reviewed=0;
 if(prof>=0){const struct stock_profile *p=&profiles[prof];
  if(!exact(STOCK,p->sleep,p->sleep_n))reason="stock-sleep-mismatch";
  else if(!reviewed_input_config(CONFIG,p->config,p->config_n))reason="input-config-mismatch";
  else if(!exact(HANDLE,p->handle,p->handle_n))reason="input-handler-mismatch";else reviewed=1;
 }
 if(!reviewed){const char *exact_failure=prof>=0?reason:NULL;if(!capability_profile()){if(exact_failure)reason=exact_failure;return 0;}prof=CAPABILITY_PROFILE;}
 struct process idle;if(!find_idle(&idle)){reason="idle-daemon-missing-ambiguous-or-paused";return 0;}
 if(running_sleep()){reason="stock-sleep-already-running";return 0;}
 /* Existing low-frequency/manual-screen state is retained. Guard suppresses
  * future idle low actions; no CPU/DDR/NPU recovery is attempted. */
 return 1;
}

static int receipt_save(void){char b[512];snprintf(b,sizeof b,VERSION" %s %ld %llu %llu %llu %llu %llu %lu %d %d\n",bootid,(long)tx->idle.pid,tx->idle.start,tx->idle.dev,tx->idle.ino,(unsigned long long)tx->wrapper_dev,(unsigned long long)tx->wrapper_ino,tx->mountid,tx->stop_intent,tx->mount_intent);return atom("cleanup.receipt",b);}
static int receipt_load(struct tx *t){char b[512],boot[64],extra;long pid;unsigned long long dev,ino;
 if(!localread("cleanup.receipt",b,sizeof b))return 0;
 if(sscanf(b,VERSION" %63s %ld %llu %llu %llu %llu %llu %lu %d %d %c",boot,&pid,&t->idle.start,&t->idle.dev,&t->idle.ino,&dev,&ino,&t->mountid,&t->stop_intent,&t->mount_intent,&extra)!=10||pid<=1||pid>INT_MAX)return -1;
 if(strcmp(boot,bootid)){unlinkat(rootfd,"cleanup.receipt",0);return 0;}t->idle.pid=(pid_t)pid;t->wrapper_dev=(dev_t)dev;t->wrapper_ino=(ino_t)ino;return 1;
}
static int restore_idle_wakeup(void){
#ifdef POWER_TEST
 int f=open(INPUT_IDLE_RESTORE,O_WRONLY|O_CREAT|O_CLOEXEC,0600);if(f<0){reason="gsensor-restore-open-failed";return 0;}const char*s="wakeup 0\\n";int ok=write(f,s,strlen(s))==(ssize_t)strlen(s);close(f);if(!ok){reason="gsensor-restore-write-failed";return 0;}return 1;
#else
 pid_t p=fork();if(p<0){reason="gsensor-restore-fork-failed";return 0;}if(!p){execl(INPUT_IDLE_RESTORE,"hal-gsensor","wakeup","0",(char*)NULL);_exit(127);}int st=0;for(int i=0;i<20;i++){if(waitpid(p,&st,WNOHANG)==p)return WIFEXITED(st)&&WEXITSTATUS(st)==0;if(i<19)pause_ms(50);}kill(p,SIGKILL);waitpid(p,&st,0);reason="gsensor-restore-timeout";return 0;
#endif
}
static int cleanup(void){
 /* Keep the durable receipt until each owned mutation is observably undone. */
 if(tx->stop_intent){
  if(sameprocess(&tx->idle)){
   if(!signal_owned(&tx->idle,SIGUSR1)||!signal_owned(&tx->idle,SIGCONT)){reason="cleanup-resume-failed";return 0;}
   int resumed=0;for(int i=0;i<20;i++){struct process p;if(!sameprocess(&tx->idle)){resumed=1;break;}if(procinfo(tx->idle.pid,&p)&&p.state!='T'&&p.state!='t'){resumed=1;break;}pause_ms(10);}
   if(!resumed){reason="cleanup-resume-pending";return 0;}
  }
  if(!restore_idle_wakeup())return 0;
  tx->stop_intent=0;if(!receipt_save()){reason="cleanup-receipt-failed";return 0;}
 }
 if(owned_mount()){
  if(umount2(STOCK,0)){reason="cleanup-mount-busy";return 0;}
  if(owned_mount()){reason="cleanup-mount-still-present";return 0;}
 }
 tx->mount_intent=0;
 if(unlinkat(rootfd,"cleanup.receipt",0)&&errno!=ENOENT){reason="cleanup-receipt-failed";return 0;}fsync(rootfd);return 1;
}
static int watchdog(int fd){
 struct process service;memset(&service,0,sizeof service);procinfo(tx->service,&service);
 signal(SIGTERM,SIG_IGN);signal(SIGINT,SIG_IGN);signal(SIGHUP,SIG_IGN);signal(SIGUSR1,SIG_IGN);
 char ack='W';if(write(fd,&ack,1)!=1)_exit(90);
 for(;;){struct pollfd p={fd,POLLIN|POLLHUP,0};int n=poll(&p,1,4000);if(n<0&&errno==EINTR)continue;
  char b[128];if(n<=0){
   /* A stopped/hung service must never wake later and reapply after rollback. */
   if(service.start==tx->service_start)signal_owned(&service,SIGKILL);
   break;
  }
  if(read(fd,b,sizeof b)<=0)break;
 }
 while(!cleanup()){setstatus(0,reason);pause_ms(200);}
 close(fd);_exit(0);
}
static void onstop(int s){(void)s;stopping=1;}
static int install_guard(void){
 if(!preflight())return 0;
 if(!save_profile_identity()){reason="profile-identity-save-failed";return 0;}
 if(!find_idle(&tx->idle)){reason="idle-daemon-missing-ambiguous-or-paused";return 0;}
 char wrapper[]="#!/bin/sh\n# PEN_SCHEDULER_AWAKE_115_IDLE_GUARD\n# Consume only stock Idle actions; preserve the daemon's input listeners.\nexit 0\n";
 if(!atom("sleep-gate.sh",wrapper)||fchmodat(rootfd,"sleep-gate.sh",0700,0)){reason="wrapper-write-failed";return 0;}
 struct stat s;if(fstatat(rootfd,"sleep-gate.sh",&s,AT_SYMLINK_NOFOLLOW)){reason="wrapper-stat-failed";return 0;}
 tx->wrapper_dev=s.st_dev;tx->wrapper_ino=s.st_ino;
 if(mount_id()!=0||!(prof==CAPABILITY_PROFILE?exact(STOCK,cap_sleep,cap_sleep_n)&&exact(CONFIG,cap_config,cap_config_n):exact(STOCK,profiles[prof].sleep,profiles[prof].sleep_n))){reason="stock-target-changed";return 0;}
 char source[PATH_MAX];snprintf(source,sizeof source,"%s/sleep-gate.sh",rootdir);
 tx->mount_intent=1;if(!receipt_save()){tx->mount_intent=0;reason="transaction-save-failed";return 0;}
 if(mount(source,STOCK,NULL,MS_BIND,NULL)){tx->mount_intent=0;reason="sleep-gate-mount-failed";return 0;}
 tx->mountid=mount_id();if(!receipt_save()){reason="transaction-save-failed";return 0;}
 if(!owned_mount()||running_sleep()){reason="sleep-gate-verify-failed";return 0;}
 /* The daemon remains running: power/Home/pen-tip/gsensor listeners stay live. */
 return 1;
}
static int global_lock(void){
#ifndef POWER_TEST
 int f=open("/run/penscheduler-awake-113.lock",O_CREAT|O_RDWR|O_CLOEXEC|O_NOFOLLOW,0600);
#else
 int f=open(POWER_TEST_GLOBAL,O_CREAT|O_RDWR|O_CLOEXEC|O_NOFOLLOW,0600);
#endif
 struct stat s;if(f<0)return -1;if(fstat(f,&s)||!S_ISREG(s.st_mode)||s.st_uid!=0||(s.st_mode&077)||flock(f,LOCK_EX|LOCK_NB)){close(f);return -1;}return f;
}
static int recover_orphan(void){
 int local=-1;for(int i=0;i<20;i++){local=lockfile("service.lock",1);if(local>=0)break;pause_ms(50);}
 if(local<0){reason="cleanup-pending";return 0;}
 struct tx saved;memset(&saved,0,sizeof saved);int present=receipt_load(&saved);
 if(!present){close(local);return 1;}if(present<0){close(local);reason="invalid-cleanup-receipt";return 0;}
 int global=global_lock();if(global<0){close(local);reason="another-power-owner";return 0;}
 struct tx *previous=tx;tx=&saved;int ok=cleanup();tx=previous;close(global);close(local);return ok;
}
static int run_service(int readyfd){
 lockfd=lockfile("service.lock",1);if(lockfd<0)return 0;
 int global=global_lock();if(global<0){reason="another-power-owner";setstatus(0,reason);return 0;}
 tx=mmap(NULL,sizeof *tx,PROT_READ|PROT_WRITE,MAP_SHARED|MAP_ANONYMOUS,-1,0);if(tx==MAP_FAILED){tx=NULL;close(global);return 0;}
 memset(tx,0,sizeof *tx);struct process self;if(!procinfo(getpid(),&self)){close(global);return 0;}tx->service=getpid();tx->service_start=self.start;
 int channel[2];if(socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,channel)){close(global);return 0;}
 pid_t watcher=fork();if(watcher<0){close(global);close(channel[0]);close(channel[1]);return 0;}
 if(!watcher){close(channel[0]);if(readyfd>=0)close(readyfd);watchdog(channel[1]);_exit(90);}
 close(channel[1]);char ack;struct pollfd p={channel[0],POLLIN,0};
 int ready=poll(&p,1,1500)>0&&read(channel[0],&ack,1)==1&&ack=='W';
 signal(SIGPIPE,SIG_IGN);signal(SIGTERM,onstop);signal(SIGINT,onstop);signal(SIGHUP,SIG_IGN);signal(SIGUSR1,SIG_IGN);
 int installed=ready&&install_guard();
 if(installed){setstatus(1,"protected");if(readyfd>=0){ack='Y';write(readyfd,&ack,1);close(readyfd);readyfd=-1;}}
 else{setstatus(0,reason);if(readyfd>=0){char failed[128];int n=snprintf(failed,sizeof failed,"N%s\n",reason);if(n>0&&(size_t)n<sizeof failed)write(readyfd,failed,(size_t)n);close(readyfd);readyfd=-1;}}
 while(installed&&!stopping){
  struct owners o;readowners(&o);if(!o.user&&!owner_live(&o))break;
  /* One identity snapshot per heartbeat; retain the 4s watchdog deadline. */
  struct process current;
  if(!procinfo(tx->idle.pid,&current)||current.start!=tx->idle.start||current.dev!=tx->idle.dev||current.ino!=tx->idle.ino||!owned_mount()){reason="guard-ownership-lost";break;}
  if(prof==CAPABILITY_PROFILE){unsigned char *config=NULL;size_t cn=0;const char *why=NULL;
   int safe=capability_read(CONFIG,&config,&cn,0)&&power_idle_capability(config,cn,&why);free(config);
   if(!safe){reason="capability-config-changed";break;}
  }
  if(write(channel[0],"H",1)!=1){reason="watchdog-lost";break;}
#ifdef POWER_TEST
  if(access("/tmp/psawake-unit/service-hang",F_OK)==0){for(;;)pause_ms(100);}
#endif
  pause_ms(1000);
 }
 setstatus(0,"cleanup-running");
 close(channel[0]);int status=0;int done=0;
 for(int i=0;i<30;i++){if(waitpid(watcher,&status,WNOHANG)==watcher){done=1;break;}pause_ms(50);}
 if(!done){/* bounded cleanup while watchdog may be stuck: keep locks and report */setstatus(0,"watchdog-cleanup-pending");waitpid(watcher,&status,0);}
 if(!WIFEXITED(status)||WEXITSTATUS(status)){cleanup();}
 setstatus(0,tx->mount_intent?"cleanup-incomplete":(installed?"released":reason));
 close(global);close(lockfd);lockfd=-1;return installed&&!tx->mount_intent;
}
static int wait_released(void);
static int ensure_service(void){
 int protected=0,profile=-1;pid_t pid=0;char why[96];
 if(service_live(&protected,&profile,why,&pid)&&protected){
  struct tx saved;memset(&saved,0,sizeof saved);int receipt=receipt_load(&saved);
  if(receipt<0){reason="invalid-cleanup-receipt";return 0;}
  if(!receipt||!saved.stop_intent)return 1;
  struct process legacy;
  if(!procinfo(pid,&legacy)||!signal_owned(&legacy,SIGTERM)){reason="legacy-service-stop-failed";return 0;}
  if(!wait_released())return 0;
 }
 if(!recover_orphan())return 0;
 /* Existing watcher holds service.lock until all rollback finishes. */
 int test=-1;for(int i=0;i<20;i++){test=lockfile("service.lock",1);if(test>=0)break;pause_ms(50);}
 if(test<0){reason="service-starting-or-cleaning";return 0;}close(test);
 int channel[2];if(pipe2(channel,O_CLOEXEC))return 0;
 pid_t child=fork();if(child<0){close(channel[0]);close(channel[1]);return 0;}
 if(!child){close(channel[0]);
  /* Do not inherit the caller's command flock into service/watchdog. */
  for(int fd=3;fd<4096;fd++)if(fd!=rootfd&&fd!=channel[1])close(fd);
  setsid();int nullfd=open("/dev/null",O_RDWR);if(nullfd>=0){dup2(nullfd,0);dup2(nullfd,1);dup2(nullfd,2);if(nullfd>2)close(nullfd);}int rc=run_service(channel[1]);_exit(rc?0:1);}
 close(channel[1]);struct pollfd p={channel[0],POLLIN,0};char response[128];ssize_t size=-1;
 if(poll(&p,1,3000)>0)size=read(channel[0],response,sizeof response-1);close(channel[0]);
 int ok=size==1&&response[0]=='Y';
 if(!ok){int state;waitpid(child,&state,WNOHANG);reason="not-protected";
  /* Child failure is an atomic bounded frame, not a stale status file. */
  static char startup_failure[96];
  if(size>2&&response[0]=='N'&&response[size-1]=='\n'&&(size_t)(size-2)<sizeof startup_failure){
   int valid=1;for(ssize_t i=1;i<size-1;i++)if(!((response[i]>='a'&&response[i]<='z')||response[i]=='-'))valid=0;
   if(valid){memcpy(startup_failure,response+1,(size_t)size-2);startup_failure[size-2]=0;reason=startup_failure;}
  }
 }return ok;
}
static int wait_released(void){
 for(int i=0;i<60;i++){int f=lockfile("service.lock",1);if(f>=0){close(f);return recover_orphan();}pause_ms(50);}reason="cleanup-pending";return 0;
}
static int parse_num(const char *s,unsigned long long *out){if(!s||!*s)return 0;for(const char *p=s;*p;p++)if(!isdigit((unsigned char)*p))return 0;errno=0;*out=strtoull(s,NULL,10);return !errno;}
#ifndef POWER_UNIT
int main(int argc,char **argv){
 if(argc<3)return 2;
 if(!textfile(PROC"/sys/kernel/random/boot_id",bootid,sizeof bootid))return 2;
 bootid[strcspn(bootid,"\r\n")]=0;
 ssize_t n=readlink(PROC"/self/exe",exepath,sizeof exepath-1);if(n<=0)return 2;exepath[n]=0;
 if(!secure_root(argv[2])){puts("{\"ok\":false,\"protected\":false,\"reason\":\"unsafe-private-root\"}");return 3;}
 const char *action=argv[1];prof=board_profile();
 if(!strcmp(action,"status")){output(1,NULL);return 0;}
 if(!strcmp(action,"probe")){int ok=preflight();output(ok,ok?(prof==CAPABILITY_PROFILE?"reviewed-idle-capability":"reviewed-stock-profile"):reason);return ok?0:4;}
 int commandlock=lockfile("command.lock",0);if(commandlock<0){output(0,"command-lock-failed");return 5;}
 struct owners o;readowners(&o);int ok=0;
 if(!strcmp(action,"user-on")){
  /* Persistent intent is transactional: failed install restores former intent. */
  ok=atom("user.intent","1\n");if(ok)ok=ensure_service();if(!ok&&!o.user)unlinkat(rootfd,"user.intent",0);
 }else if(!strcmp(action,"user-off")){
  ok=atom("user.intent","0\n");if(ok&&!owner_live(&o))ok=wait_released();
 }else if(!strcmp(action,"maintain")){
  ok=(!o.user&&!owner_live(&o))?wait_released():ensure_service();
 }else if(!strcmp(action,"reset")){
  ok=atom("user.intent","0\n");unlinkat(rootfd,"assist.lease",0);if(ok)ok=wait_released();
 }else if(!strcmp(action,"assist-acquire")||!strcmp(action,"assist-renew")||!strcmp(action,"assist-release")){
  unsigned long long p,s,ttl=0;int release=!strcmp(action,"assist-release"),renew=!strcmp(action,"assist-renew");
  if(argc!=(release?5:6)||!parse_num(argv[3],&p)||p<=1||p>INT_MAX||!parse_num(argv[4],&s)||!s||(!release&&(!parse_num(argv[5],&ttl)||ttl<5||ttl>MAXTTL))){reason="invalid-lease";goto finish;}
  int matches=o.pid==(pid_t)p&&o.start==s;
  if(release){if(matches)unlinkat(rootfd,"assist.lease",0);ok=1;if(!o.user&&!owner_live(&o))ok=wait_released();else if(!o.user&&matches)ok=wait_released();}
  else{
   struct process owner;if(!procinfo((pid_t)p,&owner)||owner.start!=s){reason="dead-or-reused-owner";goto finish;}
   if(renew&&(!matches||!owner_live(&o))){reason="lease-revoked-or-expired";goto finish;}
   if(!renew&&owner_live(&o)&&!matches){reason="another-assist-owner";goto finish;}
   ok=writelease((pid_t)p,s,(int)ttl);if(ok)ok=ensure_service();if(!ok&&!matches)unlinkat(rootfd,"assist.lease",0);
  }
 }else reason="unknown-action";
finish:
 output(ok,ok?NULL:reason);close(commandlock);close(rootfd);return ok?0:6;
}
#endif
