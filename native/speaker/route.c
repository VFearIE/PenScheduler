#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdint.h>
#include <signal.h>
#include <time.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <sound/asound.h>

#define ROUTE_OFF 0U
#define SOCKET "/run/pen-speaker-control/route.sock"
#define SAVED "/run/pen-speaker-control/previous"

static const struct sockaddr_un address = { .sun_family = AF_UNIX, .sun_path = SOCKET };

enum board { BOARD_OTHER, BOARD_ORANGE, BOARD_X7, BOARD_P5, BOARD_X7_LONG };
enum backend { BACKEND_RK817 = 1, BACKEND_AW883XX };

/* Do not persist a numid or card number: both may change across boots.  Bind
 * state to the board, card ID, backend and complete stable control identity. */
struct route_identity {
    uint32_t board, backend, iface, device, subdevice, index;
    unsigned char card[sizeof(((struct snd_ctl_card_info *)0)->id)];
    unsigned char name[sizeof(((struct snd_ctl_elem_id *)0)->name)];
};
static struct route_identity route_identity;
static unsigned int route_items;
static volatile sig_atomic_t stopping;
static void stop_holder(int signal) { (void)signal; stopping = 1; }
#define HEALTH_MS 30000
static int64_t milliseconds(void)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) < 0) return -1;
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}


struct saved_state {
    unsigned char magic[8];
    struct route_identity identity;
    uint32_t previous;
};
static const unsigned char saved_magic[8] = { 'P', 'S', 'S', 'P', 'K', 2, 0, 0 };

static enum board detect_board(void)
{
    char value[256];
    int fd = open("/proc/device-tree/compatible", O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return BOARD_OTHER;
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    /* The first compatible is the exact board identity, not an SoC substring. */
    if (length <= 0 || !memchr(value, 0, (size_t)length))
        return BOARD_OTHER;
    if (!strcmp(value, "rockchip,rk3562-orange-v10")) return BOARD_ORANGE;
    if (!strcmp(value, "rockchip,rk3562-y02-v10")) return BOARD_X7;
    if (!strcmp(value, "rockchip,rk3562-y02-1-v10")) return BOARD_X7_LONG;
    if (!strcmp(value, "rockchip,rk3566-almond-v2")) return BOARD_P5;
    return BOARD_OTHER;
}

/* Keep upstream's Orange fast path and RK817 matching rules.  These are used
 * only outside X7/P5; their shared Playback Path also controls HP/BT. */
static int matching_rk817(int fd, struct snd_ctl_elem_id *route,
                          const struct snd_ctl_card_info *card, int original)
{
    const char *id = (const char *)card->id;
    size_t length = strnlen(id, sizeof(card->id));
    const char suffix[] = "sairk81";
    if (length == sizeof(card->id) || length < sizeof(suffix) - 1 ||
        strcmp(id + length - (sizeof(suffix) - 1), suffix))
        return 0;

    struct snd_ctl_elem_info info = {0};
    info.id.iface = SNDRV_CTL_ELEM_IFACE_MIXER;
    memcpy(info.id.name, "Playback Path", sizeof("Playback Path"));
    if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) < 0 ||
        info.type != SNDRV_CTL_ELEM_TYPE_ENUMERATED || info.count != 1 ||
        info.value.enumerated.items != 11 ||
        strncmp(info.value.enumerated.name, "OFF", sizeof(info.value.enumerated.name)))
        return 0;

    *route = info.id;
    if (original && !strcmp(id, "ff800000sairk81"))
        return 2;
    for (unsigned int item = 1; item < 11; item++) {
        info.value.enumerated.item = item;
        if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) < 0)
            return 0;
        if (!strncmp(info.value.enumerated.name, "SPK", sizeof(info.value.enumerated.name)))
            return 1;
    }
    return 0;
}

static int matching_amp(int fd, struct snd_ctl_elem_id *route,
                        const struct snd_ctl_card_info *card)
{
    if (strncmp((const char *)card->id, "rockchipaw883xx", sizeof(card->id)))
        return 0;
    struct snd_ctl_elem_info info = {0};
    info.id.iface = SNDRV_CTL_ELEM_IFACE_MIXER;
    memcpy(info.id.name, "aw_dev_0_switch", sizeof("aw_dev_0_switch"));
    for (unsigned int item = 0; item < 2; item++) {
        info.value.enumerated.item = item;
        if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) < 0 ||
            info.type != SNDRV_CTL_ELEM_TYPE_ENUMERATED || info.count != 1 ||
            info.value.enumerated.items != 2 ||
            (info.access & (SNDRV_CTL_ELEM_ACCESS_READ | SNDRV_CTL_ELEM_ACCESS_WRITE)) !=
                (SNDRV_CTL_ELEM_ACCESS_READ | SNDRV_CTL_ELEM_ACCESS_WRITE) ||
            info.id.iface != SNDRV_CTL_ELEM_IFACE_MIXER || info.id.device ||
            info.id.subdevice || info.id.index ||
            strncmp((const char *)info.id.name, "aw_dev_0_switch", sizeof(info.id.name)) ||
            strncmp(info.value.enumerated.name, item ? "Enable" : "Disable",
                    sizeof(info.value.enumerated.name)))
            return 0;
    }
    *route = info.id;
    return 1;
}

static int open_route(struct snd_ctl_elem_id *route)
{
    int selected = -1;
    enum board board = detect_board();
    int amp = board == BOARD_X7 || board == BOARD_P5 || board == BOARD_X7_LONG;
    memset(&route_identity, 0, sizeof(route_identity));
    route_items = 0;
    for (unsigned int index = 0; index < 32; index++) {
        char path[32];
        snprintf(path, sizeof(path), "/dev/snd/controlC%u", index);
        int fd = open(path, O_RDWR | O_CLOEXEC);
        if (fd < 0)
            continue;
        struct snd_ctl_card_info card = {0};
        struct snd_ctl_elem_id candidate;
        int match = 0;
        if (ioctl(fd, SNDRV_CTL_IOCTL_CARD_INFO, &card) >= 0)
            match = amp ? matching_amp(fd, &candidate, &card) :
                matching_rk817(fd, &candidate, &card, board == BOARD_ORANGE && index == 0);
        if (!match) {
            close(fd);
            continue;
        }
        /* Never fall back to Playback Path on X7/P5; two amp cards are ambiguous. */
        if (selected >= 0) {
            close(fd);
            close(selected);
            return -1;
        }
        route_identity.board = board;
        route_identity.backend = amp ? BACKEND_AW883XX : BACKEND_RK817;
        route_identity.iface = candidate.iface;
        route_identity.device = candidate.device;
        route_identity.subdevice = candidate.subdevice;
        route_identity.index = candidate.index;
        memcpy(route_identity.card, card.id, sizeof(route_identity.card));
        memcpy(route_identity.name, candidate.name, sizeof(route_identity.name));
        route_items = amp ? 2 : 11;
        *route = candidate;
        if (match == 2)
            return fd;
        selected = fd;
    }
    return selected;
}

static int read_route(int fd, const struct snd_ctl_elem_id *route, unsigned int *value)
{
    struct snd_ctl_elem_value element = { .id = *route };
    if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_READ, &element) < 0)
        return -1;
    *value = element.value.enumerated.item[0];
    return *value < route_items ? 0 : -1;
}

static int write_route(int fd, const struct snd_ctl_elem_id *route, unsigned int value)
{
    struct snd_ctl_elem_value element = { .id = *route };
    element.value.enumerated.item[0] = value;
    if (value >= route_items || ioctl(fd, SNDRV_CTL_IOCTL_ELEM_WRITE, &element) < 0 ||
        read_route(fd, route, &element.value.enumerated.item[0]) < 0)
        return -1;
    return element.value.enumerated.item[0] == value ? 0 : -1;
}

static int saved_route(unsigned int *previous)
{
    int fd = open(SAVED, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return errno == ENOENT ? 0 : -1;
    unsigned char value[sizeof(struct saved_state) + 1];
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    if (length == sizeof(struct saved_state)) {
        struct saved_state state;
        memcpy(&state, value, sizeof(state));
        if (memcmp(state.magic, saved_magic, sizeof(saved_magic)) ||
            memcmp(&state.identity, &route_identity, sizeof(route_identity)) ||
            state.previous >= route_items)
            return -1;
        *previous = state.previous;
        return 1;
    }
    /* Old snapshots refer to Playback Path only.  Never apply them to an amp. */
    if (route_identity.backend != BACKEND_RK817)
        return -1;
    int legacy = length == 1 &&
        !strcmp((const char *)route_identity.card, "ff800000sairk81");
    if ((!legacy && (length != 1 + sizeof(route_identity.card) ||
                    memcmp(value + 1, route_identity.card, sizeof(route_identity.card)))) ||
        value[0] >= route_items)
        return -1;
    *previous = value[0];
    return 1;
}

static int save_route(unsigned int previous)
{
    if (previous >= route_items)
        return -1;
    int fd = open(SAVED ".next", O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0)
        return -1;
    struct saved_state state = {0};
    memcpy(state.magic, saved_magic, sizeof(saved_magic));
    state.identity = route_identity;
    state.previous = previous;
    ssize_t n = write(fd, &state, sizeof(state));
    close(fd);
    return n == sizeof(state) ? rename(SAVED ".next", SAVED) : -1;
}

static int receive(int fd, char *value)
{
    struct pollfd input = { .fd = fd, .events = POLLIN };
    return poll(&input, 1, 800) == 1 && read(fd, value, 1) == 1;
}

/* 0 absent, 1 verified held, 2 interrupted, -1 communication failure. */
static int request(char action)
{
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0)
        return -1;
    if (connect(fd, (const struct sockaddr *)&address, sizeof(address)) < 0) {
        int error = errno;
        close(fd);
        return (error == ENOENT || error == ECONNREFUSED) ? 0 : -1;
    }
    char answer = 0;
    int ok = send(fd, &action, 1, MSG_NOSIGNAL) == 1 && receive(fd, &answer);
    close(fd);
    return ok && answer == '1' ? 1 : ok && answer == '2' ? 2 : -1;
}

/* Verify the complete profile again before trusting a surviving fd/numid. */
static int same_control(int fd, const struct snd_ctl_elem_id *route)
{
    struct snd_ctl_card_info card = {0};
    struct snd_ctl_elem_id candidate = {0};
    if (fd < 0 || ioctl(fd, SNDRV_CTL_IOCTL_CARD_INFO, &card) < 0 ||
        memcmp(card.id, route_identity.card, sizeof(card.id))) return 0;
    int match = route_identity.backend == BACKEND_AW883XX ?
        matching_amp(fd, &candidate, &card) :
        matching_rk817(fd, &candidate, &card, route_identity.board == BOARD_ORANGE);
    return match && candidate.numid == route->numid &&
        candidate.iface == route->iface && candidate.device == route->device &&
        candidate.subdevice == route->subdevice && candidate.index == route->index &&
        !memcmp(candidate.name, route->name, sizeof(candidate.name));
}

/* Status never repairs or writes. A readback alone does not prove ownership:
 * firmware may recreate the control with the same name and a new lock owner. */
static int held_off(int fd, const struct snd_ctl_elem_id *route)
{
    struct snd_ctl_elem_info info = { .id = *route };
    unsigned int current;
    return same_control(fd, route) && ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) == 0 &&
        (info.access & SNDRV_CTL_ELEM_ACCESS_OWNER) &&
        read_route(fd, route, &current) == 0 && current == ROUTE_OFF;
}

static int own_lock(int fd, const struct snd_ctl_elem_id *route)
{
    struct snd_ctl_elem_info info = { .id = *route };
    if (!same_control(fd, route) || ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) < 0)
        return -1;
    return (info.access & SNDRV_CTL_ELEM_ACCESS_OWNER) ? 0 :
        ioctl(fd, SNDRV_CTL_IOCTL_ELEM_LOCK, route);
}

static int maintain(int fd, struct snd_ctl_elem_id *route)
{
    unsigned int current;
    if (own_lock(fd, route) < 0 || read_route(fd, route, &current) < 0)
        return -1;
    return current == ROUTE_OFF ? 0 : write_route(fd, route, ROUTE_OFF);
}

static int reopen_control(struct snd_ctl_elem_id *route,
                          const struct route_identity *identity)
{
    int fd = open_route(route);
    if (fd < 0 || memcmp(identity, &route_identity, sizeof(*identity))) {
        if (fd >= 0) close(fd);
        route_identity = *identity;
        return -1;
    }
    if (maintain(fd, route) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

static int hold(int control, const struct snd_ctl_elem_id *selected)
{
    struct snd_ctl_elem_id route = *selected;
    if (ioctl(control, SNDRV_CTL_IOCTL_ELEM_LOCK, &route) < 0) {
        close(control);
        return 1;
    }
    unsigned int previous, current;
    int saved = saved_route(&previous);
    if (saved < 0 || read_route(control, &route, &current) < 0) {
        close(control);
        return 1;
    }
    /* A drifted/recreated driver must not replace the original baseline. */
    if (!saved) previous = current;
    struct route_identity identity = route_identity;
    int server = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (server < 0) { close(control); return 1; }
    unlink(SOCKET);
    if (bind(server, (const struct sockaddr *)&address, sizeof(address)) < 0 ||
        save_route(previous) < 0 || write_route(control, &route, ROUTE_OFF) < 0 ||
        listen(server, 4) < 0) {
        /* An unexpected failure must never enable the speaker. */
        close(control); close(server); unlink(SOCKET);
        return 1;
    }
    struct sigaction action = {0};
    action.sa_handler = stop_holder;
    sigemptyset(&action.sa_mask);
    sigaction(SIGTERM, &action, NULL);
    sigaction(SIGINT, &action, NULL);
    stopping = 0;
    int result = 1;
    int64_t due = milliseconds() + HEALTH_MS;
    while (!stopping) {
        int64_t now = milliseconds();
        if (now < 0) break;
        int wait_ms = due > now ? (int)(due - now) : 0;
        struct pollfd inputs[1] = { { .fd = server, .events = POLLIN } };
        int ready = poll(inputs, 1, wait_ms);
        if (ready < 0) { if (errno == EINTR) continue; break; }
        if (stopping || inputs[0].revents & (POLLERR | POLLHUP | POLLNVAL)) break;
        now = milliseconds();
        if (now < 0) break;
        if (!ready || now >= due) {
            if (control < 0) {
                control = reopen_control(&route, &identity);
            } else if (maintain(control, &route) < 0) {
                close(control); control = -1;
                /* Reopen at the next 30s timeout, avoiding a failing-driver spin. */
            }
            due = now + HEALTH_MS;
        }
        if (!(inputs[0].revents & POLLIN)) continue;
        int client = accept(server, NULL, NULL);
        if (client < 0) { if (errno == EINTR) continue; break; }
        char command, answer = '0';
        if (receive(client, &command)) {
            if (command == 's') {
                answer = held_off(control, &route) ? '1' : '2';
            } else if (command == 'r' && own_lock(control, &route) == 0 &&
                       write_route(control, &route, previous) == 0 && unlink(SAVED) == 0) {
                answer = '1'; result = 0; stopping = 1;
            }
        }
        send(client, &answer, 1, MSG_NOSIGNAL);
        close(client);
    }
    if (control >= 0) close(control);
    close(server); unlink(SOCKET);
    /* Keep SAVED on cancellation, driver failure and unexpected exit. Only
     * an explicit restore may restore hardware or delete the baseline. */
    return result;
}

int main(int argc, char **argv)
{
    if (argc != 2 || geteuid() != 0)
        return 2;
    struct snd_ctl_elem_id route;
    int fd = open_route(&route);
    if (fd < 0)
        return 2;

    if (!strcmp(argv[1], "hold"))
        return hold(fd, &route);

    if (!strcmp(argv[1], "status")) {
        int blocked = request('s');
        unsigned int previous;
        int saved = saved_route(&previous);
        if (blocked < 0 || saved < 0)
            return 1;
        puts(blocked == 1 ? "blocked" : (blocked == 2 || saved) ? "interrupted" : "ready");
        return 0;
    }
    if (!strcmp(argv[1], "restore")) {
        int result = request('r');
        if (result)
            return result != 1;
        unsigned int previous;
        int saved = saved_route(&previous);
        if (saved < 0)
            return 1;
        if (saved && (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_LOCK, &route) < 0 ||
                      write_route(fd, &route, previous) < 0 || unlink(SAVED) < 0))
            return 1;
        /* A killed holder may leave its filesystem socket behind. Only remove
         * it after request proved there is no listener and restore succeeded. */
        return unlink(SOCKET) < 0 && errno != ENOENT;
    }
    return 2;
}
