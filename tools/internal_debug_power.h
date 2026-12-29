/* Include after controller primitives; parent host PID owns the lease.
 * Return 1 on success, 0 on failure. No networking or persistent user intent.
 */
#ifndef INTERNAL_DEBUG_POWER_H
#define INTERNAL_DEBUG_POWER_H
static char debug_power_helper[PATH_MAX], debug_power_root[PATH_MAX];
static pid_t debug_power_owner;
static unsigned long long debug_power_start;
static long long debug_power_last;
static int debug_power_owned, debug_power_attempted;
static int debug_power_app(const char *path, char *app, size_t cap) {
 const char *roots[]={
  "/userdisk/miniapp/data/mini_app/pkg/8001910000000099",
  "/userdata/miniapp/data/mini_app/pkg/8001910000000099",
  "/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099",
  "/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099"};
 for(size_t i=0;i<sizeof roots/sizeof roots[0];i++) {
  size_t n=strlen(roots[i]);
  if(!strncmp(path,roots[i],n)&&!strcmp(path+n,"/data/internal-debug")&&n<cap) {
   memcpy(app,path,n);app[n]=0;return 1;
  }
 }
 return 0;
}
static int debug_power_paths(void) {
 char canonical[PATH_MAX],app[PATH_MAX],data[PATH_MAX],assets[PATH_MAX];
 struct stat a,b,s;
 if(!realpath(rootdir,canonical)||strcmp(rootdir,canonical)||
    !debug_power_app(canonical,app,sizeof app))return 0;
 int d=safe_dir(canonical,1);
 if(d<0)return 0;
 int valid=!fstat(d,&a)&&!fstat(dirfd_,&b)&&a.st_dev==b.st_dev&&a.st_ino==b.st_ino;
 close(d);if(!valid)return 0;
 if(snprintf(data,sizeof data,"%s/data",app)>=(int)sizeof data||
    snprintf(assets,sizeof assets,"%s/assets",data)>=(int)sizeof assets||
    snprintf(debug_power_helper,sizeof debug_power_helper,"%s/awake-helper",assets)>=(int)sizeof debug_power_helper||
    snprintf(debug_power_root,sizeof debug_power_root,"%s/power",data)>=(int)sizeof debug_power_root)return 0;
 int assetfd=safe_dir(assets,0);if(assetfd<0)return 0;
 valid=!fstatat(assetfd,"awake-helper",&s,AT_SYMLINK_NOFOLLOW)&&S_ISREG(s.st_mode)&&
       !s.st_uid&&!(s.st_mode&022)&&(s.st_mode&0100);
 close(assetfd);if(!valid)return 0;
 int datafd=safe_dir(data,0);if(datafd<0)return 0;
 if(mkdirat(datafd,"power",0700)&&errno!=EEXIST){close(datafd);return 0;}
 int powerfd=openat(datafd,"power",O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
 close(datafd);if(powerfd<0)return 0;
 valid=!fstat(powerfd,&s)&&!s.st_uid&&(s.st_mode&07777)==0700;
 close(powerfd);return valid;
}
static int debug_power_json(const char *text,int release) {
 if(!jparse||!jget||!jfree)return 0;
 const char *end=NULL;Json *j=jparse(text,&end,1);
 if(!j)return 0;
 int ok=(j->type&255)==64,counts[3]={0,0,0};
 const char *keys[]={"ok","protected","assist"};
 for(Json *v=j->child;v;v=v->next)for(int i=0;i<3;i++)
  if(v->string&&!strcmp(v->string,keys[i]))counts[i]++;
 Json *a=jget(j,"ok"),*b=jget(j,"protected"),*c=jget(j,"assist");
 ok=ok&&counts[0]==1&&counts[1]==1&&counts[2]==1&&a&&b&&c&&
    (a->type&255)==2&&((b->type&255)==1||(b->type&255)==2)&&
    ((c->type&255)==1||(c->type&255)==2)&&
    (release||((b->type&255)==2&&(c->type&255)==2));
 jfree(j);return ok;
}
/* Bounded stdout capture; stderr is private, environment contains no secrets. */
static int debug_power_cli(const char *action) {
 if(!debug_power_paths()||getpid()!=debug_power_owner||
    ticks(debug_power_owner)!=debug_power_start)return 0;
 int executable=open(debug_power_helper,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);
 struct stat st;
 if(executable<0)return 0;
 if(fstat(executable,&st)||!S_ISREG(st.st_mode)||st.st_uid||
    (st.st_mode&022)||!(st.st_mode&0100)){close(executable);return 0;}
 int fds[2];if(pipe2(fds,O_CLOEXEC|O_NONBLOCK)){close(executable);return 0;}
 pid_t p=fork();
 if(!p) {
  prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()!=debug_power_owner)_exit(125);
  int devnull=open("/dev/null",O_RDWR);
  if(devnull<0||dup2(devnull,0)<0||dup2(devnull,2)<0||dup2(fds[1],1)<0)_exit(126);
  if(fcntl(1,F_SETFL,0)<0)_exit(126);
  struct stat current;
  if(lstat(debug_power_helper,&current)||!S_ISREG(current.st_mode)||current.st_uid||
     (current.st_mode&022)||!(current.st_mode&0100)||
     current.st_dev!=st.st_dev||current.st_ino!=st.st_ino)_exit(126);
  char pid[32],start[32];snprintf(pid,sizeof pid,"%ld",(long)debug_power_owner);
  snprintf(start,sizeof start,"%llu",debug_power_start);
  char *args[]={debug_power_helper,(char*)action,debug_power_root,pid,start,"90",NULL};
  if(!strcmp(action,"assist-release"))args[5]=NULL;
  char *env[]={"PATH=/usr/sbin:/usr/bin:/sbin:/bin",NULL};
  child_fds();execve(debug_power_helper,args,env);_exit(127);
 }
 close(executable);close(fds[1]);if(p<0){close(fds[0]);return 0;}
 char out[4096];size_t used=0;int complete=0,bad=0;
 long long until=now()+3;
 while(now()<until) {
  ssize_t n=read(fds[0],out+used,sizeof out-1-used);
  if(n>0){used+=(size_t)n;if(used==sizeof out-1){bad=1;break;}continue;}
  if(!n){complete=1;break;}
  if(errno!=EAGAIN&&errno!=EINTR){bad=1;break;}
  struct pollfd pollfd={fds[0],POLLIN|POLLHUP,0};poll(&pollfd,1,20);
 }
 close(fds[0]);if(!complete||bad)kill(p,SIGKILL);
 int status=wait_bounded(p,1);out[used]=0;
 if(memchr(out,0,used))bad=1;
 writefile("power.result",used?out:"no-helper-status\n");
 return complete&&!bad&&!status&&debug_power_json(out,!strcmp(action,"assist-release"));
}
static int debug_power_acquire(void) {
 if(debug_power_owned)return getpid()==debug_power_owner&&ticks(getpid())==debug_power_start;
 if(debug_power_attempted)return 0; /* Release uncertain acquisition before retry. */
 debug_power_owner=getpid();debug_power_start=ticks(debug_power_owner);
 if(debug_power_owner<=1||!debug_power_start)return 0;
 debug_power_attempted=1;
 if(!debug_power_cli("assist-acquire")) {
  writefile("power.status","not-protected\n");return 0;
 }
 debug_power_owned=1;debug_power_last=now();writefile("power.status","protected\n");return 1;
}
static int debug_power_refresh(void) {
 if(!debug_power_owned||getpid()!=debug_power_owner||ticks(getpid())!=debug_power_start)return 0;
 if(now()-debug_power_last<10)return 1;
 if(!debug_power_cli("assist-renew")){writefile("power.status","not-protected\n");return 0;}
 debug_power_last=now();writefile("power.status","protected\n");return 1;
}
static int debug_power_release(void) {
 if(!debug_power_attempted)return 1;
 if(!debug_power_cli("assist-release")){writefile("power.status","release-pending\n");return 0;}
 debug_power_owned=debug_power_attempted=0;writefile("power.status","released\n");return 1;
}
#endif
