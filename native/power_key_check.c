#define _GNU_SOURCE
/* Standalone power-key observation. Test backend is compile-time only.
 * Never grabs a device, writes an input node, or injects input events. */
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/input.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/random.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#ifndef PK_TEST
#define PK_TTL_MS 120000ULL
#define PK_INPUT_DIR "/dev/input"
#else
#ifndef PK_TTL_MS
#define PK_TTL_MS 120000ULL
#endif
#ifndef PK_INPUT_DIR
#error "Test build needs a private PK_INPUT_DIR"
#endif
#endif
#define MAX_INPUTS 128
#define HEARTBEAT_MS 1200ULL
#define BITS(n) (((n) + 7) / 8)

typedef struct {
    char token[33], nonce[33], boot[37], state[16], reason[40];
    unsigned long long owner_start, watcher_start, born, tick;
    int owner, watcher;
} Session;
typedef struct {
    int fd, down, dropped;
    unsigned char partial[sizeof(struct input_event)];
    size_t used;
} Source;
static const char *failure = "io-error";

static unsigned long long now_ms(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_BOOTTIME, &t)) return 0;
    return (unsigned long long)t.tv_sec * 1000 + (unsigned)t.tv_nsec / 1000000;
}
static int hex32(const char *s) {
    if (strlen(s) != 32) return 0;
    for (int i = 0; i < 32; i++) if (!isxdigit((unsigned char)s[i])) return 0;
    return 1;
}
static int positive(const char *s, unsigned long long *out) {
    if (!*s) return 0;
    for (const char *p = s; *p; p++) if (!isdigit((unsigned char)*p)) return 0;
    errno = 0; char *end;
    *out = strtoull(s, &end, 10);
    return !errno && !*end && *out;
}
static int answer(int ok, const char *state, const char *reason, const char *token) {
    printf("{\"ok\":%s,\"state\":\"%s\",\"reason\":\"%s\",\"token\":\"%s\"}\n",
           ok ? "true" : "false", state, reason, token);
    return ok ? 0 : 1;
}
static int boot_id(char out[37]) {
    int fd = open("/proc/sys/kernel/random/boot_id", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    char b[40]; ssize_t n = read(fd, b, sizeof(b)); close(fd);
    if (n != 37 || b[36] != '\n') return -1;
    for (int i = 0; i < 36; i++) {
        int dash = i == 8 || i == 13 || i == 18 || i == 23;
        if (dash ? b[i] != '-' : !isxdigit((unsigned char)b[i])) return -1;
    }
    memcpy(out, b, 36); out[36] = 0; return 0;
}
static int proc_start(int pid, unsigned long long *start) {
    char path[64], b[4096];
    snprintf(path, sizeof(path), "/proc/%d/stat", pid);
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    ssize_t n = read(fd, b, sizeof(b) - 1); close(fd);
    if (n <= 0) return 0;
    b[n] = 0; char *p = strrchr(b, ')');
    if (!p || p[1] != ' ') return 0;
    p += 2;
    if (*p == 'Z' || *p == 'X' || *p == 'x') return 0;
    /* p starts at field 3; starttime is field 22. */
    for (int field = 3; field < 22; field++) {
        p = strchr(p, ' '); if (!p) return 0; p++;
    }
    char *end = strchr(p, ' '); if (end) *end = 0;
    return positive(p, start);
}
static int alive(int pid, unsigned long long start) {
    unsigned long long actual = 0;
    return pid > 0 && start && proc_start(pid, &actual) && actual == start;
}
static int random_hex(char out[33]) {
    unsigned char b[16]; size_t off = 0;
    while (off < sizeof(b)) {
        ssize_t n = getrandom(b + off, sizeof(b) - off, 0);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        off += (size_t)n;
    }
    for (int i = 0; i < 16; i++) snprintf(out + i * 2, 3, "%02x", b[i]);
    return 0;
}
static int secure_file(int fd) {
    struct stat st;
    return !fstat(fd, &st) && S_ISREG(st.st_mode) && st.st_uid == geteuid() &&
           (st.st_mode & 07777) == 0600 && st.st_nlink == 1;
}
static int root_allowed(const char *path) {
#ifdef PK_TEST
    return path[0] == '/';
#else
    static const char *roots[] = {
        "/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data/power-key-check",
        "/userdata/miniapp/data/mini_app/pkg/8001910000000099/data/power-key-check",
        "/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/power-key-check",
        "/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/power-key-check"
    };
    for (size_t i = 0; i < sizeof(roots) / sizeof(*roots); i++)
        if (!strcmp(path, roots[i])) return 1;
    return 0;
#endif
}
static int open_root(const char *path, int create) {
    failure = "unsafe-root";
    size_t n = strlen(path);
    if (!root_allowed(path) || n < 2 || n >= PATH_MAX || path[n - 1] == '/') return -1;
    int fd = open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (fd < 0) return -1;
    const char *p = path + 1;
    while (*p) {
        const char *slash = strchr(p, '/'); size_t len = slash ? (size_t)(slash - p) : strlen(p);
        char part[NAME_MAX + 1];
        if (!len || len > NAME_MAX) { close(fd); return -1; }
        memcpy(part, p, len); part[len] = 0;
        if (!strcmp(part, ".") || !strcmp(part, "..")) { close(fd); return -1; }
        if (!slash && create && mkdirat(fd, part, 0700) && errno != EEXIST) { close(fd); return -1; }
        int next = openat(fd, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        close(fd); if (next < 0) return -1; fd = next;
        if (!slash) break;
        p = slash + 1;
    }
    struct stat st;
    if (fstat(fd, &st) || st.st_uid != geteuid() || (st.st_mode & 07777) != 0700) {
        close(fd); return -1;
    }
    return fd;
}
static int lock_root(int root, unsigned timeout_ms) {
    failure = "unsafe-lock";
    int fd = openat(root, "lock", O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0600);
    if (fd < 0) return -1;
    if (!secure_file(fd)) { close(fd); return -1; }
    unsigned long long end = now_ms() + timeout_ms;
    do {
        if (!flock(fd, LOCK_EX | LOCK_NB)) return fd;
        if (errno != EWOULDBLOCK && errno != EINTR) break;
        struct timespec t = {0, 10000000}; nanosleep(&t, NULL);
    } while (now_ms() < end);
    close(fd); failure = "busy"; return -1;
}
static int state_read(int root, Session *s) {
    failure = "unsafe-state";
    int fd = openat(root, "state", O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) return errno == ENOENT ? 0 : -1;
    if (!secure_file(fd)) { close(fd); return -1; }
    char b[512], extra; ssize_t n = read(fd, b, sizeof(b) - 1); close(fd);
    if (n <= 0 || n >= (ssize_t)sizeof(b) - 1) return -1;
    b[n] = 0;
    int fields = sscanf(b, "PK1 %32s %32s %36s %d %llu %d %llu %llu %llu %15s %39s %c",
        s->token, s->nonce, s->boot, &s->owner, &s->owner_start, &s->watcher,
        &s->watcher_start, &s->born, &s->tick, s->state, s->reason, &extra);
    if (fields != 11 || !hex32(s->token) || !hex32(s->nonce) || strlen(s->boot) != 36 ||
        s->owner <= 0 || !s->owner_start || s->watcher <= 0 || !s->watcher_start ||
        !s->born || s->tick < s->born) return -1;
    static const char *states[] = {"listening", "passed", "canceled", "expired", "stale", "failed"};
    int valid = 0;
    for (size_t i = 0; i < sizeof(states) / sizeof(*states); i++) if (!strcmp(s->state, states[i])) valid = 1;
    if (!valid) return -1;
    for (const char *p = s->reason; *p; p++) if (!islower((unsigned char)*p) && *p != '-') return -1;
    return 1;
}
static int target_safe(int root) {
    struct stat st;
    if (fstatat(root, "state", &st, AT_SYMLINK_NOFOLLOW)) return errno == ENOENT;
    return S_ISREG(st.st_mode) && st.st_uid == geteuid() && (st.st_mode & 07777) == 0600 && st.st_nlink == 1;
}
static int state_write(int root, const Session *s) {
    failure = "state-write-failed";
    char suffix[33], name[64], b[512];
    if (!target_safe(root) || random_hex(suffix)) return -1;
    snprintf(name, sizeof(name), ".state-%s", suffix);
    int fd = openat(root, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return -1;
    int n = snprintf(b, sizeof(b), "PK1 %s %s %s %d %llu %d %llu %llu %llu %s %s\n",
        s->token, s->nonce, s->boot, s->owner, s->owner_start, s->watcher,
        s->watcher_start, s->born, s->tick, s->state, s->reason);
    size_t off = 0; int ok = secure_file(fd);
    while (ok && off < (size_t)n) {
        ssize_t k = write(fd, b + off, (size_t)n - off);
        if (k < 0 && errno == EINTR) continue;
        if (k <= 0) { ok = 0; break; } off += (size_t)k;
    }
    if (ok && fsync(fd)) ok = 0;
    close(fd);
    if (ok && (!target_safe(root) || renameat(root, name, root, "state"))) ok = 0;
    if (ok && fsync(root)) ok = 0;
    if (!ok) unlinkat(root, name, 0);
    return ok ? 0 : -1;
}
static void set_state(Session *s, const char *state, const char *reason) {
    snprintf(s->state, sizeof(s->state), "%s", state);
    snprintf(s->reason, sizeof(s->reason), "%s", reason);
}
/* Revalidate even a passed receipt: expiry/owner death never remains passed. */
static void refresh(Session *s) {
    char boot[37]; unsigned long long t = now_ms();
    if (boot_id(boot) || strcmp(s->boot, boot)) set_state(s, "stale", "boot-changed");
    else if (t < s->born || t - s->born >= PK_TTL_MS) set_state(s, "expired", "timeout");
    else if (!alive(s->owner, s->owner_start)) set_state(s, "stale", "owner-dead");
    else if (!strcmp(s->state, "listening") && !alive(s->watcher, s->watcher_start))
        set_state(s, "stale", "watcher-stale");
}
static int bit(const unsigned char *bits, unsigned n) { return !!(bits[n / 8] & (1U << (n % 8))); }
static int supports_power(int fd, int dir, const char *name) {
    unsigned char ev[BITS(EV_MAX + 1)] = {0}, key[BITS(KEY_MAX + 1)] = {0};
#ifdef PK_TEST
    (void)fd;
    char cap[NAME_MAX + 8], b[16] = {0};
    snprintf(cap, sizeof(cap), "%s.caps", name);
    int c = openat(dir, cap, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    if (c < 0) return 0;
    ssize_t n = read(c, b, sizeof(b) - 1); close(c);
    if (n <= 0) return 0;
    if (!strcmp(b, "power\n") || !strcmp(b, "key\n")) ev[EV_KEY / 8] |= 1U << (EV_KEY % 8);
    if (!strcmp(b, "power\n") || !strcmp(b, "no-ev-key\n")) key[KEY_POWER / 8] |= 1U << (KEY_POWER % 8);
#else
    (void)dir; (void)name;
    if (ioctl(fd, EVIOCGBIT(0, sizeof(ev)), ev) < 0 ||
        ioctl(fd, EVIOCGBIT(EV_KEY, sizeof(key)), key) < 0) return 0;
#endif
    return bit(ev, EV_KEY) && bit(key, KEY_POWER);
}
static int event_name(const char *s) {
    if (strncmp(s, "event", 5) || !s[5]) return 0;
    for (s += 5; *s; s++) if (!isdigit((unsigned char)*s)) return 0;
    return 1;
}
static void sources_close(Source *a, int count) {
    for (int i = 0; i < count; i++) if (a[i].fd >= 0) { close(a[i].fd); a[i].fd = -1; }
}
static int sources_open(Source *a) {
    failure = "no-power-input";
    int dfd = open(PK_INPUT_DIR, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (dfd < 0) return -1;
    DIR *d = fdopendir(dfd); if (!d) { close(dfd); return -1; }
    int count = 0; struct dirent *e;
    while ((e = readdir(d))) {
        if (!event_name(e->d_name)) continue;
        int fd = openat(dfd, e->d_name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
        if (fd < 0) continue;
        struct stat st; int valid = !fstat(fd, &st);
#ifdef PK_TEST
        valid = valid && S_ISFIFO(st.st_mode);
#else
        valid = valid && S_ISCHR(st.st_mode);
#endif
        if (!valid || !supports_power(fd, dfd, e->d_name)) { close(fd); continue; }
        if (count == MAX_INPUTS) { close(fd); sources_close(a, count); closedir(d); failure = "too-many-inputs"; return -1; }
        a[count++] = (Source){.fd = fd};
    }
    closedir(d);
    if (!count) return -1;
    /* Drain ALL selected sources immediately before forking. A held key whose
     * down was queued before start cannot pass on its subsequent release. */
    unsigned long long end = now_ms() + 1000;
    for (int i = 0; i < count; i++) {
        unsigned char b[4096];
        for (;;) {
            if (now_ms() >= end) { failure = "input-drain-busy"; sources_close(a, count); return -1; }
            ssize_t n = read(a[i].fd, b, sizeof(b));
            if (n > 0) continue;
            if (n < 0 && errno == EINTR) continue;
            if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) break;
            failure = "input-drain-failed"; sources_close(a, count); return -1;
        }
    }
    return count;
}
static int event_apply(Source *s, const struct input_event *e) {
    if (e->type == EV_SYN && e->code == SYN_DROPPED) { s->down = 0; s->dropped = 1; return 0; }
    if (s->dropped) {
        if (e->type == EV_SYN && e->code == SYN_REPORT) s->dropped = 0;
        return 0;
    }
    if (e->type != EV_KEY || e->code != KEY_POWER) return 0;
    if (e->value == 1) s->down = 1;
    else if (e->value == 0) { int passed = s->down; s->down = 0; return passed; }
    return 0;
}
static int keep_fd(int fd, int root, int sock, Source *a, int count) {
    if (fd <= 2 || fd == root || fd == sock) return 1;
    for (int i = 0; i < count; i++) if (fd == a[i].fd) return 1;
    return 0;
}
static int detach(int root, int sock, Source *a, int count) {
    if (setsid() < 0) return -1;
    int nullfd = open("/dev/null", O_RDWR | O_CLOEXEC);
    if (nullfd < 0) return -1;
    for (int i = 0; i < 3; i++) if (dup2(nullfd, i) < 0) { close(nullfd); return -1; }
    if (nullfd > 2) close(nullfd);
    DIR *d = opendir("/proc/self/fd"); if (!d) return -1;
    struct dirent *e;
    while ((e = readdir(d))) {
        unsigned long long n;
        if (positive(e->d_name, &n) && n <= INT_MAX && (int)n != dirfd(d) &&
            !keep_fd((int)n, root, sock, a, count)) close((int)n);
    }
    closedir(d);
    if (chdir("/")) return -1;
    umask(077);
    /* A caller's blocked/ignored signals must not alter the observer. */
    sigset_t empty; sigemptyset(&empty); sigprocmask(SIG_SETMASK, &empty, NULL);
    signal(SIGCHLD, SIG_DFL); signal(SIGPIPE, SIG_IGN);
    return 0;
}
static int handshake_read(int fd, char expected) {
    struct pollfd p = {.fd = fd, .events = POLLIN};
    int r; do { r = poll(&p, 1, 3000); } while (r < 0 && errno == EINTR);
    char c; return r > 0 && recv(fd, &c, 1, 0) == 1 && c == expected;
}
/* All watcher writes compare the on-disk nonce under the same API lock. */
static int watcher_update(int root, Session *mine, const char *terminal) {
    int lock = lock_root(root, 150); if (lock < 0) return 0;
    Session current; int r = state_read(root, &current);
    if (r != 1 || strcmp(current.nonce, mine->nonce) || strcmp(current.token, mine->token) ||
        strcmp(current.state, "listening")) { close(lock); return 0; }
    refresh(&current);
    if (!strcmp(current.state, "listening") && terminal) set_state(&current,
        !strcmp(terminal, "power-key-cycle") ? "passed" : "failed", terminal);
    int changed = strcmp(current.state, "listening") != 0;
    int ok = !changed || !state_write(root, &current);
    *mine = current;
    close(lock);
    return ok && !strcmp(current.state, "listening");
}
static void watcher_loop(int root, Session s, Source *a, int count) {
    for (;;) {
        if (!watcher_update(root, &s, NULL)) break;
        struct pollfd p[MAX_INPUTS];
        for (int i = 0; i < count; i++) p[i] = (struct pollfd){.fd = a[i].fd, .events = POLLIN};
        unsigned long long t = now_ms(), remaining = t >= s.born && t - s.born < PK_TTL_MS ? PK_TTL_MS - (t - s.born) : 0;
        int timeout = remaining > 200 ? 200 : (int)remaining;
        int r = poll(p, (nfds_t)count, timeout);
        if (r < 0) { if (errno == EINTR) continue; watcher_update(root, &s, "input-read-failed"); break; }
        int live = 0, done = 0;
        for (int i = 0; i < count && !done; i++) {
            if (a[i].fd < 0) continue;
            if (p[i].revents & POLLIN) {
                /* Bounded batch prevents an event flood starving TTL/owner checks. */
                unsigned char b[sizeof(struct input_event) * 64];
                ssize_t n = read(a[i].fd, b, sizeof(b));
                if (n > 0) {
                    for (ssize_t k = 0; k < n; k++) {
                        a[i].partial[a[i].used++] = b[k];
                        if (a[i].used == sizeof(struct input_event)) {
                            struct input_event e; memcpy(&e, a[i].partial, sizeof(e)); a[i].used = 0;
                            if (event_apply(&a[i], &e)) {
                                watcher_update(root, &s, "power-key-cycle"); done = 1; break;
                            }
                        }
                    }
                } else if (n == 0 || (errno != EINTR && errno != EAGAIN && errno != EWOULDBLOCK)) {
                    close(a[i].fd); a[i].fd = -1; a[i].down = 0;
                }
            }
            if (a[i].fd >= 0 && (p[i].revents & (POLLHUP | POLLERR | POLLNVAL))) {
                close(a[i].fd); a[i].fd = -1; a[i].down = 0;
            }
            if (a[i].fd >= 0) live++;
        }
        if (done) break;
        if (!live) { watcher_update(root, &s, "input-lost"); break; }
    }
    sources_close(a, count); close(root); _exit(0);
}

static int reply_session(Session *s) {
    const char *state = !strcmp(s->state,"listening")?"waiting":!strcmp(s->state,"expired")?"timeout":!strcmp(s->state,"canceled")?"cancelled":!strcmp(s->state,"passed")?"passed":"error";
    return answer(!strcmp(state,"waiting")||!strcmp(state,"passed")||!strcmp(state,"cancelled"),state,s->reason,s->token);
}
int main(int argc,char **argv) {
    if(argc<4 || !hex32(argv[3]))return answer(0,"error","invalid-request","");
    const char *action=argv[1],*token=argv[3];
    if(strcmp(action,"start")&&strcmp(action,"status")&&strcmp(action,"cancel"))return answer(0,"error","invalid-action",token);
    if(argc!=(!strcmp(action,"start")?6:4))return answer(0,"error","invalid-request",token);
    int root=open_root(argv[2],!strcmp(action,"start"));if(root<0)return answer(0,"error",failure,token);
    int lock=lock_root(root,1500);if(lock<0){close(root);return answer(0,"error",failure,token);}
    Session s={0};int present=state_read(root,&s);
    if(present<0){close(lock);close(root);return answer(0,"error",failure,token);}
    if(strcmp(action,"start")){
        if(!present||strcmp(s.token,token)){close(lock);close(root);return answer(0,"error","token-mismatch",token);}
        refresh(&s);
        if(!strcmp(action,"cancel")){set_state(&s,"canceled","user-cancelled");if(state_write(root,&s)){close(lock);close(root);return answer(0,"error",failure,token);}}
        close(lock);close(root);return reply_session(&s);
    }
    unsigned long long owner,start;
    if(!positive(argv[4],&owner)||owner>INT_MAX||!positive(argv[5],&start)||!alive((int)owner,start)){
        close(lock);close(root);return answer(0,"error","owner-dead",token);
    }
    if(present&&!strcmp(s.token,token)){
        refresh(&s);close(lock);close(root);return reply_session(&s);
    }
    Source inputs[MAX_INPUTS];int count=sources_open(inputs);
    if(count<0){close(lock);close(root);return answer(0,"error",failure,token);}
    memset(&s,0,sizeof s);memcpy(s.token,token,33);s.owner=(int)owner;s.owner_start=start;s.born=s.tick=now_ms();
    if(boot_id(s.boot)||random_hex(s.nonce)){sources_close(inputs,count);close(lock);close(root);return answer(0,"error","identity-unavailable",token);}
    int sock[2];if(socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,sock)){
        sources_close(inputs,count);close(lock);close(root);return answer(0,"error","startup-failed",token);
    }
    pid_t child=fork();
    if(child<0){close(sock[0]);close(sock[1]);sources_close(inputs,count);close(lock);close(root);return answer(0,"error","startup-failed",token);}
    if(!child){
        close(sock[0]);close(lock);
        if(detach(root,sock[1],inputs,count))_exit(90);
        char c='R';if(send(sock[1],&c,1,MSG_NOSIGNAL)!=1||!handshake_read(sock[1],'G'))_exit(91);
        close(sock[1]);
        int l=lock_root(root,1500);Session loaded;
        if(l<0||state_read(root,&loaded)!=1||strcmp(loaded.nonce,s.nonce)){if(l>=0)close(l);_exit(92);}
        close(l);watcher_loop(root,loaded,inputs,count);
    }
    close(sock[1]);sources_close(inputs,count);
    int ready=handshake_read(sock[0],'R');s.watcher=child;
    ready=ready&&proc_start(child,&s.watcher_start);
    set_state(&s,"listening","awaiting-power-key");
    if(!ready||state_write(root,&s)){
        close(sock[0]);close(lock);close(root);return answer(0,"error","startup-failed",token);
    }
    char go='G';int sent=send(sock[0],&go,1,MSG_NOSIGNAL)==1;
    close(sock[0]);close(lock);close(root);
    return answer(sent,"ready",sent?"awaiting-power-key":"startup-failed",token);
}
