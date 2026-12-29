/* LAN fallback lifecycle. Included by internal_debug_device.c after namespace
 * helpers. Authentication remains in the mTLS relay; never substitute a shell.
 */
static int relay_mode;
static struct stat relay_binary_stat;
static int relay_binary_fd = -1;
static int relay_preflight(void) {
  char path[PATH_MAX + 32], buf[32768];
  snprintf(path, sizeof path, "%s/relay", rootdir);
  int d = safe_dir(path, 1);
  if (d < 0) return -1;
  const char *names[] = {"server.crt", "server.key", "client-ca.pem"};
  for (unsigned k = 0; k < sizeof names / sizeof *names; k++) {
    if (readfile(d, names[k], buf, sizeof buf, 1)) { close(d); return -1; }
  }
  close(d);
  int f = openat(dirfd_, "internal-lan-relay", O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
  struct stat st;
  if (f < 0) return -1;
  if (fstat(f, &st) || !S_ISREG(st.st_mode) || st.st_uid || st.st_nlink != 1 ||
      (st.st_mode & 07777) != 0700 || st.st_size < 1) { close(f); return -1; }
  if (relay_binary_fd >= 0) close(relay_binary_fd);
  relay_binary_fd = f;
  relay_binary_stat = st;
  return 0;
}
static int relay_principal(void) {
  char path[PATH_MAX + 32], principal[160];
  snprintf(path, sizeof path, "%s/relay", rootdir);
  int d = safe_dir(path, 1);
  if (d < 0) return -1;
  snprintf(principal, sizeof principal, "psdebug-%s", sid);
  int saved = dirfd_;
  dirfd_ = d;
  int r = writefile("principal", principal);
  dirfd_ = saved;
  close(d);
  return r;
}
static int relay_binary_same(void) {
  struct stat a, b;
  return relay_binary_fd >= 0 && !fstat(relay_binary_fd, &a) &&
    !fstatat(dirfd_, "internal-lan-relay", &b, AT_SYMLINK_NOFOLLOW) &&
    S_ISREG(b.st_mode) && !b.st_uid && b.st_nlink == 1 &&
    (b.st_mode & 07777) == 0700 && a.st_dev == b.st_dev && a.st_ino == b.st_ino &&
    b.st_dev == relay_binary_stat.st_dev && b.st_ino == relay_binary_stat.st_ino &&
    b.st_size == relay_binary_stat.st_size && b.st_mtim.tv_sec == relay_binary_stat.st_mtim.tv_sec &&
    b.st_mtim.tv_nsec == relay_binary_stat.st_mtim.tv_nsec;
}
static void relay_close_fds(int keep) {
  DIR *d = opendir("/proc/self/fd");
  if (d) {
    struct dirent *e;
    while ((e = readdir(d))) {
      char *tail; long f = strtol(e->d_name, &tail, 10);
      if (!*tail && f >= 3 && f <= INT_MAX && f != keep && f != dirfd(d)) close((int)f);
    }
    closedir(d); return;
  }
  long top = sysconf(_SC_OPEN_MAX);
  if (top < 0 || top > 65536) top = 65536;
  for (int f = 3; f < top; f++) if (f != keep) close(f);
}
/* The forked supervisor is this executable and retains the inherited lock.
 * It outlives a dead controller until relay has reaped its complete child tree.
 * Never SIGKILL this process: PID namespace teardown is unavailable here. */
static int relay_supervise(int fd, pid_t owner) {
  ending = 0;
  signal(SIGTERM, onstop); signal(SIGINT, onstop); signal(SIGCHLD, SIG_DFL);
  if (prctl(PR_SET_CHILD_SUBREAPER, 1) || prctl(PR_SET_PDEATHSIG, SIGTERM) ||
      getppid() != owner) return 120;
  if (write(fd, "N", 1) != 1) return 121;
  char cmd[128]; size_t used = 0;
  while (!ending && used < sizeof cmd - 1) {
    struct pollfd q = {fd, POLLIN|POLLHUP, 0};
    int r = poll(&q, 1, 100);
    if (r < 0 && errno != EINTR) return 121;
    if (r > 0) {
      ssize_t z = read(fd, cmd + used, 1);
      if (z != 1) return 121;
      if (cmd[used++] == '\n') break;
    }
  }
  if (ending || !used || cmd[used-1] != '\n') return 121;
  cmd[used] = 0;
  char address[32], port[8], extra;
  int pn;
  int parsed = sscanf(cmd, "R %31s %7s %c", address, port, &extra);
  if (parsed != 2 || inet_addr(address) == INADDR_NONE ||
      sscanf(port, "%d", &pn) != 1 || pn < 1 || pn > 65535) return 124;
  if (!relay_binary_same()) return 126;
  int ready[2]; if (pipe2(ready, O_CLOEXEC)) return 122;
  pid_t p = fork();
  if (!p) {
    close(ready[0]);
    if (prctl(PR_SET_PDEATHSIG, SIGTERM) || getppid() == 1) _exit(125);
    signal(SIGTERM, SIG_DFL); signal(SIGINT, SIG_DFL);
    char binary[PATH_MAX + 32], directory[PATH_MAX + 32], rf[16];
    snprintf(binary, sizeof binary, "%s/internal-lan-relay", rootdir);
    snprintf(directory, sizeof directory, "%s/relay", rootdir);
    snprintf(rf, sizeof rf, "%d", ready[1]);
    if (fcntl(ready[1], F_SETFD, 0)) _exit(125);
    relay_close_fds(ready[1]);
    char *const args[] = {binary, "run", directory, address, port, rf, NULL};
    char *const env[] = {"PATH=/usr/sbin:/usr/bin:/sbin:/bin", NULL};
    execve(binary, args, env); _exit(127);
  }
  close(ready[1]);
  if (p < 0) { close(ready[0]); return 122; }
  struct pollfd q = {ready[0], POLLIN, 0};
  char message[6]; size_t got = 0; long long until = now()+5;
  while (!ending && got < sizeof message && now() < until) {
    int r = poll(&q, 1, 100);
    if (r > 0) { ssize_t z = read(ready[0], message+got, sizeof message-got); if(z <= 0) break; got += (size_t)z; }
  }
  close(ready[0]);
  int started = !ending && got == sizeof message && !memcmp(message, "READY\n", 6);
  if (started && write(fd, "Y", 1) != 1) started = 0;
  int signalled = 0, relay_done = 0;
  while (!relay_done) {
    int st; pid_t r = waitpid(p, &st, WNOHANG);
    if (r == p || (r < 0 && errno == ECHILD)) { relay_done = 1; break; }
    struct pollfd control = {fd, POLLIN|POLLHUP, 0};
    if (poll(&control, 1, 100) > 0) {
      char c; if (read(fd, &c, 1) <= 0 || c == 'T') ending = 1;
    }
    if ((!started || ending || getppid() != owner) && !signalled) { kill(p, SIGTERM); signalled = 1; }
  }
  /* Adoption is a second line of cleanup for an unexpectedly exited relay.
   * Its worker/watchdog PDEATHSIG paths must complete before lock release. */
  while (waitpid(-1, NULL, 0) > 0 || errno == EINTR) {}
  /* This supervisor holds the controller lock through complete relay teardown.
   * Record cleanup even if the controller died before its own done branch. */
  char completed[130];
  if(!readfile(dirfd_,"session.id",completed,sizeof completed,1)){
    trim(completed);if(secret_ok(completed))writefile("teardown.pending",completed);
  }
  close(fd);
  return started ? 0 : 123;
}
static pid_t relay_start(int *channel) {
  if (relay_preflight()) return -1;
  int s[2]; if (socketpair(AF_UNIX, SOCK_STREAM|SOCK_CLOEXEC, 0, s)) return -1;
  pid_t owner = getpid(), p = fork();
  if (!p) { close(s[0]); _exit(relay_supervise(s[1], owner)); }
  close(s[1]);
  if (p < 0) { close(s[0]); return -1; }
  struct pollfd q = {s[0], POLLIN, 0}; char c;
  if (poll(&q, 1, 3000) != 1 || read(s[0], &c, 1) != 1 || c != 'N') {
    kill(p, SIGTERM); close(s[0]);
    return -1;
  }
  *channel = s[0]; return p;
}
static int transport_read(void) {
  char mode[16];
  if (readfile(dirfd_, "session.transport", mode, sizeof mode, 1))
    return faccessat(dirfd_, "session.transport", F_OK, AT_SYMLINK_NOFOLLOW) ? 0 : -1;
  trim(mode);
  return !strcmp(mode, "relay") ? 1 : !strcmp(mode, "ssh") ? 0 : -1;
}
static int transport_signal(int mode) { return mode == 0 ? SIGKILL : SIGTERM; }
