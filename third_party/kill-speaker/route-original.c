#include <errno.h>
#include <fcntl.h>
#include <poll.h>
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

static unsigned char route_card[sizeof(((struct snd_ctl_card_info *)0)->id)];

static int original_board(void)
{
    static const char compatible[] = "rockchip,rk3562-orange-v10";
    char value[sizeof(compatible)];
    int fd = open("/proc/device-tree/compatible", O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return 0;
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    return length == sizeof(value) && !memcmp(value, compatible, sizeof(value));
}

static int matching_route(int fd, struct snd_ctl_elem_id *route,
                          struct snd_ctl_card_info *card, int original)
{
    if (ioctl(fd, SNDRV_CTL_IOCTL_CARD_INFO, card) < 0)
        return 0;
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
        strcmp(info.value.enumerated.name, "OFF"))
        return 0;

    *route = info.id;
    /* Preserve the exact match validated before cross-model detection. */
    if (original && !strcmp(id, "ff800000sairk81"))
        return 2;

    for (unsigned int item = 1; item < 11; item++) {
        info.value.enumerated.item = item;
        if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) < 0)
            return 0;
        if (!strcmp(info.value.enumerated.name, "SPK"))
            return 1;
    }
    return 0;
}

static int open_route(struct snd_ctl_elem_id *route)
{
    int selected = -1;
    int original = original_board();
    for (unsigned int index = 0; index < 32; index++) {
        char path[32];
        snprintf(path, sizeof(path), "/dev/snd/controlC%u", index);
        int fd = open(path, O_RDWR | O_CLOEXEC);
        if (fd < 0)
            continue;
        struct snd_ctl_card_info card = {0};
        struct snd_ctl_elem_id candidate;
        int match = matching_route(fd, &candidate, &card, original && index == 0);
        if (!match) {
            close(fd);
            continue;
        }
        if (selected >= 0) {
            close(fd);
            close(selected);
            return -1;
        }
        memcpy(route_card, card.id, sizeof(route_card));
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
    return *value <= 10 ? 0 : -1;
}

static int write_route(int fd, const struct snd_ctl_elem_id *route, unsigned int value)
{
    struct snd_ctl_elem_value element = { .id = *route };
    element.value.enumerated.item[0] = value;
    if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_WRITE, &element) < 0 ||
        read_route(fd, route, &element.value.enumerated.item[0]) < 0)
        return -1;
    return element.value.enumerated.item[0] == value ? 0 : -1;
}

static int saved_route(unsigned int *previous)
{
    int fd = open(SAVED, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return errno == ENOENT ? 0 : -1;
    unsigned char value[sizeof(route_card) + 2];
    ssize_t length = read(fd, value, sizeof(value));
    close(fd);
    /* Version 0.1.0 stored only the route index on the original card. */
    int legacy = length == 1 && !strcmp((const char *)route_card, "ff800000sairk81");
    if ((!legacy && (length != 1 + sizeof(route_card) ||
                     memcmp(value + 1, route_card, sizeof(route_card)))) ||
        value[0] > 10)
        return -1;
    *previous = value[0];
    return 1;
}

static int save_route(unsigned int previous)
{
    int fd = open(SAVED ".next", O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0)
        return -1;
    unsigned char value[1 + sizeof(route_card)] = { previous };
    memcpy(value + 1, route_card, sizeof(route_card));
    ssize_t n = write(fd, value, sizeof(value));
    close(fd);
    return n == sizeof(value) ? rename(SAVED ".next", SAVED) : -1;
}

static int receive(int fd, char *value)
{
    struct pollfd input = { .fd = fd, .events = POLLIN };
    return poll(&input, 1, 800) == 1 && read(fd, value, 1) == 1;
}

/* 0 means the holder is absent, -1 means communication failed. */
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
    return ok && answer == '1' ? 1 : -1;
}

static int hold(int control, const struct snd_ctl_elem_id *route)
{
    if (ioctl(control, SNDRV_CTL_IOCTL_ELEM_LOCK, route) < 0)
        return 1;

    unsigned int previous, current;
    int saved = saved_route(&previous);
    if (saved < 0 || read_route(control, route, &current) < 0)
        return 1;
    if (!saved || current != ROUTE_OFF)
        previous = current;

    int server = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (server < 0)
        return 1;
    unlink(SOCKET);
    if (bind(server, (const struct sockaddr *)&address, sizeof(address)) < 0 ||
        save_route(previous) < 0 || write_route(control, route, ROUTE_OFF) < 0 ||
        listen(server, 4) < 0) {
        write_route(control, route, previous);
        unlink(SOCKET);
        return 1;
    }

    for (;;) {
        int client = accept(server, NULL, NULL);
        if (client < 0) {
            if (errno == EINTR)
                continue;
            write_route(control, route, previous);
            unlink(SOCKET);
            return 1;
        }
        char action;
        char answer = '0';
        if (receive(client, &action)) {
            if (action == 's' && read_route(control, route, &current) == 0 && current == ROUTE_OFF) {
                answer = '1';
            } else if (action == 'r' && write_route(control, route, previous) == 0) {
                unlink(SAVED);
                unlink(SOCKET);
                close(control);
                close(server);
                send(client, "1", 1, MSG_NOSIGNAL);
                return 0;
            }
        }
        send(client, &answer, 1, MSG_NOSIGNAL);
        close(client);
    }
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
        puts(blocked ? "blocked" : saved ? "interrupted" : "ready");
        return 0;
    }
    if (!strcmp(argv[1], "restore")) {
        int result = request('r');
        if (result)
            return result < 0;
        unsigned int previous;
        int saved = saved_route(&previous);
        if (saved <= 0)
            return saved < 0;
        if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_LOCK, &route) < 0 ||
            write_route(fd, &route, previous) < 0)
            return 1;
        return unlink(SAVED) < 0;
    }
    return 2;
}
