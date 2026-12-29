/* Exercise production fallback selection and actual supervisor/exec/stop paths.
 * Fake relay is an explicit no-listener CLI, never a substitute mTLS test. */
#define _GNU_SOURCE
#include <sched.h>
#include <errno.h>
#include <sys/stat.h>
#include <stddef.h>
#include <unistd.h>
#include <string.h>
#include <limits.h>
static char fixture_relay_path[PATH_MAX];
static void fixture_owner(struct stat *st) {
  struct stat target;
  if (*fixture_relay_path && !stat(fixture_relay_path, &target) &&
      st->st_dev == target.st_dev && st->st_ino == target.st_ino)
    st->st_uid = 0;
}
static int fixture_fstatat(int fd, const char *path, struct stat *st, int flags) {
  int r = fstatat(fd, path, st, flags);
  if (!r) fixture_owner(st);
  return r;
}
/* PRoot presents / and /root as 0777 although fixtures are private. Normalize
 * only these two sandbox ancestors and the copied helper's owner mapping.
 * File modes, inode, link count, size and timestamps remain real. */
static int fixture_fstat(int fd, struct stat *st) {
  int r=fstat(fd,st); struct stat a,b;
  if(!r&&S_ISDIR(st->st_mode)&&!stat("/",&a)&&!stat("/root",&b)&&
     ((st->st_dev==a.st_dev&&st->st_ino==a.st_ino)||
      (st->st_dev==b.st_dev&&st->st_ino==b.st_ino))) st->st_mode &= ~022;
  if (!r) fixture_owner(st);
  return r;
}
#define fstat fixture_fstat
#define fstatat fixture_fstatat
static int kernel_error = ENOSYS;
static int fallback_clone(int (*fn)(void *), void *stack, int flags, void *arg, ...) {
  (void)fn; (void)stack; (void)flags; (void)arg;
  errno = kernel_error; return -1;
}
#define clone fallback_clone
static int fixture_execve(const char*p,char*const args[],char*const env[]){char*fixed[8];int i;for(i=0;i<7&&args[i];i++)fixed[i]=args[i];fixed[i]=NULL;fixed[0]=(char*)p;return execve(p,fixed,env);}
#define execve fixture_execve
#define main controller_main
#include "../tools/internal_debug_device.c"
#undef main
#undef clone
#undef execve
#undef fstat
#undef fstatat
#include <assert.h>
static int fake_cli(int argc, char **argv) {
  assert(argc == 6 && !strcmp(argv[1], "run"));
  assert(!strcmp(argv[3], "192.168.1.9") && !strcmp(argv[4], "23456"));
  char marker[PATH_MAX+32]; snprintf(marker,sizeof marker,"%s/cli.ok",argv[2]);
  int f=open(marker,O_WRONLY|O_CREAT|O_EXCL,0600);assert(f>=0);close(f);
  signal(SIGTERM,onstop);
  int ready=atoi(argv[5]);assert(write(ready,"READY\n",6)==6);close(ready);
  while(!ending)pause();
  /* Delayed cleanup stands in for the relay's worker/watchdog wait. */
  nap(350);
  snprintf(marker,sizeof marker,"%s/cleanup.ok",argv[2]);
  f=open(marker,O_WRONLY|O_CREAT|O_EXCL,0600);assert(f>=0);close(f);
  return 0;
}
static void copy_self(void) {
  const char*exe=getenv("FALLBACK_TEST_EXEC");int in=open(exe?exe:"/proc/self/exe",O_RDONLY),out=openat(dirfd_,"internal-lan-relay",O_WRONLY|O_CREAT|O_EXCL,0700);
  assert(in>=0&&out>=0);char buf[8192];ssize_t z;
  while((z=read(in,buf,sizeof buf))>0)assert(write(out,buf,(size_t)z)==z);
  assert(!z);close(in);close(out);
}
int main(int argc, char **argv) {
  if(argc>1&&!strcmp(argv[1],"run"))return fake_cli(argc,argv);
  assert(!geteuid());umask(077);reset_controller_signals();
  ssize_t z=readlink("/proc/self/exe",self,sizeof self-1);assert(z>0);self[z]=0;
  snprintf(rootdir,sizeof rootdir,"/root/internal-debug-fallback-%ld",(long)getpid());
  assert(!mkdir(rootdir,0700));dirfd_=safe_dir(rootdir,1);assert(dirfd_>=0);
  assert(!mkdirat(dirfd_,"relay",0700));int rd=openat(dirfd_,"relay",O_RDONLY|O_DIRECTORY);assert(rd>=0);
  assert(transport_read()==0);assert(transport_signal(1)==SIGTERM&&transport_signal(0)==SIGKILL);
  assert(!writefile("session.transport","corrupt"));assert(transport_read()<0);
  unlinkat(dirfd_,"session.transport",0);
  int channel=-1;
  assert(transport_start(&channel)<0&&relay_mode==1); /* absent certs */
  const char *certs[]={"server.crt","server.key","client-ca.pem"};
  for(unsigned i=0;i<3;i++){int f=openat(rd,certs[i],O_CREAT|O_WRONLY,0600);assert(f>=0);assert(write(f,"placeholder",11)==11);close(f);}
  snprintf(fixture_relay_path,sizeof fixture_relay_path,"%s/internal-lan-relay",rootdir);
  copy_self();assert(!relay_preflight());
  assert(!fchmodat(dirfd_,"internal-lan-relay",0755,0));assert(relay_preflight()<0);
  assert(!fchmodat(dirfd_,"internal-lan-relay",0700,0));assert(!relay_preflight());
  assert(!linkat(dirfd_,"internal-lan-relay",dirfd_,"relay-hardlink",0));assert(relay_preflight()<0);
  assert(!unlinkat(dirfd_,"relay-hardlink",0));
  kernel_error=ENOSYS;
  pid_t probe=transport_start(&channel);assert(probe>1&&relay_mode);
  close(channel);assert(waitpid(probe,NULL,0)==probe);channel=-1;
  kernel_error=EPERM;assert(transport_start(&channel)<0&&!relay_mode); /* no permission downgrade */
  kernel_error=EINVAL;assert(!open_lock());
  pid_t p=transport_start(&channel);if(p<0)fprintf(stderr,"start errno=%d mode=%d\n",errno,relay_mode);assert(p>1&&relay_mode);assert(relay_binary_same());unsigned long long pt=ticks(p);assert(pt);
  assert(!writefile("session.transport","relay"));
  strcpy(sid,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");assert(!writefile("session.id",sid));assert(!relay_principal());char principal[160];
  assert(!readfile(rd,"principal",principal,sizeof principal,1));assert(!strcmp(principal,"psdebug-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"));
  const char command[]="R 192.168.1.9 23456\n";
  assert(write(channel,command,sizeof command-1)==sizeof command-1);
  struct pollfd q={channel,POLLIN,0};char c;int event=poll(&q,1,6000);ssize_t count=read(channel,&c,1);if(event!=1||count!=1||c!='Y'){int status=0;waitpid(p,&status,0);fprintf(stderr,"supervisor status=%d event=%d count=%ld root=%s\n",status,event,(long)count,rootdir);}assert(event==1&&count==1&&c=='Y');
  pid_t relay=ssh_pid(p);assert(relay>1);strcpy(ip,"192.168.1.9");
  assert(!listener(relay,23456)); /* READY alone cannot announce active */
  assert(!faccessat(rd,"cli.ok",F_OK,0));
  char state[256];snprintf(state,sizeof state,"2000000000 1 %ld %llu 23456 %lld\n",(long)p,pt,now()+60);
  assert(!writefile("controller.state",state));close(lockfd);lockfd=-1;
  assert(controller_busy());assert(session_stop());assert(!same(p,pt));assert(!controller_busy());
  char closed_sid[130];assert(!readfile(dirfd_,"teardown.pending",closed_sid,sizeof closed_sid,1)&&!strcmp(closed_sid,sid));
  assert(!faccessat(rd,"cleanup.ok",F_OK,0));assert(waitpid(p,NULL,0)==p);close(channel);
  puts("PASS no-PID fallback: EINVAL/ENOSYS choose real supervisor CLI; EPERM fails closed");
  puts("PASS strict root files, hardlink rejection, session principal and READY without listener rejected");
  puts("PASS relay cancel: TERM, delayed cleanup completed, supervisor exited and lock released");
  for(unsigned i=0;i<3;i++)unlinkat(rd,certs[i],0);
  unlinkat(rd,"principal",0);unlinkat(rd,"cli.ok",0);unlinkat(rd,"cleanup.ok",0);close(rd);
  const char *files[]={"internal-lan-relay","controller.state","controller.lock","session.transport","cancel.request","last.stage","teardown.pending","session.id"};
  for(unsigned i=0;i<sizeof files/sizeof *files;i++)unlinkat(dirfd_,files[i],0);
  close(relay_binary_fd);close(dirfd_);char rp[PATH_MAX+32];snprintf(rp,sizeof rp,"%s/relay",rootdir);assert(!rmdir(rp));assert(!rmdir(rootdir));
  return 0;
}
