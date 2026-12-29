/* Isolated ALSA/IPC/filesystem simulation. Never opens a real sound device.
 * cc -std=gnu11 -Wall -Wextra -Werror tests/speaker-native.c -o /tmp/speaker-native
 * /tmp/speaker-native
 */
#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdarg.h>
#include <stdint.h>
#include <time.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <sound/asound.h>
#include <dirent.h>
#include <stdlib.h>

static char *mock_realpath(const char *, char *);
static DIR *mock_opendir(const char *);
static struct dirent *mock_readdir(DIR *);
static int mock_closedir(DIR *);
static int mock_open(const char *, int, ...);
static int mock_close(int);
static int mock_ioctl(int, unsigned long, ...);
static ssize_t mock_read(int, void *, size_t);
static ssize_t mock_write(int, const void *, size_t);
static int mock_rename(const char *, const char *);
static int mock_unlink(const char *);
static int mock_socket(int, int, int);
static int mock_connect(int, const struct sockaddr *, socklen_t);
static int mock_bind(int, const struct sockaddr *, socklen_t);
static int mock_listen(int, int);
static int mock_accept(int, struct sockaddr *, socklen_t *);
static int mock_poll(struct pollfd *, nfds_t, int);
static ssize_t mock_send(int, const void *, size_t, int);
static uid_t mock_geteuid(void);
static int mock_puts(const char *);
static int mock_clock_gettime(clockid_t, struct timespec *);
static int mock_sigaction(int, const struct sigaction *, struct sigaction *);
#define realpath mock_realpath
#define opendir mock_opendir
#define readdir mock_readdir
#define closedir mock_closedir
#define open mock_open
#define close mock_close
#define ioctl mock_ioctl
#define read mock_read
#define write mock_write
#define rename mock_rename
#define unlink mock_unlink
#define socket mock_socket
#define connect mock_connect
#define bind mock_bind
#define listen mock_listen
#define accept mock_accept
#define poll mock_poll
#define send mock_send
#define geteuid mock_geteuid
#define puts mock_puts
#define clock_gettime mock_clock_gettime
#define sigaction(...) mock_sigaction(__VA_ARGS__)
#define main speaker_main
#include "../native/speaker/route.c"
#undef main

struct mock_card {
    char id[16];
    char control[44];
    const char *items[11];
    unsigned int count, type, access, nitems, value, numid;
    unsigned int iface, device, subdevice, index;
    int owner, extra_amp, list_fault, open_error, info_error;
};
static struct mock_card cards[32];
static int handles[8192], next_handle;
static int handle_total, handle_live, handle_peak;
static const char *compatible;
static size_t compatible_length; /* Optional complete DT NUL-separated payload. */
static unsigned char saved_bytes[1024], next_bytes[1024];
static size_t saved_length, next_length;
static int saved_exists, writes, locks, reads, info_calls, unlinks;
static int fail_lock, fail_write, bad_readback, fail_bind;
static int script_step, server_live, request_live, peer_fd, wire_step;
static int answers[2], rival_denied;
static unsigned int expected_previous;
static char output[32];
static int health_script, health_step, driver_dead, status_reply;
static int64_t fake_ms;
struct topology_file { char path[512]; unsigned char bytes[300]; size_t length; };
struct topology_link { char path[512], target[512]; };
static struct topology_file topology_files[32];
static struct topology_link topology_links[16];
static unsigned int topology_file_count, topology_link_count, topology_dir_step;
static size_t topology_offsets[8192];
static const char *topology_entries[8];
static int topology_dir_available, topology_dir_repeat, topology_dir_error;
static const char *topology_denied, *topology_read_failed;
static int topology_open_errno, topology_read_errno;
static size_t topology_read_chunk;
static char *mock_realpath(const char *path, char *resolved)
{
    for (unsigned int i=0;i<topology_link_count;i++) if (!strcmp(path,topology_links[i].path)) {
        strcpy(resolved,topology_links[i].target); return resolved;
    }
    errno=ENOENT; return NULL;
}
static DIR *mock_opendir(const char *path)
{
    assert(!strcmp(path,"/sys/bus/i2c/devices")); topology_dir_step=0;
    if (!topology_dir_available) { errno=ENOENT; return NULL; }
    return (DIR *)(uintptr_t)1;
}
static struct dirent *mock_readdir(DIR *directory)
{
    assert(directory==(DIR *)(uintptr_t)1);
    static struct dirent entry;
    const char *name=topology_dir_repeat?"i2c-3":topology_entries[topology_dir_step];
    if (!name) { errno=topology_dir_error?EIO:0; return NULL; }
    topology_dir_step++; memset(&entry,0,sizeof(entry)); strcpy(entry.d_name,name); return &entry;
}
static int mock_closedir(DIR *directory)
{ assert(directory==(DIR *)(uintptr_t)1); return 0; }


static void reset(const char *board)
{
    memset(cards, 0, sizeof(cards));
    memset(handles, 0, sizeof(handles));
    memset(saved_bytes, 0, sizeof(saved_bytes));
    topology_file_count=topology_link_count=0; topology_dir_available=0;
    topology_dir_repeat=topology_dir_error=0; topology_denied=NULL; topology_read_chunk=0;
    topology_read_failed=NULL; topology_open_errno=EACCES; topology_read_errno=EIO;
    memset(topology_entries,0,sizeof(topology_entries));
    memset(topology_offsets,0,sizeof(topology_offsets));
    compatible = board;
    compatible_length = 0;
    next_handle = 10;
    handle_total=handle_live=handle_peak=0;
    saved_length = next_length = 0;
    saved_exists = writes = locks = reads = info_calls = unlinks = 0;
    fail_lock = fail_write = bad_readback = fail_bind = 0;
    script_step = server_live = request_live = wire_step = 0;
    answers[0] = answers[1] = rival_denied = 0;
    output[0] = 0;
    health_script = health_step = driver_dead = 0;
    status_reply = '1'; fake_ms = 0; stopping = 0;
}

static void amp(unsigned int card)
{
    struct mock_card *c = &cards[card];
    strcpy(c->id, "rockchipaw883xx");
    strcpy(c->control, "aw_dev_0_switch");
    c->items[0] = "Disable"; c->items[1] = "Enable";
    c->count = 1; c->nitems = 2; c->type = SNDRV_CTL_ELEM_TYPE_ENUMERATED;
    c->access = SNDRV_CTL_ELEM_ACCESS_READ | SNDRV_CTL_ELEM_ACCESS_WRITE;
    c->iface = SNDRV_CTL_ELEM_IFACE_MIXER;
    c->value = 1; c->numid = card ? 4 : 52;
}

static void rk(unsigned int card, const char *id)
{
    static const char *const names[] = { "OFF", "RCV", "SPK", "HP", "HP_NO_MIC",
        "BT", "SPK_HP", "RING_SPK", "RING_HP", "RING_HP_NO_MIC", "RING_SPK_HP" };
    struct mock_card *c = &cards[card];
    strcpy(c->id, id); strcpy(c->control, "Playback Path");
    for (unsigned int i = 0; i < 11; i++) c->items[i] = names[i];
    c->count = 1; c->nitems = 11; c->type = SNDRV_CTL_ELEM_TYPE_ENUMERATED;
    c->access = SNDRV_CTL_ELEM_ACCESS_READ | SNDRV_CTL_ELEM_ACCESS_WRITE;
    c->value = 3; c->numid = 1;
}

static int alloc_handle(int kind)
{
    assert(next_handle < 8192);
    handle_total++; handle_live++;
    if(handle_live>handle_peak)handle_peak=handle_live;
    handles[next_handle] = kind;
    return next_handle++;
}

static int mock_open(const char *path, int flags, ...)
{
    if (topology_denied && !strcmp(topology_denied,path)) { errno=topology_open_errno; return -1; }
    for (unsigned int i=0;i<topology_file_count;i++) if (!strcmp(path,topology_files[i].path)) {
        assert(!(flags & (O_WRONLY|O_RDWR)));
        return alloc_handle(-100-(int)i);
    }
    if (!strcmp(path, "/proc/device-tree/compatible")) return alloc_handle(-1);
    if (!strcmp(path, SAVED)) {
        assert((flags & O_NOFOLLOW) && !(flags & O_WRONLY));
        if (saved_exists) return alloc_handle(-2);
    } else if (!strcmp(path, SAVED ".next")) {
        assert(flags & O_NOFOLLOW); return alloc_handle(-3);
    } else {
        unsigned int card; int n = 0;
        if (sscanf(path, "/dev/snd/controlC%u%n", &card, &n) == 1 &&
            !path[n] && card < 32) {
            if (cards[card].open_error) { errno=cards[card].open_error; return -1; }
            if (cards[card].id[0]) return alloc_handle((int)card + 1);
        }
    }
    errno = ENOENT;
    return -1;
}

static int mock_close(int fd)
{
    assert(fd >= 10 && fd < next_handle);
    int card = handles[fd] - 1;
    if (card >= 0 && cards[card].owner == fd) cards[card].owner = 0;
    handles[fd] = 0;
    handle_live--;
    return 0;
}

static int mock_ioctl(int fd, unsigned long op, ...)
{
    va_list ap; va_start(ap, op); void *arg = va_arg(ap, void *); va_end(ap);
    assert(fd >= 10 && fd < next_handle);
    int card = handles[fd] - 1;
    assert(card >= 0 && card < 32);
    struct mock_card *c = &cards[card];
    if (driver_dead) { errno = ENODEV; return -1; }
    if (op == SNDRV_CTL_IOCTL_CARD_INFO) {
        if (c->info_error) { errno=c->info_error; return -1; }
        struct snd_ctl_card_info *info = arg;
        memcpy(info->id, c->id, sizeof(info->id)); info->card = card;
        return 0;
    }
    if (op == SNDRV_CTL_IOCTL_ELEM_LIST) {
        struct snd_ctl_elem_list *list=arg;
        if(c->list_fault==1) { errno=EIO; return -1; }
        list->count=c->extra_amp?2:1;
        if(c->list_fault==2) { list->count=257; list->used=256; return 0; }
        if(c->list_fault==3) { list->used=0; return 0; }
        list->used=list->count;
        assert(list->space>=list->used);
        memset(list->pids,0,sizeof(*list->pids)*list->used);
        for(unsigned int i=0;i<list->used;i++) {
            list->pids[i].iface=SNDRV_CTL_ELEM_IFACE_MIXER;
            strcpy((char *)list->pids[i].name,i?"aw_dev_1_switch":"aw_dev_0_switch");
        }
        return 0;
    }
    if (op == SNDRV_CTL_IOCTL_ELEM_INFO) {
        struct snd_ctl_elem_info *info = arg;
        info_calls++;
        if (strcmp((char *)info->id.name, c->control)) { errno = ENOENT; return -1; }
        assert(info->id.iface == SNDRV_CTL_ELEM_IFACE_MIXER);
        unsigned int item = info->value.enumerated.item;
        if (item >= c->nitems) return -1;
        info->id.numid = c->numid;
        if (!strcmp(c->control, "aw_dev_0_switch")) {
            info->id.iface = c->iface; info->id.device = c->device;
            info->id.subdevice = c->subdevice; info->id.index = c->index;
        }
        info->type = c->type; info->count = c->count; info->access = c->access | (c->owner == fd ? SNDRV_CTL_ELEM_ACCESS_OWNER : 0);
        info->value.enumerated.items = c->nitems;
        memset(info->value.enumerated.name, 0, sizeof(info->value.enumerated.name));
        strcpy(info->value.enumerated.name, c->items[item]);
        return 0;
    }
    if (op == SNDRV_CTL_IOCTL_ELEM_LOCK) {
        struct snd_ctl_elem_id *id = arg;
        assert(!strcmp((char *)id->name, c->control));
        locks++;
        if (fail_lock || (c->owner && c->owner != fd)) { errno = EBUSY; return -1; }
        c->owner = fd;
        return 0;
    }
    struct snd_ctl_elem_value *value = arg;
    assert(!strcmp((char *)value->id.name, c->control));
    if (op == SNDRV_CTL_IOCTL_ELEM_READ) {
        reads++; value->value.enumerated.item[0] = bad_readback ? 99 : c->value;
        return 0;
    }
    assert(op == SNDRV_CTL_IOCTL_ELEM_WRITE);
    if (c->owner && c->owner != fd) { errno = EPERM; return -1; }
    assert(c->owner == fd); /* Production writes must always hold the lock. */
    writes++;
    if (fail_write) return -1;
    c->value = value->value.enumerated.item[0];
    return 0;
}

static ssize_t mock_read(int fd, void *bytes, size_t size)
{
    if (handles[fd] <= -100) {
        struct topology_file *file=&topology_files[-100-handles[fd]];
        if(topology_read_failed && !strcmp(file->path,topology_read_failed)) {
            errno=topology_read_errno; return -1;
        }
        size_t n=file->length-topology_offsets[fd]; if(n>size)n=size;
        if(topology_read_chunk && n>topology_read_chunk)n=topology_read_chunk;
        memcpy(bytes,file->bytes+topology_offsets[fd],n); topology_offsets[fd]+=n; return (ssize_t)n;
    }
    if (handles[fd] == -1) {
        size_t n = compatible_length ? compatible_length : strlen(compatible) + 1;
        if (n > size) n = size;
        memcpy(bytes, compatible, n); return (ssize_t)n;
    }
    if (handles[fd] == -2) {
        size_t n = saved_length < size ? saved_length : size;
        memcpy(bytes, saved_bytes, n); return (ssize_t)n;
    }
    assert(size == 1);
    if (handles[fd] == -5) *(char *)bytes = script_step == 1 ? 's' : 'r';
    else { assert(handles[fd] == -4 && request_live); *(char *)bytes = (char)status_reply; }
    return 1;
}

static ssize_t mock_write(int fd, const void *bytes, size_t size)
{
    assert(handles[fd] == -3 && size <= sizeof(next_bytes));
    memcpy(next_bytes, bytes, size); next_length = size; return (ssize_t)size;
}

static int mock_rename(const char *from, const char *to)
{
    assert(!strcmp(from, SAVED ".next") && !strcmp(to, SAVED));
    memcpy(saved_bytes, next_bytes, next_length); saved_length = next_length;
    saved_exists = 1; return 0;
}

static int mock_unlink(const char *path)
{
    unlinks++;
    if (!strcmp(path, SAVED)) { saved_exists = 0; return 0; }
    assert(!strcmp(path, SOCKET)); return 0;
}

static int mock_socket(int domain, int type, int protocol)
{
    assert(domain == AF_UNIX && !protocol);
    return alloc_handle(type & SOCK_NONBLOCK ? -4 : -6);
}
static int mock_connect(int fd, const struct sockaddr *addr, socklen_t len)
{
    (void)fd; (void)len;
    assert(!strcmp(((const struct sockaddr_un *)addr)->sun_path, SOCKET));
    if (request_live) return 0;
    errno = ENOENT; return -1;
}
static int mock_bind(int fd, const struct sockaddr *addr, socklen_t len)
{
    (void)fd; (void)addr; (void)len; return fail_bind ? -1 : 0;
}
static int mock_listen(int fd, int backlog)
{
    (void)fd; assert(backlog == 4); server_live = 1; return 0;
}

static int mock_accept(int fd, struct sockaddr *addr, socklen_t *len)
{
    (void)fd; (void)addr; (void)len;
    assert(server_live && script_step < 2);
    script_step++;
    /* Simulate a competing ALSA file description during the hold. */
    for (unsigned int card = 0; card < 32; card++) if (cards[card].owner) {
        assert(cards[card].value == 0);
        int rival = alloc_handle((int)card + 1);
        struct snd_ctl_elem_value v = {0};
        strcpy((char *)v.id.name, cards[card].control);
        v.value.enumerated.item[0] = expected_previous;
        assert(mock_ioctl(rival, SNDRV_CTL_IOCTL_ELEM_WRITE, &v) < 0 && errno == EPERM);
        rival_denied++;
        mock_close(rival);
    }
    peer_fd = alloc_handle(-5);
    return peer_fd;
}
static int mock_poll(struct pollfd *fds, nfds_t n, int timeout)
{
    assert(n == 1 && fds[0].events == POLLIN);
    if (timeout == 800) return 1;
    assert(timeout >= 0 && timeout <= HEALTH_MS);
    if (health_script && !health_step++) {
        for (int i=0;i<32;i++) if (cards[i].owner) {
            if (health_script == 1) cards[i].value = 1; /* Firmware bypasses lock. */
            if (health_script == 2) cards[i].owner = 0; /* Lock lost on rebuild. */
            if (health_script == 3) driver_dead = 1;
            if (health_script == 4) stopping = 1;
            if (health_script == 5) { strcpy(cards[i].control,"Unexpected Speaker"); stopping=1; }
            if (health_script == 6) { cards[i].owner=0; fail_lock=1; stopping=1; }
        }
        fake_ms += HEALTH_MS; return 0;
    }
    if (health_script == 3 && health_step == 2) {
        driver_dead = 0;
        fake_ms += HEALTH_MS; return 0;
    }
    fds[0].revents = POLLIN; return 1;
}
static int mock_clock_gettime(clockid_t clock, struct timespec *ts)
{
    assert(clock == CLOCK_MONOTONIC);
    ts->tv_sec = fake_ms / 1000; ts->tv_nsec = (fake_ms % 1000) * 1000000;
    return 0;
}
static int mock_sigaction(int signo, const struct sigaction *action, struct sigaction *old)
{ (void)signo; (void)action; (void)old; return 0; }

static ssize_t mock_send(int fd, const void *bytes, size_t size, int flags)
{
    assert(size == 1 && flags == MSG_NOSIGNAL);
    if (handles[fd] == -5) answers[script_step - 1] = *(const char *)bytes;
    else { assert(handles[fd] == -4); wire_step++; }
    return 1;
}
static uid_t mock_geteuid(void) { return 0; }
static int mock_puts(const char *text) { strcpy(output, text); return 0; }

static int run(const char *action)
{
    char *args[] = { (char *)"speaker-route", (char *)action };
    return speaker_main(2, args);
}
static int select_route(struct snd_ctl_elem_id *route)
{
    return open_route(route);
}

#ifdef SPEAKER_COMPAT117
static int existing_native_tests(void)
#else
int main(void)
#endif
{
    const char *const boards[] = { "rockchip,rk3562-y02-v10", "rockchip,rk3566-almond-v2",
        "rockchip,rk3562-y02-1-v10" };
    struct snd_ctl_elem_id route;
    unsigned int previous;
    for (unsigned int b = 0; b < sizeof(boards) / sizeof(boards[0]); b++) {
        for (unsigned int position = 0; position < 3; position++) {
            unsigned int index = position == 2 ? 31 : position;
            reset(boards[b]);
            amp(index); rk(index ? 0 : 1, "rockchiprk817co");
            int fd = select_route(&route);
            assert(fd >= 0 && handles[fd] == (int)index + 1);
            assert(route_identity.backend == BACKEND_AW883XX && route_items == 2);
            assert(!strcmp((char *)route.name, "aw_dev_0_switch"));
            assert(!writes && !locks);
            mock_close(fd);
        }
        reset(boards[b]); rk(0, "ff800000sairk81");
        assert(run("hold") == 2 && !writes && !locks); /* No shared-path fallback. */
        reset(boards[b]); amp(0); amp(1);
        assert(run("hold") == 2 && !writes && !locks); /* Ambiguous. */
        reset(boards[b]); amp(1); strcpy(cards[1].id, "otheraw883xx");
        assert(run("hold") == 2 && !writes);
        reset(boards[b]); amp(1); strcpy(cards[1].control, "Speaker & Headphone");
        assert(run("hold") == 2 && !writes);
        for (unsigned int invalid = 0; invalid < 12; invalid++) {
            reset(boards[b]); amp(1);
            switch (invalid) {
            case 0: cards[1].items[0] = "OFF"; break;
            case 1: cards[1].items[0] = "Enable"; cards[1].items[1] = "Disable"; break;
            case 2: cards[1].items[1] = "Enabled"; break;
            case 3: cards[1].nitems = 3; break;
            case 4: cards[1].type = SNDRV_CTL_ELEM_TYPE_BOOLEAN; break;
            case 5: cards[1].count = 2; break;
            case 6: cards[1].access = SNDRV_CTL_ELEM_ACCESS_READ; break;
            case 7: cards[1].access = SNDRV_CTL_ELEM_ACCESS_WRITE; break;
            case 8: cards[1].iface = SNDRV_CTL_ELEM_IFACE_PCM; break;
            case 9: cards[1].device = 1; break;
            case 10: cards[1].subdevice = 1; break;
            case 11: cards[1].index = 1; break;
            }
            assert(run("hold") == 2 && !writes && !locks);
        }
        for (unsigned int initial = 0; initial < 2; initial++) {
            reset(boards[b]); amp(1); rk(0, "rockchiprk817co");
            cards[1].value = expected_previous = initial;
            assert(run("hold") == 0);
            assert(locks == 1 && writes == (initial ? 2 : 1) && rival_denied == 2);
            assert(cards[1].value == initial && !cards[1].owner);
            assert(cards[0].value == 3 && !cards[0].owner);
            assert(answers[0] == '1' && answers[1] == '1' && !saved_exists);
        }
        reset(boards[b]); amp(1); fail_lock = 1;
        assert(run("hold") == 1 && locks == 1 && !writes && !saved_exists);
        reset(boards[b]); amp(1); bad_readback = 1;
        assert(run("hold") == 1 && !writes);
        reset(boards[b]); amp(1); fail_write = 1;
        assert(run("hold") == 1 && !server_live && saved_exists);
        reset(boards[b]); amp(1); fail_bind = 1;
        assert(run("hold") == 1 && !server_live && cards[1].value == 1);

        /* Status is read-only whether ready, interrupted or held. */
        reset(boards[b]); amp(1);
        assert(run("status") == 0 && !strcmp(output, "ready"));
        assert(!writes && !locks && !unlinks);
        assert(save_route(1) == 0);
        unlinks = 0;
        assert(run("status") == 0 && !strcmp(output, "interrupted"));
        assert(!writes && !locks && !unlinks);
        request_live = 1;
        assert(run("status") == 0 && !strcmp(output, "blocked"));
        assert(!writes && !locks && !unlinks);
        request_live = 0;
        cards[1].value = 0;
        assert(run("restore") == 0 && cards[1].value == 1 && !saved_exists);
        assert(locks == 1 && writes == 1);

        /* Reacquiring after an interrupted hold retains the original baseline. */
        reset(boards[b]); amp(1); assert(select_route(&route) >= 0);
        assert(save_route(1) == 0); cards[1].value = 0; expected_previous = 1;
        assert(run("hold") == 0 && cards[1].value == 1 && !saved_exists);

        /* A driver drift must not overwrite the saved original baseline. */
        reset(boards[b]); amp(1); assert(select_route(&route) >= 0);
        assert(save_route(0) == 0); cards[1].value = 1; expected_previous = 0;
        assert(run("hold") == 0 && cards[1].value == 0 && !saved_exists);

        /* Card renumbering/numid changes preserve identity; different boards,
         * backend, card ID, control name/index and invalid states are rejected. */
        reset(boards[b]); amp(0); assert(select_route(&route) >= 0);
        assert(save_route(1) == 0);
        memset(&cards[0], 0, sizeof(cards[0])); amp(9); cards[9].numid = 77;
        assert(select_route(&route) >= 0 && saved_route(&previous) == 1 && previous == 1);
        struct route_identity identity = route_identity;
        for (unsigned int mismatch = 0; mismatch < 7; mismatch++) {
            route_identity = identity;
            switch (mismatch) {
            case 0: route_identity.board = BOARD_ORANGE; break;
            case 1: route_identity.backend = BACKEND_RK817; break;
            case 2: route_identity.card[0] ^= 1; break;
            case 3: route_identity.name[0] ^= 1; break;
            case 4: route_identity.index++; break;
            case 5: route_identity.iface++; break;
            case 6: route_identity.device++; break;
            }
            assert(saved_route(&previous) == -1);
        }
        route_identity = identity;
        struct saved_state state;
        memcpy(&state, saved_bytes, sizeof(state)); state.previous = 2;
        memcpy(saved_bytes, &state, sizeof(state));
        assert(saved_route(&previous) == -1);
        assert(run("restore") == 1 && !writes && !locks);

        /* Neither old card-bound nor original single-byte snapshots can ever
         * be mistaken for an amp baseline, including previous Playback OFF. */
        reset(boards[b]); amp(1); saved_exists = 1;
        saved_length = 17; saved_bytes[0] = 0;
        memcpy(saved_bytes + 1, "rockchippdmrk81", 15);
        assert(run("restore") == 1 && !writes && !locks);
        saved_length = 1; saved_bytes[0] = 0;
        assert(run("hold") == 1 && !writes);
        for (size_t length = 0; length < sizeof(struct saved_state) + 1; length++) {
            saved_length = length;
            memset(saved_bytes, 0, sizeof(saved_bytes));
            assert(saved_route(&previous) == -1);
        }
    }
    for (unsigned int b = 0; b < sizeof(boards) / sizeof(boards[0]); b++) {
        for (int fault=1; fault<=6; fault++) {
            reset(boards[b]); amp(1); expected_previous=1; health_script=fault;
            int outcome=run("hold");
            if (fault >= 4) {
                assert(outcome == 1 && saved_exists && cards[1].value == 0 && writes == 1);
            } else {
                assert(outcome == 0 && !saved_exists && cards[1].value == 1);
                assert(writes == (fault == 1 ? 3 : 2));
                assert(locks == (fault == 2 || fault == 3 ? 2 : 1));
            }
        }
    }
    reset(boards[0]); amp(1); assert(select_route(&route) >= 0);
    assert(save_route(1) == 0); request_live = 1; status_reply = '2';
    assert(run("status") == 0 && !strcmp(output, "interrupted") && !writes && !locks);
    assert(run("restore") == 1 && !writes && !locks);
    reset(boards[0]); amp(1); int owned_fd=select_route(&route);
    assert(mock_ioctl(owned_fd,SNDRV_CTL_IOCTL_ELEM_LOCK,&route)==0);
    cards[1].value=0;
    assert(held_off(owned_fd,&route) && !writes);
    cards[1].owner=0;
    assert(!held_off(owned_fd,&route) && !writes);
    fail_lock=1; assert(maintain(owned_fd,&route)<0 && !writes);
    fail_lock=0; strcpy(cards[1].control,"Unexpected Speaker");
    assert(maintain(owned_fd,&route)<0 && !writes);
    reset("rockchip,rk3562-y02-v10-unknown"); amp(0);
    assert(run("hold") == 2 && !writes && !locks);
    reset("rockchip,rk3566"); amp(0);
    assert(run("hold") == 2);

    /* Separate boards must never reuse another board's saved amplifier baseline. */
    reset("rockchip,rk3562-y02-v10"); amp(0);
    assert(select_route(&route) >= 0 && save_route(1) == 0);
    compatible = "rockchip,rk3562-y02-1-v10";
    assert(select_route(&route) >= 0 && route_identity.board == BOARD_X7_LONG);
    assert(saved_route(&previous) == -1);
    assert(run("restore") == 1 && !writes);
    reset("rockchip,rk3562-y02-1-v10-unknown"); amp(0);
    assert(run("hold") == 2 && !writes && !locks);

    /* Persisted enum values for existing boards must remain stable. */
    assert(BOARD_OTHER == 0 && BOARD_ORANGE == 1 && BOARD_X7 == 2 &&
           BOARD_P5 == 3 && BOARD_X7_LONG == 4 && BOARD_SPACE_ONE == 5);
    static const char space_dt[] = "rockchip,rk3562-y03-v10\0rockchip,rk3562";
    reset(space_dt); compatible_length = sizeof(space_dt); amp(0);
    int space_fd = select_route(&route);
    assert(space_fd < 0 && !writes && !locks); /* Space requires topology. */
    static const char later_space_dt[] = "other,board\0rockchip,rk3562-y03-v10";
    reset(later_space_dt); compatible_length = sizeof(later_space_dt); amp(0);
    assert(run("hold") == 2 && !writes && !locks);
    reset("rockchip,rk3562-y03-v10"); compatible_length = strlen(compatible); amp(0);
    assert(run("hold") == 2 && !writes && !locks); /* Missing NUL. */
    const char *const unknown_space[] = { "rockchip,rk3562-y03-v10-unknown",
        "rockchip,rk3562-y03-v1", "rockchip,rk3562" };
    for (unsigned int b = 0; b < sizeof(unknown_space) / sizeof(unknown_space[0]); b++) {
        reset(unknown_space[b]); amp(0);
        assert(run("hold") == 2 && !writes && !locks);
    }
    /* Board identity is part of the saved baseline in both directions. */
    for (unsigned int b = 0; b < 3; b++) {
        reset(boards[b]); amp(0);
        assert(select_route(&route) >= 0 && save_route(1) == 0);
        compatible = "rockchip,rk3562-y03-v10";
        assert(select_route(&route) < 0 && !writes && !locks && saved_exists);
        compatible = boards[b];
        assert(select_route(&route) >= 0 && saved_route(&previous) == 1);
    }

    /* Original Orange's card-0 fast path is intentionally preserved even
     * without later SPK detection and in the presence of another RK817. */
    reset("rockchip,rk3562-orange-v10"); rk(0, "ff800000sairk81"); rk(1, "other-sairk81");
    cards[0].items[2] = "Original";
    int fd = select_route(&route);
    assert(fd >= 0 && handles[fd] == 1 && info_calls == 1 && route_items == 11);
    saved_exists = 1; saved_length = 1; saved_bytes[0] = 6;
    assert(saved_route(&previous) == 1 && previous == 6);
    expected_previous = 6; assert(run("hold") == 0 && cards[0].value == 6);

    reset("other,board"); rk(7, "other-sairk81");
    assert(select_route(&route) >= 0 && route_identity.backend == BACKEND_RK817);
    saved_exists = 1; saved_length = 17; saved_bytes[0] = 5;
    memcpy(saved_bytes + 1, cards[7].id, 16);
    assert(saved_route(&previous) == 1 && previous == 5);
    cards[7].items[0] = "Disable"; assert(run("hold") == 2);
    reset("other,board"); rk(0, "other-sairk81"); rk(1, "another-sairk81");
    assert(run("hold") == 2 && !writes);
    reset("other,board"); rk(0, "rockchiprk817co");
    assert(run("hold") == 2 && !writes);
    fprintf(stdout, "speaker-native: all isolated ALSA/identity/state/lock/IPC tests passed\n");
    return 0;
}
