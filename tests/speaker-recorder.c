/* Host-only production-header exercise. Device/proc observations are fixtures;
 * only /tmp/ps-speaker-recorder-test is writable. No device operations. */
#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdint.h>
#include <signal.h>
#include <time.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <dirent.h>
#include <unistd.h>
#include <sound/asound.h>
#define FIXTURE "/tmp/ps-speaker-recorder-test"
static int fail_write, partial_write, audio_writes, reads;
static int fixture_open(const char *p, int flags, ...)
{
    mode_t mode = 0;
    if (flags & O_CREAT) { va_list ap; va_start(ap, flags); mode = (mode_t)va_arg(ap, int); va_end(ap); }
    if (!strncmp(p, "/dev/", 5)) {
        assert((flags & O_ACCMODE) == O_RDONLY);
        unsigned int card; int n = 0;
        assert(sscanf(p, "/dev/snd/controlC%u%n", &card, &n) == 1 && !p[n]);
        if (card < 2) return 7000 + (int)card;
        errno = ENOENT; return -1;
    }
    if (!strncmp(p, "/proc/asound/", 13)) {
        char mapped[512]; snprintf(mapped, sizeof(mapped), FIXTURE "/proc/%s", p + 13); return open(mapped, flags);
    }
    if (!strcmp(p, "/proc/sys/kernel/random/boot_id")) return open(FIXTURE "/boot", flags);
    return open(p, flags, mode);
}
static int fixture_close(int fd) { return fd >= 7000 ? 0 : close(fd); }
static ssize_t fixture_write(int fd, const void *s, size_t n)
{
    if (fd >= 7000) { audio_writes++; abort(); }
    if (fail_write) { errno = ENOSPC; return -1; }
    if (partial_write && n > 1) return write(fd, s, n / 2);
    return write(fd, s, n);
}
static DIR *fixture_opendir(const char *p)
{
    if (!strncmp(p, "/proc/asound/", 13)) {
        char mapped[512]; snprintf(mapped, sizeof(mapped), FIXTURE "/proc/%s", p + 13); return opendir(mapped);
    }
    abort();
}
static ssize_t fixture_read(int fd, void *out, size_t n) { assert(fd < 7000); return read(fd, out, n); }
static int fixture_ioctl(int fd, unsigned long request, ...)
{
    assert(fd >= 7000 && fd < 7002);
    va_list ap; va_start(ap, request); void *p = va_arg(ap, void *); va_end(ap);
    if (request == SNDRV_CTL_IOCTL_CARD_INFO) {
        struct snd_ctl_card_info *card = p; card->card = fd - 7000;
        snprintf((char *)card->id, sizeof(card->id), "fixture%u", card->card); return 0;
    }
    if (request == SNDRV_CTL_IOCTL_ELEM_INFO) {
        struct snd_ctl_elem_info *info = p;
        info->type = strstr((char *)info->id.name, "Switch") ? SNDRV_CTL_ELEM_TYPE_BOOLEAN : SNDRV_CTL_ELEM_TYPE_ENUMERATED;
        info->count = 1; info->access = SNDRV_CTL_ELEM_ACCESS_READ | SNDRV_CTL_ELEM_ACCESS_LOCK | SNDRV_CTL_ELEM_ACCESS_OWNER;
        info->owner = 1122; info->value.enumerated.items = 2;
        snprintf(info->value.enumerated.name, sizeof(info->value.enumerated.name), "Disable"); return 0;
    }
    if (request == SNDRV_CTL_IOCTL_ELEM_READ) {
        struct snd_ctl_elem_value *value = p; value->value.integer.value[0] = 0; reads++; return 0;
    }
    audio_writes++; abort();
}
#define PS_SPEAKER_RECORDER_TEST 1
#define open fixture_open
#define close fixture_close
#define write fixture_write
#define read fixture_read
#define ioctl fixture_ioctl
#define opendir fixture_opendir
#include "../native/speaker/recorder.h"
#undef open
#undef close
#undef write
#undef read
#undef ioctl
#undef opendir
int main(int argc, char **argv)
{
    assert(argc >= 2);
    fail_write = !strcmp(argv[1], "full"); partial_write = !strcmp(argv[1], "partial");
    struct snd_ctl_elem_id id = { .numid = 12, .iface = SNDRV_CTL_ELEM_IFACE_MIXER };
    strcpy((char *)id.name, "aw_dev_0_switch");
    int count = argc > 2 ? atoi(argv[2]) : 1;
    for (int i = 0; i < count; i++) {
        errno = EBUSY;
        sd_record(argv[1], "fixture", 7000, &id, 2, "fixture-profile", 1);
        assert(errno == EBUSY);
    }
    assert(audio_writes == 0);
    if (!getenv("PS_SPEAKER_DIAG_DIR")) assert(reads == 0);
    return 0;
}
