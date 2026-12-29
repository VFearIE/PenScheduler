/* Include production source to test actual safety primitives without
 * networking. */
#define main controller_main
#include "../tools/internal_debug_device.c"
#undef main
#include <assert.h>

static int escaped(void *unused) {
  (void)unused;
  setsid();
  for (;;)
    pause();
  return 0;
}
static int tree_init(void *arg) {
  int fd = *(int *)arg;
  assert(getpid() == 1);
  assert(!prctl(PR_SET_PDEATHSIG, SIGKILL));
  void *stack = malloc(65536);
  assert(stack);
  assert(clone(escaped, (char *)stack + 65536, SIGCHLD, NULL) > 0);
  assert(write(fd, "T", 1) == 1);
  for (;;)
    pause();
  return 0;
}
int main(void) {
  assert(allowed_identity("RK3562_Y03_V0", "f8:ed:ae:39:42:33"));
  assert(allowed_identity("RK3562_Y02_V0", "60:7d:09:96:00:13"));
  assert(allowed_identity("Almond_V0", "4c:11:54:84:6f:6f"));
  assert(!allowed_identity("RK3562_Y03_V0", "60:7d:09:96:00:13"));
  assert(!allowed_identity("RK3562_Y02_V0", "f8:ed:ae:39:42:33"));
  assert(!allowed_identity("RK3562_Y03_V0", "F8:ED:AE:39:42:33"));
  assert(!allowed_identity("RK3562_Y02-1_V0", "60:7d:09:d9:06:16"));
  assert(!allowed_identity("RK3562_Y03_V0-extra", "f8:ed:ae:39:42:33"));
  puts("PASS exact P5/X7/Space One local identities; cross-device and unknown denied");
  assert(secret_ok("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  assert(!secret_ok("x\nsecret"));
  assert(!secret_ok("short"));
  const char *key =
      "ssh-ed25519 "
      "AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  assert(key_ok(key));
  assert(!key_ok("ssh-ed25519 invalid"));
  assert(!key_ok("command=evil ssh-ed25519 AAAA"));
  char b[4096];
  snprintf(b, sizeof b, "%s\n", key);
  assert(!key_ok(b));
  assert(safe_dir("/tmp/anything", 1) < 0); /* writable parent */
  assert(safe_dir("/root/../root", 1) < 0);
  assert(safe_dir("/root//x", 1) < 0);
  signal(SIGCHLD,SIG_IGN);reset_controller_signals();
  struct sigaction inherited;assert(!sigaction(SIGCHLD,NULL,&inherited));assert(inherited.sa_handler==SIG_DFL);
  pid_t reaped=fork();assert(reaped>=0);if(!reaped)_exit(0);assert(wait_bounded(reaped,1)==0);
  puts("PASS controller resets inherited SIGCHLD and reaps successful network child");
  assert(ticks(getpid()));
  assert(same(getpid(), ticks(getpid())));
  assert(!same(getpid(), ticks(getpid()) + 1));
  assert(!json_init());
  const char *end = NULL;
  Json *j =
      jparse("{\"stop\":true,\"remaining\":12,\"token\":\"abc\"}", &end, 1);
  assert(j && jb(j, "stop") && ji(j, "remaining", -1) == 12 &&
         !strcmp(js(j, "token"), "abc"));
  jfree(j);
  j = jparse("{\"remaining\":1.25}", &end, 1);
  assert(ji(j, "remaining", -1) == -1);
  jfree(j);
  snprintf(rootdir, sizeof rootdir, "/root/internal-debug-unit-%ld",
           (long)getpid());
  assert(!mkdir(rootdir, 0700));
  dirfd_ = open(rootdir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  assert(dirfd_ >= 0);
  assert(!writefile("device.token",
                    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  assert(!readfile(dirfd_, "device.token", b, sizeof b, 1));
  assert(!fchmodat(dirfd_, "device.token", 0644, 0));
  assert(readfile(dirfd_, "device.token", b, sizeof b, 1) < 0);
  assert(!unlinkat(dirfd_, "device.token", 0));
  assert(!symlinkat("/etc/passwd", dirfd_, "device.token"));
  assert(readfile(dirfd_, "device.token", b, sizeof b, 1) < 0);
  assert(!unlinkat(dirfd_, "device.token", 0));
  assert(!writefile("sshd_config", "placeholder"));
  strcpy(ip, "192.168.1.9");
  strcpy(cidr, "192.168.1.0/24");
  strcpy(self, "/usr/sbin/internal-debug-device");
  assert(!config(23456));
  assert(!readfile(dirfd_, "sshd_config", b, sizeof b, 1));
  assert(strstr(b, "AuthorizedKeysFile none\n"));
  assert(strstr(b, "Match Address *,!192.168.1.0/24"));
  assert(strstr(b, "DisableForwarding yes"));
  assert(!strstr(b, "Subsystem"));
  assert(!strstr(b, "UsePAM"));
  strcpy(sid, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  seq = 0;
  deadline = now() + 1800;
  j = jparse(
      "{\"session\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"seq\":0,"
      "\"token\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"remaining\":"
      "30,\"stop\":false}",
      &end, 1);
  assert(response(j, 1) == 0);
  assert(deadline <= now() + 30);
  jfree(j);
  j = jparse(
      "{\"session\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"seq\":1,"
      "\"token\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"remaining\":"
      "1800}",
      &end, 1);
  assert(response(j, 0) < 0);
  jfree(j);
  /* Actual production cancellation must account for an orphan init even
   * when its controller is absent. A local child is a lifecycle surrogate. */
  assert(readlink("/proc/self/exe",self,sizeof self-1)>0);
  pid_t orphan=fork();assert(orphan>=0);if(!orphan){for(;;)pause();}
  unsigned long long ot=0;for(int n=0;n<50&&!ot;n++){ot=ticks(orphan);nap(2);}assert(ot);
  char record[256];snprintf(record,sizeof record,"2000000000 1 %ld %llu 12345 %lld\n",(long)orphan,ot,now()+60);
  assert(!writefile("controller.state",record));assert(session_stop());assert(!same(orphan,ot));assert(waitpid(orphan,NULL,0)==orphan);
  unlinkat(dirfd_,"controller.state",0);unlinkat(dirfd_,"cancel.request",0);
  int ready[2];assert(!pipe(ready));pid_t holder=fork();assert(holder>=0);
  if(!holder){close(ready[0]);int f=openat(dirfd_,"controller.lock",O_CREAT|O_RDWR|O_NOFOLLOW,0600);assert(f>=0&&!flock(f,LOCK_EX));assert(write(ready[1],"L",1)==1);while(faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW))nap(5);close(f);_exit(0);}
  close(ready[1]);assert(read(ready[0],b,1)==1);close(ready[0]);assert(controller_busy());assert(session_stop());assert(waitpid(holder,NULL,0)==holder);
  unlinkat(dirfd_,"cancel.request",0);assert(!writefile("controller.state","corrupt"));assert(!session_stop());unlinkat(dirfd_,"controller.state",0);
  unlinkat(dirfd_,"cancel.request",0);unlinkat(dirfd_,"controller.lock",0);
  /* A live controller may be waiting for confirmed lease release. */
  assert(!pipe(ready));pid_t cleanup=fork();assert(cleanup>=0);
  if(!cleanup){close(ready[0]);signal(SIGTERM,SIG_IGN);int f=openat(dirfd_,"controller.lock",O_CREAT|O_RDWR|O_NOFOLLOW,0600);assert(f>=0&&!flock(f,LOCK_EX));assert(write(ready[1],"C",1)==1);while(faccessat(dirfd_,"release.ok",F_OK,AT_SYMLINK_NOFOLLOW))nap(10);close(f);_exit(0);}
  close(ready[1]);assert(read(ready[0],b,1)==1);close(ready[0]);unsigned long long cticks=ticks(cleanup);assert(cticks);
  snprintf(record,sizeof record,"%ld %llu 2000000000 1 0 %lld\n",(long)cleanup,cticks,now()+60);assert(!writefile("controller.state",record));
  assert(!session_stop());assert(same(cleanup,cticks));assert(controller_busy());assert(!writefile("release.ok","1"));assert(waitpid(cleanup,NULL,0)==cleanup);assert(session_stop());
  unlinkat(dirfd_,"release.ok",0);unlinkat(dirfd_,"controller.state",0);unlinkat(dirfd_,"cancel.request",0);unlinkat(dirfd_,"controller.lock",0);
  puts("PASS cleanup pending: controller is not force-killed; stop remains unconfirmed until release completes");
  puts("PASS real stop: orphan init reaped, starting lock cancelled, corrupt state never stopped");
  unlinkat(dirfd_, "sshd_config", 0);
  unlinkat(dirfd_, "session.bearer", 0);
  close(dirfd_);
  rmdir(rootdir);
  /* Kernel permission-dependent; never claim namespace tests passed if blocked.
   */
  int pipes[2];
  assert(!pipe2(pipes, O_CLOEXEC));
  void *stack = malloc(65536);
  assert(stack);
  pid_t p = clone(tree_init, (char *)stack + 65536, CLONE_NEWPID | SIGCHLD,
                  &pipes[1]);
  close(pipes[1]);
  free(stack);
  if (p < 0) {
    assert(errno == EPERM || errno == EINVAL || errno == ENOSYS);
    close(pipes[0]);
    puts("PASS safety primitives; SKIP kernel PID namespace (sandbox "
         "permission)");
    return 0;
  }
  struct pollfd q = {pipes[0], POLLIN, 0};
  assert(poll(&q, 1, 3000) == 1);
  assert(read(pipes[0], b, 1) == 1 && b[0] == 'T');
  close(pipes[0]);
  char path[128];
  snprintf(path, sizeof path, "/proc/%ld/task/%ld/children", (long)p, (long)p);
  int f = open(path, O_RDONLY);
  assert(f >= 0);
  ssize_t n = read(f, b, sizeof b - 1);
  close(f);
  assert(n > 0);
  b[n] = 0;
  pid_t child = (pid_t)strtol(b, NULL, 10);
  assert(child > 1);
  unsigned long long ct = ticks(child);
  assert(ct);
  kill(p, SIGKILL);
  assert(waitpid(p, NULL, 0) == p);
  assert(!same(child, ct));
  puts("PASS safety primitives and namespace setsid descendant teardown");
  return 0;
}
