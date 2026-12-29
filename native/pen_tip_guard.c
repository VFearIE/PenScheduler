#define _GNU_SOURCE
#include <linux/input.h>
#include <dirent.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/ioctl.h>
#include <sys/inotify.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/wait.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <limits.h>
#include <time.h>
#include "pen_tip_wake_logic.h"

#ifndef STATE_PATH
#define STATE_PATH "/tmp/.screen_state"
#endif
#ifndef INPUT_PATH
#define INPUT_PATH "/dev/input"
#endif
#define MAXN 128
static volatile sig_atomic_t quit;
static long long screen_clock_ms(void){struct timespec t;if(clock_gettime(CLOCK_MONOTONIC,&t))return 0;return (long long)t.tv_sec*1000+t.tv_nsec/1000000;}
static void sigstop(int x){(void)x;quit=1;}
struct node{int fd,grab,clock_ok;char path[PATH_MAX];};
struct ctx{int root,lock,ino,screen_watch,input_watch,screen,avail,protected;struct node n[MAXN];int nn;char boot[80];unsigned long long start;struct pen_wake_logic wake;pid_t wake_pid;long long wake_deadline;};
static void json(int ok,int en,int sc,int pr,int av,const char*r){printf("{\"ok\":%s,\"enabled\":%s,\"screen\":\"%s\",\"protected\":%s,\"available\":%s,\"reason\":\"%s\"}\n",ok?"true":"false",en?"true":"false",sc==0?"off":sc==1?"on":"unknown",pr?"true":"false",av?"true":"false",r?r:"");fflush(stdout);}
static int bit(const unsigned long*b,int x){return (b[x/(8*sizeof(unsigned long))]>>(x%(8*sizeof(unsigned long))))&1;}
static int rootok(const char*p){
#ifdef PEN_TIP_TEST
 if(!strncmp(p,"/tmp/",5))return 1;
#endif
 const char* q[]={"/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/pen-tip","/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data/pen-tip","/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/pen-tip","/userdata/miniapp/data/mini_app/pkg/8001910000000099/data/pen-tip"};for(int i=0;i<4;i++)if(!strcmp(p,q[i]))return 1;return 0;
}
static int rootfd(const char*p){struct stat s;if(!rootok(p)||lstat(p,&s)||!S_ISDIR(s.st_mode)||(s.st_mode&077)){errno=EPERM;return -1;}return open(p,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW);}
static int ownfd(int d,const char*n,int create,int flags){struct stat s;if(fstatat(d,n,&s,AT_SYMLINK_NOFOLLOW)==0){if(!S_ISREG(s.st_mode)||(s.st_mode&077)){errno=EPERM;return -1;}}else if(errno!=ENOENT||!create)return -1;int f=openat(d,n,flags|O_CLOEXEC|O_NOFOLLOW,0600);if(f<0)return -1;if(fstat(f,&s)||!S_ISREG(s.st_mode)||(s.st_mode&077)){close(f);errno=EPERM;return -1;}return f;}
static int screen(void){char b[48];int f=open(STATE_PATH,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return -1;ssize_t n=read(f,b,47);close(f);if(n<11)return -1;b[n]=0;if(!strncmp(b,"screen_on=0",11)&&(b[11]=='\n'||!b[11]))return 0;if(!strncmp(b,"screen_on=1",11)&&(b[11]=='\n'||!b[11]))return 1;return -1;}
static int starttick(pid_t p,unsigned long long*v){char x[64],b[4096],*z;int f;snprintf(x,sizeof x,"/proc/%ld/stat",(long)p);f=open(x,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return -1;ssize_t n=read(f,b,sizeof b-1);close(f);if(n<1)return -1;b[n]=0;z=strrchr(b,')');if(!z||z[1]!=' '||z[2]=='Z'||z[2]=='X')return -1;char*q=z+2,*e;int fld=3;char*save;char*t=strtok_r(q," ",&save);while(t){if(fld==22){*v=strtoull(t,&e,10);return e==t?-1:0;}fld++;t=strtok_r(NULL," ",&save);}return -1;}
static int boot(char*b,size_t n){int f=open("/proc/sys/kernel/random/boot_id",O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(f<0)return -1;ssize_t z=read(f,b,n-1);close(f);if(z<1)return -1;b[z]=0;char*q=strchr(b,'\n');if(q)*q=0;return 0;}
static int dedicated(int f){
 unsigned long e[(EV_MAX/(8*sizeof(unsigned long)))+1]={0},k[(KEY_MAX/(8*sizeof(unsigned long)))+1]={0};
 if(ioctl(f,EVIOCGBIT(0,sizeof e),e)<0||ioctl(f,EVIOCGBIT(EV_KEY,sizeof k),k)<0)return 0;
 if(!bit(e,EV_KEY)||bit(e,EV_ABS)||bit(e,EV_SW)||bit(e,EV_REL))return 0;
 int yes=0;
 for(int i=0;i<=KEY_MAX;i++)if(bit(k,i)){if(i==134||i==183||i==184)yes=1;else return 0;}
 return yes;
}
static void closeall(struct ctx*c){pen_wake_reset(&c->wake);for(int i=0;i<c->nn;i++){if(c->n[i].grab)ioctl(c->n[i].fd,EVIOCGRAB,0);close(c->n[i].fd);}c->nn=0;c->protected=0;}
static void release(struct ctx*c){pen_wake_reset(&c->wake);for(int i=0;i<c->nn;i++)if(c->n[i].grab){struct input_event e[16];for(int batch=0;batch<8&&read(c->n[i].fd,e,sizeof e)>0;batch++);unsigned char k[(KEY_MAX+8)/8];ioctl(c->n[i].fd,EVIOCGKEY(sizeof k),k);ioctl(c->n[i].fd,EVIOCGRAB,0);c->n[i].grab=0;}c->protected=0;}
static int discover(struct ctx*c){DIR*d=opendir(INPUT_PATH);if(!d){c->avail=0;return -1;}struct dirent*e;struct node a[MAXN];int nn=0;while((e=readdir(d))&&nn<MAXN){if(strncmp(e->d_name,"event",5))continue;const char*p=e->d_name+5;if(!*p)continue;while(*p)if(*p<'0'||*p++>'9')goto skip;{char x[PATH_MAX];snprintf(x,sizeof x,"%s/%s",INPUT_PATH,e->d_name);int f=open(x,O_RDONLY|O_NONBLOCK|O_CLOEXEC|O_NOFOLLOW);if(f>=0){if(dedicated(f)){a[nn].fd=f;a[nn].grab=0;int clock=CLOCK_MONOTONIC;a[nn].clock_ok=ioctl(f,EVIOCSCLOCKID,&clock)==0;strncpy(a[nn].path,x,PATH_MAX-1);nn++;}else close(f);}}skip:;}
closedir(d);closeall(c);memcpy(c->n,a,sizeof(*a)*nn);c->nn=nn;c->avail=nn>0;return nn;}
static int grab(struct ctx*c){if(!c->nn){c->protected=0;return -1;}int g=0;for(int i=0;i<c->nn;i++){if(c->n[i].grab){g++;continue;}if(ioctl(c->n[i].fd,EVIOCGRAB,1)<0)break;c->n[i].grab=1;
 struct input_event stale[64];for(int batch=0;batch<8&&read(c->n[i].fd,stale,sizeof stale)>0;batch++);
 unsigned char keys[(KEY_MAX+8)/8]={0};
 if(ioctl(c->n[i].fd,EVIOCGKEY(sizeof keys),keys)<0)c->n[i].clock_ok=0;
 c->wake.down[i]=(keys[134/8]&(1U<<(134%8))?1:0)|(keys[183/8]&(1U<<(183%8))?2:0)|(keys[184/8]&(1U<<(184%8))?4:0);g++;}if(g!=c->nn){release(c);return -1;}c->protected=1;return 0;}
static void apply(struct ctx*c,int sc){pen_wake_screen(&c->wake,sc);c->screen=sc;if(sc==0&&!c->wake.bypass){if(!c->nn)discover(c);if(grab(c)<0)c->protected=0;}else release(c);}
/* One fixed, non-shell request per off episode. The loop never waits for it. */
static void wake_reap(struct ctx*c,long long now){
 if(c->wake_pid<=0)return;
 int status;pid_t p=waitpid(c->wake_pid,&status,WNOHANG);
 if(p==c->wake_pid||(p<0&&errno==ECHILD)){c->wake_pid=0;return;}
 if(now>=c->wake_deadline){kill(c->wake_pid,SIGKILL);c->wake_deadline=LLONG_MAX;}
}
static void release_wake(struct ctx*c){
 /* Do not drain here: the next ordinary tip must reach the original consumer. */
 pen_wake_reset(&c->wake);
 for(int i=0;i<c->nn;i++)if(c->n[i].grab){ioctl(c->n[i].fd,EVIOCGRAB,0);c->n[i].grab=0;}
 c->protected=0;
}
static void request_wake(struct ctx*c){
 struct stat st;
 if(c->wake_pid>0||lstat("/usr/bin/hal-screen",&st)||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&022)||!(st.st_mode&0111))return;
 pid_t p=fork();
 if(p==0){signal(SIGTERM,SIG_DFL);signal(SIGINT,SIG_DFL);signal(SIGHUP,SIG_DFL);
  char *const argv[]={"/usr/bin/hal-screen","on",NULL};execv(argv[0],argv);_exit(127);}
 if(p>0){c->wake_pid=p;c->wake_deadline=screen_clock_ms()+2000;}
}
struct tip_event{struct input_event e;int node,order;};
static int event_order(const void*a,const void*b){
 const struct tip_event*x=a,*y=b;
 if(x->e.time.tv_sec!=y->e.time.tv_sec)return x->e.time.tv_sec<y->e.time.tv_sec?-1:1;
 if(x->e.time.tv_usec!=y->e.time.tv_usec)return x->e.time.tv_usec<y->e.time.tv_usec?-1:1;
 return (x->order>y->order)-(x->order<y->order);
}
static int tip_events(struct ctx*c,struct tip_event*events,int count){
 /* Lost events invalidate the whole batch, including earlier apparent triples. */
 for(int i=0;i<count;i++)if(events[i].e.type==EV_SYN&&events[i].e.code==SYN_DROPPED)return -1;
 for(int i=0;i<c->nn;i++)if(!c->n[i].clock_ok){pen_wake_reset(&c->wake);return 0;}
 qsort(events,(size_t)count,sizeof(*events),event_order);
 for(int i=0;i<count;i++){
  struct input_event*e=&events[i].e;int node=events[i].node;
  if(e->type!=EV_KEY)continue;
  if(pen_wake_event(&c->wake,c->protected&&c->n[node].grab&&c->n[node].clock_ok,node,e->code,e->value,(long long)e->time.tv_sec*1000+e->time.tv_usec/1000)){
   release_wake(c);request_wake(c);return 1;
  }
 }
 return 0;
}
static int receipt_write(struct ctx*c){char b[256],tmp[64];snprintf(b,sizeof b,"{\"pid\":%ld,\"start\":%llu,\"boot\":\"%s\",\"owner\":1}\n",(long)getpid(),c->start,c->boot);snprintf(tmp,sizeof tmp,".receipt.%ld",(long)getpid());int f=openat(c->root,tmp,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600);if(f<0)return -1;int ok=write(f,b,strlen(b))==(ssize_t)strlen(b);fsync(f);close(f);if(ok)ok=renameat(c->root,tmp,c->root,"guard.receipt")==0;if(!ok)unlinkat(c->root,tmp,0);return ok?0:-1;}
static int receipt(struct ctx*c,pid_t*p,unsigned long long*s,char*b){char x[256];int f=ownfd(c->root,"guard.receipt",0,O_RDONLY);if(f<0)return -1;ssize_t n=read(f,x,255);close(f);if(n<1)return -1;x[n]=0;char*q=strstr(x,"\"pid\":"),*e;if(!q)return -1;*p=(pid_t)strtol(q+6,&e,10);q=strstr(x,"\"start\":");if(!q)return -1;*s=strtoull(q+8,&e,10);q=strstr(x,"\"boot\":\"");if(!q)return -1;q+=8;e=strchr(q,'\"');if(!e)return -1;size_t z=e-q;if(z>79)return -1;memcpy(b,q,z);b[z]=0;return 0;}
static int live(pid_t p,unsigned long long s,const char*b){unsigned long long x;char y[80];return starttick(p,&x)==0&&x==s&&boot(y,sizeof y)==0&&!strcmp(y,b);}
static int relevant_input_event(const struct ctx*c,const struct inotify_event*e){
 if(e->mask&IN_Q_OVERFLOW)return 1;
 if(e->wd!=c->input_watch||!e->len)return 0;
 const char*p=e->name;if(strncmp(p,"event",5)||!p[5])return 0;
 for(p+=5;*p;p++)if(*p<'0'||*p>'9')return 0;
 return 1;
}
static int loop(struct ctx*c,int h){signal(SIGTERM,sigstop);signal(SIGINT,sigstop);signal(SIGHUP,sigstop);c->screen=screen();discover(c);apply(c,c->screen);if(!c->avail||(c->screen==0&&!c->protected))return -1;if(starttick(getpid(),&c->start)||boot(c->boot,sizeof c->boot)||receipt_write(c))return -1;if(h>=0){write(h,"R",1);close(h);}c->ino=inotify_init1(IN_NONBLOCK|IN_CLOEXEC);if(c->ino>=0){c->screen_watch=inotify_add_watch(c->ino,"/tmp",IN_CREATE|IN_DELETE|IN_MOVED_TO|IN_MOVED_FROM|IN_CLOSE_WRITE|IN_ATTRIB);c->input_watch=inotify_add_watch(c->ino,INPUT_PATH,IN_CREATE|IN_DELETE|IN_MOVED_TO|IN_MOVED_FROM|IN_ATTRIB);}
long long last_screen=screen_clock_ms();
while(!quit){
 struct pollfd p[1+MAXN];int n=0;
 if(c->ino>=0){p[n].fd=c->ino;p[n].events=POLLIN;p[n++].revents=0;}
 int polled=c->nn;
 for(int i=0;i<polled;i++){p[n].fd=c->n[i].fd;p[n].events=POLLIN|POLLERR|POLLHUP;p[n++].revents=0;}
 int r=poll(p,n,500);if(r<0&&errno!=EINTR)break;
 int changed=0,screen_changed=r==0;
 if(c->ino>=0&&(p[0].revents&POLLIN)){
  union {struct inotify_event align;char bytes[4096];} events;
  for(int batch=0;batch<8;batch++){
   ssize_t bytes=read(c->ino,events.bytes,sizeof events.bytes);if(bytes<=0)break;
   for(size_t offset=0;offset+sizeof(struct inotify_event)<=(size_t)bytes;){
    const struct inotify_event*e=(const struct inotify_event*)(events.bytes+offset);
    size_t size=sizeof(*e)+e->len;if(size>(size_t)bytes-offset)break;
    if(relevant_input_event(c,e))changed=1;
    if((e->mask&IN_Q_OVERFLOW)||(e->wd==c->screen_watch&&e->len&&!strcmp(e->name,".screen_state")))screen_changed=1;
    offset+=size;
   }
  }
 }
 /* Refresh screen before interpreting queued input; unknown/on never counts. */
 int current_screen=screen();if(current_screen!=c->screen)apply(c,current_screen);
 int input_error=0,count=0,overflow=0;
 static struct tip_event queued[4096];
 for(int i=0;i<polled;i++){
  int j=(c->ino>=0)+i;
  if(p[j].revents&(POLLERR|POLLHUP|POLLNVAL)){input_error=1;break;}
  if(p[j].revents&POLLIN){
   struct input_event events[64];
   for(int batch=0;batch<8;batch++){
    ssize_t got=read(c->n[i].fd,events,sizeof events);
    if(got<0&&(errno==EAGAIN||errno==EWOULDBLOCK))break;
    if(got<0&&errno==EINTR)continue;
    if(got<=0||got%(ssize_t)sizeof(struct input_event)){input_error=1;break;}
    for(size_t k=0;k<(size_t)got/sizeof(*events);k++){
     if(count==4096){overflow=1;continue;}
     queued[count].e=events[k];queued[count].node=i;queued[count].order=count;count++;
    }
   }
  }
 }
 if(overflow||changed)input_error=1;
 if(!input_error&&tip_events(c,queued,count)<0)input_error=1;
 if(input_error){closeall(c);c->avail=0;}
 long long now=screen_clock_ms();wake_reap(c,now);
 int screen_due=screen_changed||changed||input_error||now-last_screen>=500;
 int sc=screen_due?screen():c->screen;if(screen_due)last_screen=now;
 if(sc!=c->screen)apply(c,sc);
 if(input_error||changed){discover(c);apply(c,sc);}
}

if(c->wake_pid>0){kill(c->wake_pid,SIGKILL);waitpid(c->wake_pid,NULL,WNOHANG);}
release(c);closeall(c);if(c->ino>=0)close(c->ino);unlinkat(c->root,"guard.receipt",0);close(c->lock);close(c->root);return 0;}
static int avail(void){struct ctx c={.ino=-1};discover(&c);int x=c.avail;closeall(&c);return x;}
static int cmd(const char*a,const char*r){int d=rootfd(r),s=screen();if(d<0){json(0,0,s,0,0,"invalid-root");return 1;}if(!strcmp(a,"probe")){int x=avail();close(d);json(1,0,s,0,x,x?"ready":"no-dedicated-pen-tip-node");return 0;}if(!strcmp(a,"status")){struct ctx c={.root=d};pid_t p;unsigned long long st;char b[80];int x=avail(),en=receipt(&c,&p,&st,b)==0&&live(p,st,b);close(d);json(1,en,s,0,x,en?"running":x?"ready":"no-dedicated-pen-tip-node");return 0;}if(!strcmp(a,"stop")){struct ctx c={.root=d};pid_t p;unsigned long long st;char b[80];if(receipt(&c,&p,&st,b)<0||!live(p,st,b)){unlinkat(d,"guard.receipt",0);close(d);json(1,0,s,0,avail(),"already-stopped");return 0;}kill(p,SIGTERM);int ok=0;for(int i=0;i<100;i++){if(!live(p,st,b)){ok=1;break;}usleep(20000);}if(!ok&&live(p,st,b)){kill(p,SIGKILL);for(int i=0;i<20;i++){if(!live(p,st,b)){ok=1;break;}usleep(20000);}}if(ok)unlinkat(d,"guard.receipt",0);close(d);json(ok,ok?0:1,s,0,avail(),ok?"stopped":"stop-timeout");return ok?0:1;}
int l=ownfd(d,"singleton.lock",1,O_RDWR|O_CREAT);if(l<0||flock(l,LOCK_EX|LOCK_NB)){if(l>=0)close(l);close(d);json(0,0,s,0,0,"already-running-or-lock-unavailable");return 1;}struct ctx c={.root=d,.lock=l,.ino=-1};int h[2];if(pipe2(h,O_CLOEXEC)<0){close(l);close(d);json(0,0,s,0,0,"handshake-pipe-failed");return 1;}pid_t p=fork();if(p==0){setsid();int z=open("/dev/null",O_RDWR|O_CLOEXEC);if(z>=0){dup2(z,0);dup2(z,1);dup2(z,2);if(z>2)close(z);}close(h[0]);_exit(loop(&c,h[1])?1:0);}if(p<0){close(h[0]);close(h[1]);close(l);close(d);json(0,0,s,0,0,"fork-failed");return 1;}close(h[1]);close(l);close(d);struct pollfd q={h[0],POLLIN,0};char ch=0;if(poll(&q,1,2500)>0)read(h[0],&ch,1);close(h[0]);if(ch=='R'){json(1,1,s,0,avail(),"started");return 0;}json(0,0,s,0,avail(),"daemon-not-ready");return 1;}
int main(int ac,char**av){if(ac==2)return cmd("start",av[1]);if(ac==3){const char*a=av[1];if(!strcmp(a,"enable"))a="start";if(!strcmp(a,"disable"))a="stop";if(!strcmp(a,"probe")||!strcmp(a,"start")||!strcmp(a,"status")||!strcmp(a,"stop"))return cmd(a,av[2]);}fprintf(stderr,"usage: pen-tip-guard probe|start|status|stop ROOT\n");return 2;}
