/* Shared keepawake owner for the entire assist lifetime, before register.
 * awake-helper is copied beside psassist; both app and assist use data/power.
 * No private mount, fake music marker, display action or stock sleep replay.
 */
#if defined(ASSIST_PRODUCTION_BUILD) && defined(ASSIST_POWER_TRANSPORT_TEST)
#error "Transport-only test bypass is forbidden in production"
#endif
#ifdef ASSIST_POWER_TRANSPORT_TEST
static int power_install(void){return 1;}
static int power_refresh(void){return 1;}
static void power_cleanup(int normal){(void)normal;}
static int power_legacy_clean(void){return 1;}
static void power_gate(int argc,char **argv){(void)argc;(void)argv;_exit(94);}
#else
#define POWER_TARGET "/usr/bin/system_sleep_wakeup"
static char shared_power_root[PATH_MAX],shared_power_helper[PATH_MAX];
static long long shared_power_last=0;
static int shared_power_acquired=0;
static int power_path(const char *p){
 if(!p||p[0]!='/'||strlen(p)>PATH_MAX-128)return 0;
 for(;*p;p++)if(!isalnum((unsigned char)*p)&&!strchr("/._-",*p))return 0;
 return 1;
}
static int power_paths(void){
 if(*shared_power_root)return 1;
 char fdpath[64],assist[PATH_MAX],canonical[PATH_MAX];snprintf(fdpath,sizeof fdpath,"/proc/self/fd/%d",rootfd);
 ssize_t n=readlink(fdpath,assist,sizeof assist-1);if(n<=0)return 0;assist[n]=0;
 if(!realpath(assist,canonical)||!power_path(canonical))return 0;
 char *slash=strrchr(canonical,'/');if(!slash||strcmp(slash,"/assist"))return 0;
 if(snprintf(shared_power_helper,sizeof shared_power_helper,"%s/awake-helper",canonical)>=(int)sizeof shared_power_helper)return 0;
 *slash=0;
 if(snprintf(shared_power_root,sizeof shared_power_root,"%s/power",canonical)>=(int)sizeof shared_power_root)return 0;
 return 1;
}
static int power_cli(const char *action){
 if(!power_paths())return 0;
 int executable=open(shared_power_helper,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);if(executable<0)return 0;
 struct stat st;if(fstat(executable,&st)||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&022)||!(st.st_mode&0100)){close(executable);return 0;}
 pid_t owner=getpid();unsigned long long start=born;
 pid_t p=fork();if(p<0){close(executable);return 0;}
 if(!p){
  prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()!=owner)_exit(125);
  char pid[32],stamp[32];snprintf(pid,sizeof pid,"%ld",(long)owner);snprintf(stamp,sizeof stamp,"%llu",start);
  /* Hold the verified helper descriptor until pathname identity revalidation. */
  closeothers(executable,-1);nullio();
  char *args[]={shared_power_helper,(char*)action,shared_power_root,pid,stamp,"90",NULL};
  if(!strcmp(action,"assist-release"))args[5]=NULL;
  if(!strcmp(action,"status"))args[3]=NULL;
  /* Revalidate the private helper immediately before pathname exec. Some
   * stock kernels lack execveat; PRoot cannot execute proc fd descriptors. */
  struct stat current;
  if(lstat(shared_power_helper,&current)||!S_ISREG(current.st_mode)||current.st_dev!=st.st_dev||current.st_ino!=st.st_ino)_exit(126);
  char *env[]={"PATH=/usr/sbin:/usr/bin:/sbin:/bin",NULL};execve(shared_power_helper,args,env);_exit(127);
 }
 close(executable);int status=0;
 for(int i=0;i<100;i++){if(waitpid(p,&status,WNOHANG)==p)return WIFEXITED(status)&&!WEXITSTATUS(status);struct timespec t={0,50000000};nanosleep(&t,NULL);}
 kill(p,SIGKILL);waitpid(p,&status,0);return 0;
}
static int power_install(void){
 if(shared_power_acquired)return 1;
 if(!power_cli("assist-acquire")){atomictext("power.status","not-protected\n");return 0;}
 shared_power_acquired=1;shared_power_last=nowsec();atomictext("power.status","protected\n");return 1;
}
static int power_refresh(void){
 if(!shared_power_acquired)return 0;
 if(nowsec()-shared_power_last<10)return 1;
 if(!power_cli("assist-renew")){atomictext("power.status","not-protected\n");return 0;}
 shared_power_last=nowsec();return 1;
}
static void power_cleanup(int normal){
 (void)normal;
 if(!shared_power_acquired)return;
 /* Never report ENDED/release the assist flock while shared rollback is
  * pending. The sidecar retries only this owner's release, not acquisition. */
 while(!power_cli("assist-release")){
  atomictext("power.status","release-pending\n");statusfile("cleanup-pending");nap();
 }
 shared_power_acquired=0;atomictext("power.status","released\n");
}
static void power_gate(int argc,char **argv){(void)argc;(void)argv;_exit(94);}
static int power_legacy_clean(void){
 /* Prior 1.1.2 residue is inspected, never dismantled by the new core. */
 struct stat wrapper,target,metadata;
 if(!fstatat(rootfd,"power-wrapper.sh",&wrapper,AT_SYMLINK_NOFOLLOW)){
  if(!S_ISREG(wrapper.st_mode)||wrapper.st_uid!=geteuid())return 0;
  if(!stat(POWER_TARGET,&target)&&target.st_dev==wrapper.st_dev&&target.st_ino==wrapper.st_ino)return 0;
 }else if(errno!=ENOENT)return 0;
 char b[256],extra;long owner;unsigned long long start,dev,ino;unsigned long id;
 if(!fstatat(rootfd,"power.mount",&metadata,AT_SYMLINK_NOFOLLOW)){
  if(!readtext("power.mount",b,sizeof b)||sscanf(b,"PAP1 %ld %llu %lu %llu %llu %c",&owner,&start,&id,&dev,&ino,&extra)!=5)return 0;
  if(!stat(POWER_TARGET,&target)&&(unsigned long long)target.st_dev==dev&&(unsigned long long)target.st_ino==ino)return 0;
 }else if(errno!=ENOENT)return 0;
 if(!fstatat(rootfd,"power.lease",&metadata,AT_SYMLINK_NOFOLLOW)){
  long long until;if(!readtext("power.lease",b,sizeof b)||sscanf(b,"PAP1 %ld %llu %lld %c",&owner,&start,&until,&extra)!=3)return 0;
  if(owner>1&&owner<=INT_MAX&&procstart((pid_t)owner)==start&&sameexe((pid_t)owner))return 0;
 }else if(errno!=ENOENT)return 0;
 return 1;
}
#endif
