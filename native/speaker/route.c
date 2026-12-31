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
#include "topology.h"
#include "recorder.h"

#define ROUTE_OFF 0U
#define SOCKET "/run/pen-speaker-control/route.sock"
#define SAVED "/run/pen-speaker-control/previous"

static const struct sockaddr_un address = { .sun_family = AF_UNIX, .sun_path = SOCKET };

/* Append board values: they are part of persisted route identities. */
enum board { BOARD_OTHER, BOARD_ORANGE, BOARD_X7, BOARD_P5, BOARD_X7_LONG,
             BOARD_SPACE_ONE, BOARD_AUTO_AW };
enum backend { BACKEND_RK817 = 1, BACKEND_AW883XX };

/* Do not persist a numid or card number: both may change across boots.  Bind
 * state to the board, card ID, backend and complete stable control identity. */
struct route_identity {
    uint32_t board, backend, iface, device, subdevice, index;
    unsigned char card[sizeof(((struct snd_ctl_card_info *)0)->id)];
    unsigned char name[sizeof(((struct snd_ctl_elem_id *)0)->name)];
};
static struct route_identity route_identity;
static struct aw_topology route_topology;
static char detected_board[AW_DT_BYTES];
static char detected_compatible[AW_DT_BYTES];
static const char *route_reason = "not-discovered";
static unsigned int route_items;
static int diag_baseline = -1, diag_holding;
static void history(const char *event, const char *detail, int fd,
                    const struct snd_ctl_elem_id *route)
{
    sd_record(event, detail, fd, route, route_identity.backend, route_reason, diag_baseline);
}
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
    char value[AW_DT_BYTES + 1];
    memset(detected_board, 0, sizeof(detected_board));
    memset(detected_compatible, 0, sizeof(detected_compatible));
    int fd = open("/proc/device-tree/compatible", O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return BOARD_OTHER;
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    /* The first compatible is the exact board identity, not an SoC substring. */
    if (length <= 0 || !memchr(value, 0, (size_t)length))
        return BOARD_OTHER;
    if (!value[0]) return BOARD_OTHER;
    size_t first = strlen(value);
    if (first >= sizeof(detected_board)) return BOARD_OTHER;
    memcpy(detected_board, value, first + 1);
    int complete = length <= AW_DT_BYTES && value[length - 1] == 0;
    /* Empty compatible entries are not valid DT strings; rejecting them also
     * prevents trailing NUL padding from collapsing distinct byte identities. */
    for (ssize_t i = 0; complete && i + 1 < length; i++)
        if (!value[i] && !value[i + 1]) complete = 0;
    if (complete) memcpy(detected_compatible, value, (size_t)length);
    if (!strcmp(value, "rockchip,rk3562-orange-v10")) return BOARD_ORANGE;
    if (!strcmp(value, "rockchip,rk3562-y02-v10")) return BOARD_X7;
    if (!strcmp(value, "rockchip,rk3562-y02-1-v10")) return BOARD_X7_LONG;
    if (!strcmp(value, "rockchip,rk3566-almond-v2")) return BOARD_P5;
    if (!strcmp(value, "rockchip,rk3562-y03-v10")) return BOARD_SPACE_ONE;
    return BOARD_OTHER;
}

/* Keep upstream's Orange fast path and RK817 matching rules outside the
 * verified AW board profiles; the shared Playback Path also controls HP/BT. */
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

/* New topology authorization also rules out a second AW device on the same
 * ALSA card; a single controlC node alone does not prove a single amplifier. */
static int single_amp_control(int fd)
{
    struct snd_ctl_elem_id ids[256];
    struct snd_ctl_elem_list list = { .space = 256, .pids = ids };
    if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_LIST, &list) < 0 ||
        !list.count || list.count > 256 || list.used != list.count) return 0;
    unsigned int switches = 0;
    for (unsigned int i = 0; i < list.used; i++) {
        const char *name = (const char *)ids[i].name;
        size_t n = strnlen(name, sizeof(ids[i].name));
        if (n == sizeof(ids[i].name)) return 0;
        if (n < 15 || strncmp(name, "aw_dev_", 7)) continue;
        const char *suffix = name + 7;
        while (*suffix >= '0' && *suffix <= '9') suffix++;
        if (suffix == name + 7 || strcmp(suffix, "_switch")) continue;
        if (strcmp(name, "aw_dev_0_switch") || ++switches > 1 ||
            ids[i].iface != SNDRV_CTL_ELEM_IFACE_MIXER || ids[i].device ||
            ids[i].subdevice || ids[i].index) return 0;
    }
    return switches == 1;
}

/* Established profiles retain their reviewed ABI and byte-identical v2
 * state. Only new boards can be authorized by the stricter topology path. */
static int open_route(struct snd_ctl_elem_id *route)
{
    int selected = -1, saw_aw = 0;
    enum board board = detect_board();
    int known_amp = board == BOARD_X7 || board == BOARD_P5 || board == BOARD_X7_LONG;
    memset(&route_identity, 0, sizeof(route_identity));
    memset(&route_topology, 0, sizeof(route_topology));
    route_items = 0;
    route_reason = "no-independent-aw";
    /* Probe AW first even on new boards. Shared RK817 is never a fallback
     * for an AW candidate whose control shape or topology failed attestation.
     * Orange retains its established card0 fast path and backend semantics. */
    for (unsigned int index = 0; board != BOARD_ORANGE && index < 32; index++) {
        char path[32];
        snprintf(path, sizeof(path), "/dev/snd/controlC%u", index);
        int fd = open(path, O_RDWR | O_CLOEXEC);
        if (fd < 0) {
            if (errno == ENOENT) continue;
            route_reason = "card-open-incomplete";
            if (selected >= 0) close(selected);
            return -1;
        }
        struct snd_ctl_card_info card = {0};
        struct snd_ctl_elem_id candidate;
        if (ioctl(fd, SNDRV_CTL_IOCTL_CARD_INFO, &card) < 0) {
            route_reason = "card-info-incomplete";
            close(fd); if (selected >= 0) close(selected);
            return -1;
        }
        if (strncmp((char *)card.id, "rockchipaw883xx", sizeof(card.id))) {
            close(fd); continue;
        }
        saw_aw = 1;
        if (!matching_amp(fd, &candidate, &card)) {
            route_reason = "aw-control-shape";
            close(fd); if (selected >= 0) close(selected);
            return -1;
        }
        if (selected >= 0) {
            route_reason = "aw-card-ambiguous";
            close(fd); close(selected); return -1;
        }
        if (!known_amp && !single_amp_control(fd)) {
            route_reason = "aw-control-ambiguous";
            close(fd); return -1;
        }
        struct aw_topology topology = {0};
        const char *reason;
        /* Preserve the already-reviewed firmware ABI exactly. New boards get
         * no such exception: every topology check must succeed. */
        int evidence = known_amp ? 0 : aw_attest(index, &topology, &reason);
        if ((!known_amp && (evidence != 1 || !detected_compatible[0])) || !detected_board[0]) {
            route_reason = !detected_board[0] || (!known_amp && !detected_compatible[0]) ?
                "board-identity-missing" : reason;
            close(fd); return -1;
        }
        memcpy(topology.board, detected_compatible, sizeof(topology.board));
        route_topology = topology;
        route_identity.board = known_amp ? board : BOARD_AUTO_AW;
        route_identity.backend = BACKEND_AW883XX;
        route_identity.iface = candidate.iface;
        route_identity.device = candidate.device;
        route_identity.subdevice = candidate.subdevice;
        route_identity.index = candidate.index;
        memcpy(route_identity.card, card.id, sizeof(route_identity.card));
        memcpy(route_identity.name, candidate.name, sizeof(route_identity.name));
        route_items = 2; *route = candidate; selected = fd;
        route_reason = evidence == 1 ? "aw-topology" : "aw-legacy-reviewed";
    }
    if (selected >= 0 || known_amp || saw_aw) return selected;
    /* Enabling discovery for unknown AW boards never broadens shared routing.
     * Retain legacy RK817 identity behavior only when no AW card exists. */
    for (unsigned int index = 0; index < 32; index++) {
        char path[32];
        snprintf(path, sizeof(path), "/dev/snd/controlC%u", index);
        int fd = open(path, O_RDWR | O_CLOEXEC);
        if (fd < 0) {
            if (errno == ENOENT) continue;
            route_reason = "card-open-incomplete";
            if (selected >= 0) close(selected);
            return -1;
        }
        struct snd_ctl_card_info card = {0};
        struct snd_ctl_elem_id candidate;
        if (ioctl(fd, SNDRV_CTL_IOCTL_CARD_INFO, &card) < 0) {
            route_reason = "card-info-incomplete";
            close(fd); if (selected >= 0) close(selected);
            return -1;
        }
        int match = matching_rk817(fd, &candidate, &card, board == BOARD_ORANGE && index == 0);
        if (!match) { close(fd); continue; }
        if (selected >= 0) {
            close(fd); close(selected); route_reason = "rk817-ambiguous"; return -1;
        }
        route_identity.board = board;
        route_identity.backend = BACKEND_RK817;
        route_identity.iface = candidate.iface;
        route_identity.device = candidate.device;
        route_identity.subdevice = candidate.subdevice;
        route_identity.index = candidate.index;
        memcpy(route_identity.card, card.id, sizeof(route_identity.card));
        memcpy(route_identity.name, candidate.name, sizeof(route_identity.name));
        route_items = 11; *route = candidate; selected = fd;
        route_reason = "rk817-legacy";
        if (match == 2) return fd;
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
    unsigned char value[sizeof(struct saved_state) + sizeof(struct aw_topology) + 1];
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    if (route_identity.board == BOARD_AUTO_AW) {
        struct { struct saved_state state; struct aw_topology topology; } automatic;
        if (length != sizeof(automatic)) return -1;
        memcpy(&automatic, value, sizeof(automatic));
        unsigned char magic[8]; memcpy(magic, saved_magic, sizeof(magic)); magic[5] = 3;
        if (memcmp(automatic.state.magic, magic, sizeof(magic)) ||
            memcmp(&automatic.state.identity, &route_identity, sizeof(route_identity)) ||
            memcmp(&automatic.topology, &route_topology, sizeof(route_topology)) ||
            automatic.state.previous >= route_items) return -1;
        *previous = automatic.state.previous;
        return 1;
    }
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
    struct { struct saved_state state; struct aw_topology topology; } automatic = {0};
    const void *bytes = &state;
    size_t size = sizeof(state);
    if (route_identity.board == BOARD_AUTO_AW) {
        automatic.state = state; automatic.state.magic[5] = 3;
        automatic.topology = route_topology;
        bytes = &automatic; size = sizeof(automatic);
    }
    ssize_t n = write(fd, bytes, size);
    close(fd);
    return n == (ssize_t)size ? rename(SAVED ".next", SAVED) : -1;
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
    if (route_identity.board == BOARD_AUTO_AW) {
        struct aw_topology current = {0}; const char *reason;
        detect_board();
        if (!single_amp_control(fd) || aw_attest(card.card, &current, &reason) != 1 ||
            memcmp(detected_compatible, route_topology.board, sizeof(detected_compatible))) return 0;
        memcpy(current.board, detected_compatible, sizeof(current.board));
        if (memcmp(&current, &route_topology, sizeof(current))) return 0;
    }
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
    if (diag_holding && !(info.access & SNDRV_CTL_ELEM_ACCESS_OWNER))
        history("lockloss", "before-lock-reacquire", fd, route);
    return (info.access & SNDRV_CTL_ELEM_ACCESS_OWNER) ? 0 :
        ioctl(fd, SNDRV_CTL_IOCTL_ELEM_LOCK, route);
}

static int maintain(int fd, struct snd_ctl_elem_id *route)
{
    unsigned int current;
    if (own_lock(fd, route) < 0 || read_route(fd, route, &current) < 0)
        return -1;
    if (diag_holding && current != ROUTE_OFF) history("drift", "before-correction", fd, route);
    return current == ROUTE_OFF ? 0 : write_route(fd, route, ROUTE_OFF);
}

static int reopen_control(struct snd_ctl_elem_id *route,
                          const struct route_identity *identity)
{
    struct aw_topology topology = route_topology;
    history("reopen", "attempt", -1, NULL);
    int fd = open_route(route);
    if (fd < 0 || memcmp(identity, &route_identity, sizeof(*identity)) ||
        (identity->board == BOARD_AUTO_AW && memcmp(&topology, &route_topology, sizeof(topology)))) {
        history("reopen-fail", "identity-or-open", fd, fd >= 0 ? route : NULL);
        if (fd >= 0) close(fd);
        route_identity = *identity;
        route_topology = topology;
        return -1;
    }
    if (maintain(fd, route) < 0) {
        history("reopen-fail", "maintain", fd, route);
        close(fd);
        return -1;
    }
    history("reopen", "acquired", fd, route);
    return fd;
}

/* Retry a broken descriptor once in the same health pass. Never restore the
 * original Enable value as a repair, never replace the saved baseline, and
 * keep status queries observational. Identity and lock checks stay mandatory. */
static int repair_control(int control, struct snd_ctl_elem_id *route,
                          const struct route_identity *identity)
{
    if (control >= 0 && maintain(control, route) == 0) return control;
    if (control >= 0) {
        history("control-fail", "before-reopen", control, route);
        close(control);
    }
    return reopen_control(route, identity);
}

static int hold(int control, const struct snd_ctl_elem_id *selected)
{
    struct snd_ctl_elem_id route = *selected;
    diag_holding = 0; diag_baseline = -1;
    history("enable", "hold-attempt", control, &route);
    if (ioctl(control, SNDRV_CTL_IOCTL_ELEM_LOCK, &route) < 0) {
        history("startfail", "initial-lock", control, &route);
        close(control);
        return 1;
    }
    unsigned int previous, current;
    int saved = saved_route(&previous);
    if (saved < 0 || read_route(control, &route, &current) < 0) {
        history("startfail", "baseline-read", control, &route);
        close(control);
        return 1;
    }
    /* A drifted/recreated driver must not replace the original baseline. */
    if (!saved) previous = current;
    diag_baseline = (int)previous;
    history("baseline", saved ? "retained" : "captured", control, &route);
    struct route_identity identity = route_identity;
    int server = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (server < 0) { history("startfail", "socket", control, &route); close(control); return 1; }
    unlink(SOCKET);
    /* A disabled amp may be rejoined after holder death. Revalidate under
     * our lock and avoid an unnecessary Disable/OFF driver write. Ownership
     * and readback are still required; a stale zero alone proves nothing. */
    if (bind(server, (const struct sockaddr *)&address, sizeof(address)) < 0 ||
        save_route(previous) < 0 || maintain(control, &route) < 0 ||
        listen(server, 4) < 0) {
        /* An unexpected failure must never enable the speaker. */
        history("startfail", "bind-save-maintain-listen", control, &route);
        close(control); close(server); unlink(SOCKET);
        return 1;
    }
    diag_holding = 1;
    history("hold-acquired", "locked-off-readback", control, &route);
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
            history("health", "before-maintain", control, control >= 0 ? &route : NULL);
            control = repair_control(control, &route, &identity);
            /* One immediate reopen attempt; persistent failures still wait for
             * the original 30s deadline, with no tight retry or Enable write. */
            due = now + HEALTH_MS;
        }
        if (!(inputs[0].revents & POLLIN)) continue;
        int client = accept(server, NULL, NULL);
        if (client < 0) { if (errno == EINTR) continue; break; }
        char command, answer = '0';
        if (receive(client, &command)) {
            if (command == 's') {
                answer = held_off(control, &route) ? '1' : '2';
            } else if (command == 'm') {
                history("repair", "requested-off-only", control, control >= 0 ? &route : NULL);
                control = repair_control(control, &route, &identity);
                answer = held_off(control, &route) ? '1' : '2';
                history(answer == '1' ? "repair" : "repair-fail", "verified-off-only", control, control >= 0 ? &route : NULL);
            } else if (command == 'r') {
                history("restore", "attempt", control, control >= 0 ? &route : NULL);
                if (own_lock(control, &route) == 0 &&
                    write_route(control, &route, previous) == 0 && unlink(SAVED) == 0) {
                    answer = '1'; result = 0; stopping = 1;
                    history("restore", "complete", control, &route);
                } else history("restore-fail", "locked-write-unlink", control, control >= 0 ? &route : NULL);
            }
        }
        send(client, &answer, 1, MSG_NOSIGNAL);
        close(client);
    }
    history("exit", result == 0 ? "restored" : stopping ? "signal" : "loop-failure",
            control, control >= 0 ? &route : NULL);
    diag_holding = 0;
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
    struct snd_ctl_elem_id route = {0};
    int fd = open_route(&route);
    if (fd < 0 && (!strcmp(argv[1], "hold") || !strcmp(argv[1], "restore")))
        history(!strcmp(argv[1], "hold") ? "startfail" : "restore-fail", "open-route", -1, NULL);
    if (!strcmp(argv[1], "probe")) {
        puts(route_reason);
        if (fd >= 0) close(fd);
        return fd >= 0 ? 0 : 2;
    }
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
    if (!strcmp(argv[1], "repair")) {
        unsigned int previous;
        int saved = saved_route(&previous);
        if (saved != 1) { close(fd); return 1; }
        diag_baseline = (int)previous;
        int result = request('m');
        close(fd);
        if (result != 1) return 1;
        puts("blocked");
        return 0;
    }
    if (!strcmp(argv[1], "restore")) {
        history("restore", "request", fd, &route);
        int result = request('r');
        if (result) {
            history(result == 1 ? "restore" : "restore-fail", result == 1 ? "owner-complete" : "owner-request", fd, &route);
            return result != 1;
        }
        unsigned int previous;
        int saved = saved_route(&previous);
        if (saved < 0) {
            history("restore-fail", "saved-state", fd, &route);
            return 1;
        }
        if (saved) diag_baseline = (int)previous;
        if (saved && (own_lock(fd, &route) < 0 ||
                      write_route(fd, &route, previous) < 0 || unlink(SAVED) < 0)) {
            history("restore-fail", "locked-write-unlink", fd, &route);
            return 1;
        }
        /* A killed holder may leave its filesystem socket behind. Only remove
         * it after request proved there is no listener and restore succeeded. */
        int failed = unlink(SOCKET) < 0 && errno != ENOENT;
        history(failed ? "restore-fail" : "restore", failed ? "socket-cleanup" : "complete", fd, &route);
        return failed;
    }
    return 2;
}
