/* Optional persistence-only target smoke. Never opens /dev/snd or PCM proc.
 * Cross-build separately; execution is explicitly the owner's decision.
 * Uses canonical PS_SPEAKER_DIAG_DIR, production security policy and libc IO.
 * Writes event "persistence-smoke", latest, events; leaves fault/enabled/active.
 * This is NOT a silent-mode/sound functional test. */
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <time.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/ioctl.h>
#include <sound/asound.h>
static int smoke_open(const char *path, int flags, ...)
{
    mode_t mode = 0;
    if (flags & O_CREAT) { va_list ap; va_start(ap, flags); mode = (mode_t)va_arg(ap, int); va_end(ap); }
    if (!strncmp(path, "/dev/", 5) || !strncmp(path, "/proc/asound", 12)) { errno = ENOENT; return -1; }
    return open(path, flags, mode);
}
static DIR *smoke_opendir(const char *path) { (void)path; errno = ENOENT; return NULL; }
static int smoke_ioctl(int fd, unsigned long request, ...) { (void)fd; (void)request; errno = ENODEV; return -1; }
#define open smoke_open
#define opendir smoke_opendir
#define ioctl smoke_ioctl
#include "../native/speaker/recorder.h"
#undef open
#undef opendir
#undef ioctl
int main(void)
{
    if (!getenv("PS_SPEAKER_DIAG_DIR")) { fputs("PS_SPEAKER_DIAG_DIR required\n", stderr); return 2; }
    sd_record("persistence-smoke", "NO_AUDIO_OBSERVATION", -1, NULL, 0, "persistence-only", -1);
    /* Recorder has no success result by design. Verify produced files instead. */
    int dir = sd_directory(getenv("PS_SPEAKER_DIAG_DIR"));
    if (dir < 0) return 1;
    int fd = openat(dir, "latest.json", O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    char text[2048]; ssize_t n = fd < 0 ? -1 : read(fd, text, sizeof(text) - 1);
    if (fd >= 0) close(fd);
    close(dir);
    if (n < 0) return 1;
    text[n] = 0;
    return strstr(text, "\"event\":\"persistence-smoke\"") && strstr(text, "NO_AUDIO_OBSERVATION") ? 0 : 1;
}
