/* Temporary, manually invoked LAN SSH. No boot integration; fail closed.
 * Namespace init death makes the kernel kill ALL descendants, including setsid.
 * This is lifecycle containment, not a security boundary against malicious
 * root.
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <ctype.h>
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <net/if.h>
#include <poll.h>
#include <sched.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define DENIED "该功能仅面向开发者开放"
#define SSHD "/usr/sbin/sshd"
#define PREFIX "/api/internal-debug/v1/"
static volatile sig_atomic_t ending;
static int dirfd_ = -1, lockfd = -1;
static char rootdir[PATH_MAX], self[PATH_MAX], origin[512], ca[PATH_MAX];
static char board[64], mac[32], ip[32], cidr[40], token[130], sid[130],
    bearer[130], hostpub[160];
static unsigned seq;
static long long deadline;
static int startup_heartbeat=-1;
static long long startup_limit;
static void startup_pulse(void){if(startup_heartbeat>=0){long long v=LLONG_MAX/4;(void)write(startup_heartbeat,&v,sizeof v);}}
static int manual_session;
static char login_ca_public[160];
typedef struct Json {
  struct Json *next, *prev, *child;
  int type;
  char *valuestring;
  int valueint;
  double valuedouble;
  char *string;
} Json;
static Json *(*jparse)(const char *, const char **, int);
static void (*jfree)(Json *);
static Json *(*jget)(const Json *, const char *);
static int json_init(void) {
  void *h = dlopen("libcjson.so.1", RTLD_NOW | RTLD_LOCAL);
  if (!h)
    h = dlopen("libcjson.so", RTLD_NOW | RTLD_LOCAL);
  if (!h)
    return -1;
  *(void **)(&jparse) = dlsym(h, "cJSON_ParseWithOpts");
  *(void **)(&jfree) = dlsym(h, "cJSON_Delete");
  *(void **)(&jget) = dlsym(h, "cJSON_GetObjectItemCaseSensitive");
  return jparse && jfree && jget ? 0 : -1;
}
static long long now(void) {
  struct timespec t;
  if (clock_gettime(CLOCK_BOOTTIME, &t))
    return LLONG_MAX / 2;
  return t.tv_sec;
}
static void nap(int ms) {
  struct timespec t = {ms / 1000, (ms % 1000) * 1000000L};
  nanosleep(&t, NULL);
}
static void onstop(int n) {
  (void)n;
  ending = 1;
}
static int clean(const char *s) {
  return s && *s &&
         strspn(s, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456"
                   "789_./:-") == strlen(s);
}
static int secret_ok(const char *s) {
  size_t n = s ? strlen(s) : 0;
  return n >= 43 && n <= 128 &&
         strspn(s, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456"
                   "789_-") == n;
}
static int key_ok(const char *s) {
  return s && strlen(s) == 80 &&
         !strncmp(s, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI", sizeof("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI")-1) &&
         strspn(s + 12, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz01"
                        "23456789+/=") == 68;
}
static const char *js(Json *j, const char *k) {
  Json *v = jget(j, k);
  return v && (v->type & 255) == 16 ? v->valuestring : NULL;
}
static int ji(Json *j, const char *k, int fallback) {
  Json *v = jget(j, k);
  return v && (v->type & 255) == 8 && v->valuedouble == v->valueint
             ? v->valueint
             : fallback;
}
static int jb(Json *j, const char *k) {
  Json *v = jget(j, k);
  return v && (v->type & 255) == 2;
}
static int string_field(Json *j, const char *k, char *out, size_t n) {
  const char *v = js(j, k);
  if (!v || strlen(v) >= n)
    return -1;
  strcpy(out, v);
  return 0;
}
static int safe_dir(const char *path, int private_) {
  if (!path || path[0] != '/' || !clean(path) || strlen(path) >= PATH_MAX ||
      strstr(path, "//") || (strlen(path)>1 && path[strlen(path)-1]=='/'))
    return -1;
  int fd = open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (fd < 0)
    return -1;
  struct stat rootstat;
  if (fstat(fd, &rootstat) || rootstat.st_uid || (rootstat.st_mode & 022)) {
    close(fd);
    return -1;
  }
  char b[PATH_MAX];
  strcpy(b, path + 1);
  char *save, *p = strtok_r(b, "/", &save);
  while (p) {
    if (!strcmp(p, ".") || !strcmp(p, "..")) {
      close(fd);
      return -1;
    }
    int n = openat(fd, p, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    close(fd);
    fd = n;
    if (fd < 0)
      return -1;
    struct stat st;
    if (fstat(fd, &st) || st.st_uid || st.st_mode & 022) {
      close(fd);
      return -1;
    }
    p = strtok_r(NULL, "/", &save);
  }
  struct stat st;
  if (fstat(fd, &st) || (private_ && (st.st_mode & 077))) {
    close(fd);
    return -1;
  }
  return fd;
}
static int readfile(int d, const char *name, char *out, size_t cap,
                    int private_) {
  int fd = openat(d, name, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0)
    return -1;
  struct stat s;
  if (fstat(fd, &s) || !S_ISREG(s.st_mode) || s.st_uid || s.st_nlink != 1 ||
      (s.st_mode & 022) || (private_ && (s.st_mode & 077)) || s.st_size < 1 ||
      (uint64_t)s.st_size >= cap) {
    close(fd);
    return -1;
  }
  ssize_t n = read(fd, out, cap - 1);
  close(fd);
  if (n != s.st_size)
    return -1;
  out[n] = 0;
  return 0;
}
static int writefile(const char *name, const char *body) {
  char tmp[128];
  snprintf(tmp, sizeof tmp, ".%s.%ld", name, (long)getpid());
  int fd = openat(dirfd_, tmp,
                  O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0)
    return -1;
  size_t n = strlen(body);
  int ok = write(fd, body, n) == (ssize_t)n && !fsync(fd);
  close(fd);
  if (!ok || renameat(dirfd_, tmp, dirfd_, name)) {
    unlinkat(dirfd_, tmp, 0);
    return -1;
  }
  return 0;
}
static void trim(char *s) {
  size_t n = strlen(s);
  while (n && (s[n - 1] == '\n' || s[n - 1] == '\r'))
    s[--n] = 0;
}
static unsigned long long ticks(pid_t pid) {
  char p[64], b[4096];
  snprintf(p, sizeof p, "/proc/%ld/stat", (long)pid);
  int fd = open(p, O_RDONLY | O_CLOEXEC);
  if (fd < 0)
    return 0;
  ssize_t n = read(fd, b, sizeof b - 1);
  close(fd);
  if (n <= 0)
    return 0;
  b[n] = 0;
  char *s = strrchr(b, ')');
  if (!s)
    return 0;
  s += 2;
  if(*s=='Z'||*s=='X')return 0;
  for (int f = 3; f < 22; f++) {
    s = strchr(s, ' ');
    if (!s)
      return 0;
    s++;
  }
  return strtoull(s, NULL, 10);
}
static int same(pid_t pid, unsigned long long t) {
  return pid > 1 && t && ticks(pid) == t;
}
static void quiet(void) {
  int fd = open("/dev/null", O_RDWR);
  if (fd >= 0) {
    dup2(fd, 0);
    dup2(fd, 1);
    dup2(fd, 2);
    if (fd > 2)
      close(fd);
  }
}
static void child_fds(void) {
  for (int n = 3; n < 1024; n++)
    close(n);
}
static int wait_bounded(pid_t pid, int seconds) {
  int st;
  long long end = now() + seconds;
  do {
    pid_t r = waitpid(pid, &st, WNOHANG);
    if (r == pid)
      return WIFEXITED(st) ? WEXITSTATUS(st) : 128;
    if (r < 0)
      return -1;
    nap(20);
  } while (now() < end);
  kill(pid, SIGKILL);
  while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {
  }
  return -1;
}
/* curl receives the request body on stdin. No credential enters
 * argv/environment. */
static Json *post_once(const char *action, const char *body,long long request_deadline) {
  if(strcmp(action,"stopped")&&strcmp(action,"login")&&(ending||faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW)==0))return NULL;
  int in[2], out[2];
  if (pipe2(in, O_CLOEXEC))
    return NULL;
  if (pipe2(out, O_CLOEXEC)) {
    close(in[0]);
    close(in[1]);
    return NULL;
  }
  char url[640];
  snprintf(url, sizeof url, "%s%s%s", origin, PREFIX, action);
  pid_t p = fork();
  if (!p) {
    prctl(PR_SET_PDEATHSIG, SIGKILL);
    dup2(in[0], 0);
    dup2(out[1], 1);
    int z = open("/dev/null", O_WRONLY);
    dup2(z, 2);
    child_fds();
    char *const args[] = {"/usr/bin/curl",
                          "-q",
                          "--silent",
                          "--fail",
                          "--proto",
                          "=https",
                          "--tlsv1.2",
                          "--noproxy",
                          "*",
                          "--connect-timeout",
                          "4",
                          "--max-time",
                          "7",
                          "--max-filesize",
                          "8192",
                          "--cacert",
                          ca,
                          "-H",
                          "Content-Type: application/json",
                          "--write-out",
                          "\n%{http_code}",
                          "--data-binary",
                          "@-",
                          url,
                          NULL};
    char *const env[] = {"PATH=/usr/sbin:/usr/bin:/sbin:/bin", NULL};
    execve(args[0], args, env);
    _exit(127);
  }
  close(in[0]);
  close(out[1]);
  if (p < 0) {
    close(in[1]);
    close(out[0]);
    return NULL;
  }
  size_t len = strlen(body);
  int good = write(in[1], body, len) == (ssize_t)len;
  close(in[1]);
  char buf[8193];
  size_t n = 0;
  long long end = request_deadline;
  fcntl(out[0], F_SETFL, O_NONBLOCK);
  while (now() < end) {
    startup_pulse();
    ssize_t got = read(out[0], buf + n, sizeof buf - 1 - n);
    if (got > 0) {
      n += (size_t)got;
      if (n == sizeof buf - 1) {
        good = 0;
        break;
      }
    } else if (!got)
      break;
    else if (errno != EAGAIN && errno != EINTR) {
      good = 0;
      break;
    }
    struct pollfd f = {out[0], POLLIN, 0};
    poll(&f, 1, 50);
  }
  close(out[0]);
  int rc=wait_bounded(p,1);
  buf[n]=0;
  char*http=strrchr(buf,'\n');int code=http?atoi(http+1):0;if(http)*http=0;
  char note[128];snprintf(note,sizeof note,"action=%s curl=%d http=%d bytes=%zu\n",action,rc,code,n);writefile("network.result",note);
  if(rc||!good||!n||code!=200)return NULL;
  const char *endp = NULL;
  Json *j = jparse(buf, &endp, 1);
  if (!j || (j->type & 255) != 64) {
    writefile("network.result","invalid-json");
    if (j)
      jfree(j);
    return NULL;
  }
  return j;
}
/* Retry only byte-identical requests under a fixed deadline. Server caches
 * only the immediately preceding response; retries cannot extend the lease. */
static Json *post(const char *action,const char *body){
 int replay=!strcmp(action,"poll")||!strcmp(action,"ready")||!strcmp(action,"stopped")||!strcmp(action,"login");
 long long limit=now()+(replay?14:9);
 if(startup_limit&&limit>startup_limit)limit=startup_limit;
 if(now()>=limit)return NULL;
 Json*j=post_once(action,body,replay&&now()+7<limit?now()+7:limit);
 if(!j&&replay&&now()<limit&&!ending){nap(100);j=post_once(action,body,limit);}
 return j;
}
static void identity_body(char *b, size_t n, const char *extra, int provision) {
  snprintf(b, n,
           "{\"session\":\"%s\",\"mac\":\"%s\",\"board\":\"%s\",\"%s\":\"%s\","
           "\"seq\":%u%s}",
           sid, mac, board, provision ? "device_token" : "token",
           provision ? token : bearer, seq + 1, extra ? extra : "");
}
static int response(Json *j, int claim) {
  if (!j)
    return -1;
  char next[130];
  int rem = ji(j, "remaining", -1), s = ji(j, "seq", -1);
  if (string_field(j, "token", next, sizeof next) || !secret_ok(next) ||
      rem < 0 || rem > 1800 || s != (claim ? 0 : (int)seq + 1))
    return -1;
  const char *rs = js(j, "session");
  Json *stop_value = jget(j, "stop");
  if (!stop_value ||
      ((stop_value->type & 255) != 1 && (stop_value->type & 255) != 2))
    return -1;
  if (!rs || strcmp(rs, sid))
    return -1;
  strcpy(bearer, next);
  seq = (unsigned)s;
  long long d = now() + rem;
  if (!manual_session&&d < deadline)
    deadline = d;
  if (writefile("session.bearer", bearer))
    return -1;
  return jb(j, "stop") || !rem ? 1 : 0;
}
static int allowed_identity(const char *candidate_board, const char *candidate_mac) {
  return (!strcmp(candidate_board, "Almond_V0") &&
          !strcmp(candidate_mac, "4c:11:54:84:6f:6f")) ||
         (!strcmp(candidate_board, "RK3562_Y02_V0") &&
          !strcmp(candidate_mac, "60:7d:09:96:00:13")) ||
         (!strcmp(candidate_board, "RK3562_Y03_V0") &&
          !strcmp(candidate_mac, "f8:ed:ae:39:42:33"));
}
static int identify(void) {
  int f[2];
  if (pipe2(f, O_CLOEXEC))
    return -1;
  pid_t p = fork();
  if (!p) {
    dup2(f[1], 1);
    quiet();
    dup2(f[1], 1);
    child_fds();
    execl("/usr/bin/get_pcba_version", "get_pcba_version", (char *)NULL);
    execl("/usr/sbin/get_pcba_version", "get_pcba_version", (char *)NULL);
    _exit(127);
  }
  close(f[1]);
  if (p < 0) {
    close(f[0]);
    return -1;
  }
  if (wait_bounded(p, 2)) {
    close(f[0]);
    return -1;
  }
  ssize_t n = read(f[0], board, sizeof board - 1);
  close(f[0]);
  if (n <= 0)
    return -1;
  board[n] = 0;
  trim(board);
  int fd = open("/sys/class/net/wlan0/address", O_RDONLY | O_CLOEXEC);
  if (fd < 0)
    return -1;
  n = read(fd, mac, sizeof mac - 1);
  close(fd);
  if (n <= 0)
    return -1;
  mac[n] = 0;
  trim(mac);
  return allowed_identity(board, mac) ? 0 : -1;
}
static int wlan(char *address, char *network) {
  int s = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
  if (s < 0)
    return -1;
  struct ifreq q;
  memset(&q, 0, sizeof q);
  strcpy(q.ifr_name, "wlan0");
  if (ioctl(s, SIOCGIFFLAGS, &q) || !(q.ifr_flags & IFF_UP) ||
      !(q.ifr_flags & IFF_RUNNING) || ioctl(s, SIOCGIFADDR, &q)) {
    close(s);
    return -1;
  }
  struct in_addr a = ((struct sockaddr_in *)&q.ifr_addr)->sin_addr;
  if ((ntohl(a.s_addr) & 0xffff0000) != 0xc0a80000) {
    close(s);
    return -1;
  }
  if (!inet_ntop(AF_INET, &a, address, 32) || ioctl(s, SIOCGIFNETMASK, &q)) {
    close(s);
    return -1;
  }
  close(s);
  uint32_t m = ntohl(((struct sockaddr_in *)&q.ifr_netmask)->sin_addr.s_addr),
           inv = ~m;
  if ((inv & (inv + 1)) || m < 0xffff0000U)
    return -1;
  unsigned bits = 0;
  for (uint32_t b = m; b; b <<= 1)
    bits++;
  a.s_addr &= htonl(m);
  char net[32];
  inet_ntop(AF_INET, &a, net, sizeof net);
  snprintf(network, 40, "%s/%u", net, bits);
  return 0;
}
static int reserve_port(int *port) {
  int s = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (s < 0)
    return -1;
  struct sockaddr_in a = {.sin_family = AF_INET};
  inet_pton(AF_INET, ip, &a.sin_addr);
  if (bind(s, (void *)&a, sizeof a)) {
    close(s);
    return -1;
  }
  socklen_t n = sizeof a;
  if (getsockname(s, (void *)&a, &n)) {
    close(s);
    return -1;
  }
  *port = ntohs(a.sin_port);
  return s;
}
static int config(int port) {
  char b[12000];
  int n = snprintf(
      b, sizeof b,
      "AddressFamily inet\nListenAddress %s\nPort %d\nHostKey "
      "%s/host_key\nHostKeyAlgorithms ssh-ed25519\nPidFile %s/sshd.pid\n"
      "PermitRootLogin prohibit-password\nAllowUsers "
      "root\nPubkeyAuthentication yes\nAuthenticationMethods "
      "publickey\nPubkeyAcceptedKeyTypes ssh-ed25519-cert-v01@openssh.com\n"
      "PasswordAuthentication no\nKbdInteractiveAuthentication no\n"
      "ChallengeResponseAuthentication no\nPermitEmptyPasswords no\nHostbasedAuthentication no\n"
      "AuthorizedKeysFile none\nAuthorizedPrincipalsFile %s/login.principals\n"
      "TrustedUserCAKeys %s/login_ca.pub\nAuthorizedKeysCommand none\n"
      "DisableForwarding yes\nAllowTcpForwarding "
      "no\nAllowStreamLocalForwarding no\nAllowAgentForwarding "
      "no\nX11Forwarding no\nPermitTunnel no\nGatewayPorts no\nPermitOpen "
      "none\nPermitListen none\n"
      "PermitTTY yes\nPermitUserRC no\nPermitUserEnvironment no\nStrictModes "
      "yes\nUseDNS no\nLogLevel QUIET\nLoginGraceTime 10\nMaxAuthTries "
      "2\nMaxSessions 1\nMaxStartups 2:50:3\n"
      "ClientAliveInterval 5\nClientAliveCountMax 2\nPrintMotd "
      "no\nPrintLastLog no\n"
      "Match Address *,!%s\n    DenyUsers *\n",
      ip, port, rootdir, rootdir, rootdir, rootdir, cidr);
  return n < 0 || (size_t)n >= sizeof b ? -1 : writefile("sshd_config", b);
}
static int ssh_check(void) {
  pid_t p = fork();
  if (!p) {
    quiet();
    child_fds();
    char path[PATH_MAX + 32];
    snprintf(path, sizeof path, "%s/sshd_config", rootdir);
    execl(SSHD, SSHD, "-t", "-f", path, (char *)NULL);
    _exit(127);
  }
  return p < 0 ? -1 : wait_bounded(p, 3);
}
static int ssh_preflight(void) {
  struct stat varst, emptyst;
  if (lstat("/var/empty", &emptyst) && errno == ENOENT) {
    if (lstat("/var", &varst) || !S_ISDIR(varst.st_mode) || varst.st_uid ||
        ((varst.st_mode & 022) && !(varst.st_mode & S_ISVTX)) ||
        mkdir("/var/empty", 0755) || chmod("/var/empty", 0755)) return -1;
  }
  int e = open("/var/empty", O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW);
  if (e < 0) return -1;
  int bad = lstat("/var", &varst) || !S_ISDIR(varst.st_mode) || varst.st_uid ||
      ((varst.st_mode & 022) && !(varst.st_mode & S_ISVTX)) ||
      fstat(e, &emptyst) || emptyst.st_uid || (emptyst.st_mode & 022);
  close(e); return bad ? -1 : 0;
}
struct namespace_args {
  int channel, other;
};
static int namespace_init(void *arg) {
  struct namespace_args *a = arg;
  int fd = a->channel;
  close(a->other);
  signal(SIGTERM, onstop);
  signal(SIGINT, onstop);
  signal(SIGALRM, onstop);
  signal(SIGCHLD, SIG_DFL);
  if (prctl(PR_SET_PDEATHSIG, SIGKILL) ||
      mount(NULL, "/", NULL, MS_REC | MS_PRIVATE, NULL) ||
      mount("proc", "/proc", "proc", MS_NOSUID | MS_NODEV | MS_NOEXEC, NULL))
    _exit(120);
  char cmd;
  if (write(fd, "N", 1) != 1 || read(fd, &cmd, 1) != 1 || (cmd != 'S' && cmd != 'M'))
    _exit(121);
  pid_t p = fork();
  if (p < 0)
    _exit(122);
  if (!p) {
    close(fd);
    quiet();
    int diagnostic=openat(dirfd_,"sshd.diag",O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW,0600);
    if(diagnostic>=0){dup2(diagnostic,2);close(diagnostic);}
    child_fds();
    char cfg[PATH_MAX + 32];
    snprintf(cfg, sizeof cfg, "%s/sshd_config", rootdir);
    char *const args[] = {SSHD, "-D", "-e", "-f", cfg, NULL};
    char *const env[] = {"PATH=/usr/sbin:/usr/bin:/sbin:/bin", NULL};
    execve(SSHD, args, env);
    _exit(127);
  }
  close(fd);
  if(cmd!='M')alarm(1800);
  while (!ending) {
    int st;
    pid_t r = waitpid(-1, &st, 0);
    if (r == p || (r < 0 && errno != EINTR))
      break;
  }
  return 0;
}
static pid_t namespace_start(int *channel) {
  int s[2];
  if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, s))
    return -1;
  void *stack = malloc(1024 * 1024);
  if (!stack) {
    close(s[0]);
    close(s[1]);
    return -1;
  }
  struct namespace_args args = {s[1], s[0]};
  pid_t p = clone(namespace_init, (char *)stack + 1024 * 1024,
                  CLONE_NEWPID | CLONE_NEWNS | SIGCHLD, &args);
  int clone_error = errno;
  close(s[1]);
  free(stack);
  if (p < 0) {
    close(s[0]);
    errno = clone_error;
    return -1;
  }
  struct pollfd f = {s[0], POLLIN, 0};
  char c;
  if (poll(&f, 1, 3000) != 1 || read(s[0], &c, 1) != 1 || c != 'N') {
    kill(p, SIGKILL);
    waitpid(p, NULL, 0);
    close(s[0]);
    errno = EIO; /* setup/handshake failure is not an unsupported PID kernel */
    return -1;
  }
  *channel = s[0];
  return p;
}
#include "internal_debug_relay.h"
static pid_t transport_start(int *channel) {
  relay_mode = 0;
  pid_t p = namespace_start(channel);
  if (p < 0 && (errno == EINVAL || errno == ENOSYS)) {
    relay_mode = 1;
    writefile("last.stage", "relay-supervisor");
    p = relay_start(channel);
  }
  return p;
}
/* Independent watchdog: a wedged controller never extends network loss >35s.
 * Parent death of init is also kernel-enforced, even if the watchdog dies. */
static pid_t watchdog(pid_t init, unsigned long long it, int *heartbeat) {
  int f[2];
  if (pipe2(f, O_CLOEXEC | O_NONBLOCK))
    return -1;
  pid_t p = fork();
  if (!p) {
    close(f[1]);
    if (lockfd >= 0)
      close(lockfd);
    long long start = now(), last = start, expires = LLONG_MAX/4;
    long long message;
    for (;;) {
      struct pollfd q = {f[0], POLLIN | POLLHUP, 0};
      poll(&q, 1, 250);
      ssize_t n = read(f[0], &message, sizeof message);
      if (n == sizeof message) {
        last = now();
        if (message < expires)
          expires = message;
      }
      if (n == 0 || now() - last >= 35 || now() >= expires) {
        if (same(init, it))
          kill(init, transport_signal(relay_mode));
        _exit(0);
      }
      if (!same(init, it))
        _exit(0);
    }
  }
  close(f[0]);
  if (p < 0) {
    close(f[1]);
    return -1;
  }
  *heartbeat = f[1];
  return p;
}
static pid_t ssh_pid(pid_t init) {
  char p[100], b[128];
  snprintf(p, sizeof p, "/proc/%ld/task/%ld/children", (long)init, (long)init);
  int fd = open(p, O_RDONLY | O_CLOEXEC);
  if (fd < 0) {
    DIR*d=opendir("/proc");if(!d)return -1;struct dirent*e;pid_t found=-1;
    while((e=readdir(d))){char*tail;long v=strtol(e->d_name,&tail,10);if(*tail||v<2)continue;char statpath[128],buf[1024];snprintf(statpath,sizeof statpath,"/proc/%ld/stat",v);int f=open(statpath,O_RDONLY|O_CLOEXEC);if(f<0)continue;ssize_t z=read(f,buf,sizeof buf-1);close(f);if(z<=0)continue;buf[z]=0;char*q=strrchr(buf,')'),state;long parent;if(q&&sscanf(q+2,"%c %ld",&state,&parent)==2&&parent==init){found=(pid_t)v;break;}}
    closedir(d);return found;
  }
  ssize_t n = read(fd, b, sizeof b - 1);
  close(fd);
  if (n <= 0)
    return -1;
  b[n] = 0;
  return (pid_t)strtol(b, NULL, 10);
}
static int listener(pid_t pid, int port) {
  if (pid <= 1)
    return 0;
  char path[128], exe[PATH_MAX];
  snprintf(path, sizeof path, "/proc/%ld/exe", (long)pid);
  ssize_t n = readlink(path, exe, sizeof exe - 1);
  if (n <= 0)
    return 0;
  exe[n] = 0;
  char expected[PATH_MAX + 32];
  snprintf(expected, sizeof expected, "%s", SSHD);
  if (relay_mode) snprintf(expected, sizeof expected, "%s/internal-lan-relay", rootdir);
  if (strcmp(exe, expected)){
    struct stat actual,wanted;
    if(stat(path,&actual)||stat(expected,&wanted)||actual.st_dev!=wanted.st_dev||actual.st_ino!=wanted.st_ino)return 0;
  }
  if (relay_mode && !relay_binary_same()) return 0;
  FILE *f = fopen("/proc/net/tcp", "r");
  if (!f)
    return 0;
  char line[512];
  unsigned long inode = 0;
  struct in_addr address;
  inet_pton(AF_INET, ip, &address);
  while (fgets(line, sizeof line, f)) {
    unsigned a, p, st;
    unsigned long ino;
    if (sscanf(line, " %*u: %8X:%4X %*s %2X %*s %*s %*s %*s %*s %lu", &a, &p,
               &st, &ino) == 4 &&
        a == address.s_addr && p == (unsigned)port && st == 10) {
      inode = ino;
      break;
    }
  }
  fclose(f);
  if (!inode)
    return 0;
  snprintf(path, sizeof path, "/proc/%ld/fd", (long)pid);
  DIR *d = opendir(path);
  if (!d)
    return 0;
  struct dirent *e;
  int found = 0;
  char target[80], want[80];
  snprintf(want, sizeof want, "socket:[%lu]", inode);
  while ((e = readdir(d))) {
    if (e->d_name[0] == '.')
      continue;
    ssize_t z = readlinkat(dirfd(d), e->d_name, target, sizeof target - 1);
    if (z > 0) {
      target[z] = 0;
      if (!strcmp(target, want)) {
        found = 1;
        break;
      }
    }
  }
  closedir(d);
  return found;
}
static int state_write(pid_t init, unsigned long long it, int port) {
  char b[256];
  snprintf(b, sizeof b, "%ld %llu %ld %llu %d %lld\n", (long)getpid(),
           ticks(getpid()), (long)init, it, port, deadline);
  return writefile("controller.state", b);
}
static int state_read(pid_t *p, unsigned long long *pt, pid_t *i,
                      unsigned long long *it, int *port, long long *end) {
  char b[256];
  long x, y;
  if (readfile(dirfd_, "controller.state", b, sizeof b, 1) ||
      sscanf(b, "%ld %llu %ld %llu %d %lld", &x, pt, &y, it, port, end) != 6 ||
      x < 2 || x > INT_MAX || y < 2 || y > INT_MAX)
    return -1;
  *p = (pid_t)x;
  *i = (pid_t)y;
  return 0;
}
static int our_process(pid_t p, unsigned long long t) {
  if (!same(p, t))
    return 0;
  char b[64];
  snprintf(b, sizeof b, "/proc/%ld/exe", (long)p);
  struct stat a, c;
  return !stat(b, &a) && !stat(self, &c) && a.st_dev == c.st_dev &&
         a.st_ino == c.st_ino;
}
static int open_lock(void) {
  lockfd = openat(dirfd_, "controller.lock",
                  O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
  struct stat s;
  if (lockfd < 0 || fstat(lockfd, &s) || !S_ISREG(s.st_mode) || s.st_uid ||
      s.st_nlink != 1 || (s.st_mode & 077))
    return -1;
  return flock(lockfd, LOCK_EX | LOCK_NB);
}
static int controller_busy(void){
 int f=openat(dirfd_,"controller.lock",O_RDWR|O_NOFOLLOW|O_CLOEXEC);if(f<0)return errno==ENOENT?0:1;
 struct stat st;if(fstat(f,&st)||!S_ISREG(st.st_mode)||st.st_uid||st.st_nlink!=1||(st.st_mode&077)){close(f);return 1;}
 int busy=flock(f,LOCK_EX|LOCK_NB)!=0;if(!busy)flock(f,LOCK_UN);close(f);return busy;
}
static int session_stop(void){
 pid_t p=0,i=0;unsigned long long pt=0,it=0;int port=0;long long end=0;
 int valid=!state_read(&p,&pt,&i,&it,&port,&end);
 int mode=transport_read();
 if(writefile("cancel.request","1"))return 0;
 if(mode<0)return 0;
 if(!valid&&faccessat(dirfd_,"controller.state",F_OK,AT_SYMLINK_NOFOLLOW)==0)return 0;
 if(valid){
  if(our_process(i,it))kill(i,transport_signal(mode));
  if(our_process(p,pt))kill(p,SIGTERM);
 }
 for(int n=0;n<70;n++){
  int cp=valid&&our_process(p,pt),ip=valid&&our_process(i,it);
  if(!cp&&!ip&&!controller_busy())return 1;
  /* A live controller may still be releasing its power lease. Never force
   * it past cleanup confirmation; caller receives stopping and can retry. */
  if(ip)kill(i,transport_signal(mode));
  nap(100);
 }
 return 0;
}
static __attribute__((unused)) void stopped(void) {
  if (!*bearer)
    return;
  char b[1024];
  identity_body(b, sizeof b,
                ",\"listener_closed\":true,\"children_reaped\":true", 0);
  Json *j = post("stopped", b);
  if (j){if(js(j,"state")&&!strcmp(js(j,"state"),"ended"))unlinkat(dirfd_,"teardown.pending",0);jfree(j);}
}
#ifndef INTERNAL_DEBUG_POWER_EXTERNAL_TEST
#include "internal_debug_power.h"
#else
static int debug_power_acquire(void);
static int debug_power_refresh(void);
static int debug_power_release(void);
#endif
static int reconcile_previous(void);
static void reset_controller_signals(void){signal(SIGTERM,onstop);signal(SIGINT,onstop);signal(SIGPIPE,SIG_IGN);signal(SIGHUP,SIG_IGN);signal(SIGCHLD,SIG_DFL);}
static int run_controller(int notify) {
  int channel = -1, heart = -1, port = 0, result = 1;
  pid_t init = -1, watch = -1;
  unsigned long long it = 0;
  char b[2048];
  ending = 0;
  reset_controller_signals();
  startup_limit=now()+75;
  deadline = now() + 1800;
  unlinkat(dirfd_,"end.reason",0);
  writefile("last.stage","namespace");
  init = transport_start(&channel);
  if (init < 0 || (!relay_mode && ssh_preflight()))
    goto done;
  if (writefile("session.transport", relay_mode ? "relay" : "ssh")) goto done;
  it = ticks(init);
  if (!it)
    goto done;
  if(state_write(init,it,0))goto done;
  watch = watchdog(init, it, &heart);
  if (watch < 0)
    goto done;
  startup_heartbeat=heart;startup_pulse();
  writefile("last.stage","identity");
  if (identify() || wlan(ip, cidr))
    goto done;
  if(reconcile_previous())goto done;
  writefile("last.stage","power-acquire");
  if(!debug_power_acquire()){writefile("end.reason","power-not-protected");goto done;}
  /* Explicit user-started request; no listener until cloud approval. */
  snprintf(b, sizeof b,
           "{\"mac\":\"%s\",\"board\":\"%s\",\"device_token\":\"%s\"}", mac,
           board, token);
  writefile("last.stage","request");
  Json *j = post("request", b);
  if (!j)
    goto done;
  int ok = string_field(j, "session", sid, sizeof sid);
  jfree(j);
  if (ok || !secret_ok(sid))
    goto done;
  writefile("last.stage","claim");
  identity_body(b, sizeof b, NULL, 1);
  j = post("claim", b);
  int r = response(j, 1);
  manual_session=j&&jb(j,"manual_session");
  int ca_ok=j&&!string_field(j,"login_ca_public",login_ca_public,sizeof login_ca_public)&&key_ok(login_ca_public);
  if(j)jfree(j);
  if(r||!manual_session||!ca_ok)goto done;
  deadline=LLONG_MAX/4;
  char principal[160];snprintf(principal,sizeof principal,"psdebug-%s\n",sid);
  if(writefile("login_ca.pub",login_ca_public)||writefile("login.principals",principal))goto done;
  if (relay_mode && relay_principal()) goto done;
  if (writefile("session.id", sid) || writefile("lan.ip", ip) ||
      writefile("origin", origin) || writefile("ca.path", ca))
    goto done;
  writefile("last.stage","reserve");
  int reserve = reserve_port(&port);
  if (reserve < 0)
    goto done;
  writefile("last.stage",relay_mode ? "relay-config" : "sshd-config");
  if ((!relay_mode && (config(port) || ssh_check())) ||
      (relay_mode && !relay_binary_same())) {
    close(reserve);
    goto done;
  }
  if (write(heart, &deadline, sizeof deadline) != sizeof deadline) {
    close(reserve);
    goto done;
  }
  close(reserve);
  if(ending||faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW)==0){goto done;}
  if (relay_mode) {
    char command[128];
    int z = snprintf(command, sizeof command, "R %s %d\n", ip, port);
    if (write(channel, command, (size_t)z) != z) goto done;
    struct pollfd q = {channel, POLLIN, 0}; char c;
    if (poll(&q, 1, 6000) != 1 || read(channel, &c, 1) != 1 || c != 'Y') goto done;
  } else if (write(channel, manual_session?"M":"S", 1) != 1) goto done;
  if (!relay_mode) { close(channel); channel = -1; }
  writefile("last.stage","listener");
  int diag=openat(dirfd_,"listener.diag",O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW,0600);
  pid_t ssh = -1;
  for (int n = 0; n < 30 && !ending; n++) {
    ssh = ssh_pid(init);
    if(diag>=0)dprintf(diag,"init=%ld child=%ld port=%d live=%d\n",(long)init,(long)ssh,port,same(init,it));
    if (listener(ssh, port))
      break;
    nap(100);
  }
  if(diag>=0)close(diag);
  if (!listener(ssh, port))
    goto done;
  snprintf(b, sizeof b, ",\"lan_ip\":\"%s\",\"port\":%d,\"host_key\":\"%s\",\"transport\":\"%s\"",
           ip, port, hostpub, relay_mode ? "relay" : "ssh");
  char payload[2048];
  writefile("last.stage","ready");
  identity_body(payload, sizeof payload, b, 0);
  j = post("ready", payload);
  r = response(j, 0);
  if (j)
    jfree(j);
  if (r)
    goto done;
  if (state_write(init, it, port))
    goto done;
  write(notify, "Y", 1);
  close(notify);
  notify = -1;
  result = 0;
  long long pulse_at=now();
  startup_heartbeat=-1;startup_limit=0;
  writefile("last.stage","lan-active");
  while(!ending&&faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW)!=0&&same(init,it)&&listener(ssh,port)){
   char a[32],net[40];if(wlan(a,net)||strcmp(a,ip)||strcmp(net,cidr)){writefile("end.reason","network-changed");break;}
   if(now()>=pulse_at){if(!debug_power_refresh()){writefile("end.reason","power-not-protected");break;}if(write(heart,&deadline,sizeof deadline)!=sizeof deadline){writefile("end.reason","watchdog-pipe-failed");break;}pulse_at=now()+2;}
   nap(100);
  }

done:
  startup_heartbeat=-1;startup_limit=0;
  if(faccessat(dirfd_,"end.reason",F_OK,AT_SYMLINK_NOFOLLOW)){
   const char*why=ending||faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW)==0?"manual-stop":now()>=deadline?"expired":result?"start-failed":"listener-exited";
   writefile("end.reason",why);
  }
  if (channel >= 0)
    close(channel);
  if (init > 1) {
    if (same(init, it) || !it)
      kill(init, transport_signal(relay_mode));
    int st;
    while (waitpid(init, &st, 0) < 0 && errno == EINTR) {
    } /* init wait confirms kernel namespace teardown */
    if(*sid)writefile("teardown.pending",sid);
    /* No public network required during/after an established LAN session. */
  }
  /* Listener and namespace are already gone. Keep the lock and a cleanup
   * state until our lease release is confirmed; never report false stopped. */
  while(!debug_power_release()){
   writefile("end.reason","power-release-pending");
   if(heart>=0){close(heart);heart=-1;}
   nap(500);
  }
  if (heart >= 0)
    close(heart);
  if (watch > 1)
    wait_bounded(watch, 2);
  unlinkat(dirfd_, "controller.state", 0);
  unlinkat(dirfd_, "session.transport", 0);
  if (relay_binary_fd >= 0) { close(relay_binary_fd); relay_binary_fd = -1; }
  unlinkat(dirfd_, "session.id", 0);
  unlinkat(dirfd_, "session.bearer", 0);
  unlinkat(dirfd_, "sshd.pid", 0);
  unlinkat(dirfd_, "sshd_config", 0);
  if (notify >= 0) {
    write(notify, "N", 1);
    close(notify);
  }
  return result;
}
static int reconcile_previous(void){
 char previous[130];if(readfile(dirfd_,"teardown.pending",previous,sizeof previous,1))return 0;
 trim(previous);if(!secret_ok(previous))return -1;
 char body[1024];snprintf(body,sizeof body,"{\"session\":\"%s\",\"mac\":\"%s\",\"board\":\"%s\",\"device_token\":\"%s\",\"listener_closed\":true,\"children_reaped\":true}",previous,mac,board,token);
 Json*j=post("reconcile",body);int ok=j&&js(j,"state")&&!strcmp(js(j,"state"),"ended")&&jb(j,"teardown_confirmed");if(j)jfree(j);
 if(ok){unlinkat(dirfd_,"teardown.pending",0);return 0;}return -1;
}
static __attribute__((unused)) int authorize(const char *user, const char *type, const char *body) {
  if (strcmp(user, "root") || strcmp(type, "ssh-ed25519"))
    return 1;
  char key[160];
  if (snprintf(key, sizeof key, "%s %s", type, body) != 80 || !key_ok(key) ||
      identify())
    return 1;
  if (readfile(dirfd_, "session.id", sid, sizeof sid, 1) || !secret_ok(sid) ||
      readfile(dirfd_, "origin", origin, sizeof origin, 1) ||
      readfile(dirfd_, "ca.path", ca, sizeof ca, 1))
    return 1;
  pid_t p, i;
  unsigned long long pt, it;
  int port;
  long long end;
  /* /proc is namespace-local here: use the private live session marker and
   * local deadline; cloud is authoritative. */
  char state[256];
  if (readfile(dirfd_, "controller.state", state, sizeof state, 1))
    return 1;
  long pp, ii;
  if (sscanf(state, "%ld %llu %ld %llu %d %lld", &pp, &pt, &ii, &it, &port,
             &end) != 6 ||
      now() >= end)
    return 1;
  (void)p;
  (void)i;
  if (strncmp(origin, "https://", 8) || !clean(origin) || !clean(ca))
    return 1;
  char b[1024], extra[256];
  snprintf(extra, sizeof extra, ",\"public_key\":\"%s\"", key);
  identity_body(b, sizeof b, extra, 1);
  Json *j = post("login", b);
  const char *approved = j ? js(j, "public_key") : NULL;
  int allowed = j && jb(j, "allowed") && approved && !strcmp(approved, key);
  if (j)
    jfree(j);
  if (!allowed)
    return 1;
  puts(key);
  return 0;
}
int main(int argc, char **argv) {
  if (getuid() || geteuid() || argc < 3) {
    fputs(DENIED "\n", stderr);
    return 1;
  }
  umask(077);
  signal(SIGPIPE, SIG_IGN);
  ssize_t n = readlink("/proc/self/exe", self, sizeof self - 1);
  if (n <= 0)
    return 1;
  self[n] = 0;
  if (!clean(self))
    return 1;
  dirfd_ = safe_dir(argv[2], 1);
  if (dirfd_ < 0) {
    fputs(DENIED "\n", stderr);
    return 1;
  }
  strcpy(rootdir, argv[2]);
  if (!strcmp(argv[1], "--probe-ns") && argc == 3) {
    int channel = -1;
    pid_t p = namespace_start(&channel);
    if (p < 0) {
      puts("{\"pid_namespace\":false}");
      return 1;
    }
    close(channel);
    kill(p, SIGKILL);
    int st;
    while (waitpid(p, &st, 0) < 0 && errno == EINTR) {
    }
    puts("{\"pid_namespace\":true,\"teardown_confirmed\":true}");
    return 0;
  }
  if(!strcmp(argv[1],"cancel")){
   struct stat initst,myst;char hoststate[256];long cp=0,initpid=0;unsigned long long ct=0,it=0;int po=0;long long ex=0;
   if(getpid()!=1&&!stat("/proc/1/exe",&initst)&&!stat(self,&myst)&&initst.st_dev==myst.st_dev&&initst.st_ino==myst.st_ino&&!readfile(dirfd_,"controller.state",hoststate,sizeof hoststate,1)&&sscanf(hoststate,"%ld %llu %ld %llu %d %lld",&cp,&ct,&initpid,&it,&po,&ex)==6&&initpid!=1){writefile("cancel.request","1");puts("{\"state\":\"stopping\"}");fflush(stdout);kill(1,SIGTERM);return 0;}
  }
  if (!strcmp(argv[1], "status") || !strcmp(argv[1], "cancel")) {
    pid_t p = 0, i = 0;
    unsigned long long pt = 0, it = 0;
    int port = 0;
    long long end = 0;
    int valid=!state_read(&p,&pt,&i,&it,&port,&end);
    int cp=valid&&our_process(p,pt),init_alive=valid&&our_process(i,it);
    int active=cp&&init_alive&&port>0;
    if (!strcmp(argv[1],"cancel")) {
      if(!session_stop()){puts("{\"state\":\"stopping\"}");return 1;}
      puts("{\"state\":\"stopped\"}");return 0;
    }
    if(!active&&(cp||init_alive||controller_busy()||(!valid&&faccessat(dirfd_,"controller.state",F_OK,AT_SYMLINK_NOFOLLOW)==0))){
      const char*pending="stopping";char stage[64]="";
      if(cp&&init_alive&&port==0&&faccessat(dirfd_,"cancel.request",F_OK,AT_SYMLINK_NOFOLLOW)!=0&&readfile(dirfd_,"end.reason",stage,sizeof stage,1))pending="starting";
      printf("{\"state\":\"%s\"}\n",pending);return 0;}
    if (active && (readfile(dirfd_, "lan.ip", ip, sizeof ip, 1) ||
                   readfile(dirfd_, "session.id", sid, sizeof sid, 1) ||
                   !secret_ok(sid) || inet_addr(ip) == INADDR_NONE))
      active = 0;
    char ended[64]="";readfile(dirfd_,"end.reason",ended,sizeof ended,1);trim(ended);
    const char*why="";const char*causes[]={"manual-stop","server-stop","expired","network-changed","heartbeat-timeout","cloud-unreachable","listener-exited","start-failed","power-not-protected","power-release-pending"};
    for(unsigned n=0;n<sizeof causes/sizeof *causes;n++)if(!strcmp(ended,causes[n]))why=causes[n];
    printf("{\"state\":\"%s\",\"ip\":\"%s\",\"session\":\"%s\",\"port\":%d,"
           "\"remaining\":%lld,\"reason\":\"%s\",\"manual_session\":true,\"transport\":\"%s\"}\n",
           active ? "active" : "stopped", active ? ip : "", active ? sid : "",
           active ? port : 0, 0LL,active?"":why,transport_read()==1?"relay":"ssh");
    return 0;
  }
  if (readfile(dirfd_, "device.token", token, sizeof token, 1))
    goto denied;
  trim(token);
  if (!secret_ok(token) || json_init())
    goto denied;
  if (!strcmp(argv[1], "authorize") && argc == 6) {
    int r = 1; /* Local certificates only; legacy callback disabled. */
    if (r)
      fputs(DENIED "\n", stderr);
    return r;
  }
  if (strcmp(argv[1], "start") || argc != 5 ||
      strlen(argv[3]) >= sizeof origin || strlen(argv[4]) >= sizeof ca ||
      strncmp(argv[3], "https://", 8) || !clean(argv[3]) || !clean(argv[4]))
    goto denied;
  strcpy(origin, argv[3]);
  size_t ol = strlen(origin);
  if (origin[ol - 1] == '/')
    origin[ol - 1] = 0;
  strcpy(ca, argv[4]);
  char parent[PATH_MAX], *slash;
  strcpy(parent, ca);
  slash = strrchr(parent, '/');
  if (!slash || slash == parent)
    goto denied;
  *slash = 0;
  int cfd = safe_dir(parent, 0);
  char cabuf[262144];
  if (cfd < 0)
    goto denied;
  int bad = readfile(cfd, slash + 1, cabuf, sizeof cabuf, 0);
  close(cfd);
  if (bad)
    goto denied;
  char host[8192];
  if (readfile(dirfd_, "host_key", host, sizeof host, 1) ||
      readfile(dirfd_, "host_key.pub", hostpub, sizeof hostpub, 0))
    goto denied;
  trim(hostpub);
  char *comment = strchr(hostpub + 12, ' ');
  if (comment)
    *comment = 0;
  if (!key_ok(hostpub))
    goto denied;
  /* SSH privilege separation is checked only after namespace selection. */
  if (open_lock())
    goto denied;
  if(unlinkat(dirfd_,"cancel.request",0)&&errno!=ENOENT)goto denied;
  int f[2];
  if (pipe2(f, O_CLOEXEC))
    goto denied;
  pid_t p = fork();
  if (p < 0)
    goto denied;
  if (!p) {
    close(f[0]);
    if (setsid() < 0)
      _exit(1);
    quiet();
    _exit(run_controller(f[1]));
  }
  close(f[1]);
  close(lockfd);
  lockfd = -1;
  struct pollfd q = {f[0], POLLIN, 0};
  char c = 0;
  int event=poll(&q,1,1200);
  int ready=event==1&&read(f[0],&c,1)==1&&c=='Y';
  close(f[0]);
  if(!ready){
    /* Keep the independent controller alive; it owns the 75s startup budget.
     * UI polls its locked starting state. No timeout here may bypass release. */
    if(event==0&&controller_busy()){puts("{\"state\":\"starting\"}");return 0;}
    if(controller_busy()){puts("{\"state\":\"stopping\"}");return 1;}
    goto denied;
  }
  puts("{\"state\":\"active\"}");
  return 0;
denied:
  fputs(DENIED "\n", stderr);
  return 1;
}
