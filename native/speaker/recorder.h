/* Read-only ALSA observations and bounded persistent fault history.
 * No PCM device opens, audio data, subprocesses, or audio writes. */
#ifndef PS_SPEAKER_RECORDER_H
#define PS_SPEAKER_RECORDER_H
#include <stdlib.h>
#include <stdarg.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <dirent.h>
#include <limits.h>

#define SD_CAP 32768U
#define SD_HISTORY 65536U
/* This seam changes only the accepted root for isolated host tests. */
#ifdef PS_SPEAKER_RECORDER_TEST
#define SD_ROOTS "/tmp/ps-speaker-recorder-test/data/audio-diagnostics"
#else
#define SD_ROOTS "/userdata/miniapp/data/mini_app/pkg/8001910000000099/data/audio-diagnostics", "/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data/audio-diagnostics", "/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/audio-diagnostics", "/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/audio-diagnostics"
#endif
struct sd_buf { char text[SD_CAP]; size_t used; int failed, running; };
static void sd_add(struct sd_buf *b, const char *fmt, ...)
{
    if (b->failed) return;
    va_list ap; va_start(ap, fmt);
    int n = vsnprintf(b->text + b->used, sizeof(b->text) - b->used, fmt, ap);
    va_end(ap);
    if (n < 0 || (size_t)n >= sizeof(b->text) - b->used) { b->failed = 1; return; }
    b->used += (size_t)n;
}
static void sd_string(struct sd_buf *b, const char *s, size_t max)
{
    sd_add(b, "\"");
    for (size_t i = 0; i < max && s[i]; i++) {
        unsigned char c = (unsigned char)s[i];
        if (c == '"' || c == '\\') sd_add(b, "\\%c", c);
        else if (c < 32 || c >= 127) sd_add(b, "\\u%04x", c);
        else sd_add(b, "%c", c);
    }
    sd_add(b, "\"");
}
static int sd_dir_ok(int fd, int final)
{
    struct stat st;
    return fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && st.st_uid == 0 &&
        !(st.st_mode & 0022) && (!final || (st.st_mode & 07777) == 0700);
}
static int sd_directory(const char *path)
{
    static const char *const roots[] = { SD_ROOTS };
    int accepted = 0;
    for (size_t i = 0; i < sizeof(roots)/sizeof(roots[0]); i++)
        if (!strcmp(path, roots[i])) accepted = 1;
    if (!accepted || geteuid() != 0) { errno = EPERM; return -1; }
    char copy[PATH_MAX];
    if (strlen(path) >= sizeof(copy)) { errno = ENAMETOOLONG; return -1; }
    strcpy(copy, path);
    int fd = open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    char *part = copy + 1;
    for (;;) {
        char *slash = strchr(part, '/');
        if (slash) *slash = 0;
        /* /tmp is permitted solely by the compiled host-test seam. */
#ifdef PS_SPEAKER_RECORDER_TEST
        int test_tmp = !strcmp(part, "ps-speaker-recorder-test") || !strcmp(part, "tmp");
#else
        int test_tmp = 0;
#endif
        if (!test_tmp && !sd_dir_ok(fd, 0)) { close(fd); errno = EPERM; return -1; }
        int next = openat(fd, part, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
        if (next < 0 && !slash && errno == ENOENT) {
            if (mkdirat(fd, part, 0700) == 0 || errno == EEXIST)
                next = openat(fd, part, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
        }
        close(fd); fd = next;
        if (fd < 0) return -1;
        if (!slash) break;
        part = slash + 1;
    }
    if (!sd_dir_ok(fd, 1)) { close(fd); errno = EPERM; return -1; }
    return fd;
}
static int sd_file(int dir, const char *name)
{
    int fd = openat(dir, name, O_RDWR | O_CREAT | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0) return -1;
    struct stat st;
    if (fstat(fd, &st) < 0 || !S_ISREG(st.st_mode) || st.st_uid != 0 ||
        st.st_nlink != 1 || st.st_size < 0 ||
        (unsigned long long)st.st_size > (!strncmp(name, "events.", 7) ? SD_HISTORY : SD_CAP) ||
        (st.st_mode & 07777) != 0600) {
        close(fd); errno = EPERM; return -1;
    }
    return fd;
}
static ssize_t sd_text(const char *path, char *out, size_t cap)
{
    int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    ssize_t n = read(fd, out, cap - 1);
    close(fd);
    if (n >= 0) out[n] = 0;
    return n;
}
static unsigned long long sd_birth(void)
{
    char text[2048];
    if (sd_text("/proc/self/stat", text, sizeof(text)) < 0) return 0;
    char *p = strrchr(text, ')');
    if (!p || p[1] != ' ') return 0;
    p += 2;
    for (int field = 3; field < 22; field++) {
        p = strchr(p, ' '); if (!p) return 0; p++;
    }
    return strtoull(p, NULL, 10);
}
static void sd_control(struct sd_buf *b, int fd, const struct snd_ctl_elem_id *id)
{
    struct snd_ctl_elem_info info = { .id = *id };
    int ir = ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info), ie = ir < 0 ? errno : 0;
    sd_add(b, "{\"name\":"); sd_string(b, (const char *)id->name, sizeof(id->name));
    sd_add(b, ",\"numid\":%u,\"iface\":%u,\"device\":%u,\"subdevice\":%u,\"index\":%u,\"info_errno\":%d",
           id->numid, id->iface, id->device, id->subdevice, id->index, ie);
    if (ir == 0) {
        sd_add(b, ",\"type\":%u,\"count\":%u,\"access\":%u,\"locked\":%s,\"ours\":%s,\"owner_pid\":%d",
            info.type, info.count, info.access,
            info.access & SNDRV_CTL_ELEM_ACCESS_LOCK ? "true" : "false",
            info.access & SNDRV_CTL_ELEM_ACCESS_OWNER ? "true" : "false", info.owner);
        struct snd_ctl_elem_value value = { .id = info.id };
        int supported = info.count == 1 && (info.type == SNDRV_CTL_ELEM_TYPE_ENUMERATED ||
            info.type == SNDRV_CTL_ELEM_TYPE_BOOLEAN || info.type == SNDRV_CTL_ELEM_TYPE_INTEGER);
        if (supported) {
            int r = ioctl(fd, SNDRV_CTL_IOCTL_ELEM_READ, &value);
            sd_add(b, ",\"read_errno\":%d", r < 0 ? errno : 0);
            if (r == 0) {
                long v = info.type == SNDRV_CTL_ELEM_TYPE_ENUMERATED ?
                    (long)value.value.enumerated.item[0] : value.value.integer.value[0];
                sd_add(b, ",\"value\":%ld", v);
                if (info.type == SNDRV_CTL_ELEM_TYPE_ENUMERATED) {
                    info.value.enumerated.item = (unsigned int)v;
                    if (ioctl(fd, SNDRV_CTL_IOCTL_ELEM_INFO, &info) == 0) {
                        sd_add(b, ",\"item\":"); sd_string(b, info.value.enumerated.name, sizeof(info.value.enumerated.name));
                    }
                }
            }
        }
    }
    sd_add(b, "}");
}
static int sd_number_name(const char *s, const char *prefix, int pcm)
{
    size_t n = strlen(prefix);
    if (strncmp(s, prefix, n) || s[n] < '0' || s[n] > '9') return 0;
    s += n; while (*s >= '0' && *s <= '9') s++;
    return pcm ? ((*s == 'p' || *s == 'c') && !s[1]) : !*s;
}
/* Only numeric PCM metadata and the kernel state token are retained.
 * In particular, never read hw PCM nodes, mmap buffers, env, cmdline or names. */
static void sd_pcm_file(struct sd_buf *b, const char *path)
{
    char text[2048]; ssize_t n = sd_text(path, text, sizeof(text));
    sd_add(b, "{");
    if (n < 0) { sd_add(b, "\"errno\":%d}", errno); return; }
    int comma = 0;
    char *line = text;
    while (line && *line) {
        char *end = strchr(line, '\n'); if (end) *end = 0;
        char *colon = strchr(line, ':');
        if (colon) {
            *colon = 0; char *v = colon + 1;
            while (*v == ' ' || *v == '\t') v++;
            const char *const numeric[] = { "card", "device", "subdevice", "class", "subclass", "subdevices_count", "subdevices_avail", "owner_pid", "avail", "avail_max", "hw_ptr", "appl_ptr", "delay" };
            int allowed = 0;
            for (size_t i = 0; i < sizeof(numeric)/sizeof(numeric[0]); i++) if (!strcmp(line, numeric[i])) allowed = 1;
            if (!strcmp(line, "state") || !strcmp(line, "stream")) {
                allowed = 1;
                for (char *p = v; *p; p++) if (!((*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z') || *p == '_')) allowed = 0;
            } else if (allowed) {
                for (char *p = v; *p; p++) if (!((*p >= '0' && *p <= '9') || *p == '-')) allowed = 0;
            }
            if (allowed && *v) {
                if (!strcmp(line, "state") && !strcmp(v, "RUNNING")) b->running = 1;
                sd_add(b, "%s", comma ? "," : ""); sd_string(b, line, 32); sd_add(b, ":"); sd_string(b, v, 64); comma = 1;
            }
        } else if (!strcmp(line, "closed")) { sd_add(b, "%s\"state\":\"closed\"", comma ? "," : ""); comma = 1; }
        line = end ? end + 1 : NULL;
    }
    sd_add(b, "}");
}
static void sd_cards(struct sd_buf *b)
{
    static const char *const names[] = { "Playback Path", "PlaybackPath", "Speaker Switch", "Headphone Switch", "SpeakerSwitch", "HeadphoneSwitch" };
    sd_add(b, ",\"cards\":[");
    for (unsigned int c = 0; c < 8; c++) {
        char path[160]; snprintf(path, sizeof(path), "/dev/snd/controlC%u", c);
        int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
        int error = fd < 0 ? errno : 0;
        sd_add(b, "%s{\"card\":%u,\"open_errno\":%d,\"controls\":[", c ? "," : "", c, error);
        if (fd >= 0) {
            for (size_t i = 0; i < sizeof(names)/sizeof(names[0]); i++) {
                struct snd_ctl_elem_id id = { .iface = SNDRV_CTL_ELEM_IFACE_MIXER };
                snprintf((char *)id.name, sizeof(id.name), "%s", names[i]);
                sd_add(b, "%s", i ? "," : ""); sd_control(b, fd, &id);
            }
            close(fd);
        }
        sd_add(b, "]}");
    }
    sd_add(b, "],\"pcm\":[");
    int comma = 0, count = 0;
    for (unsigned int c = 0; c < 8 && count < 16; c++) {
        char root[96]; snprintf(root, sizeof(root), "/proc/asound/card%u", c);
        DIR *dir = opendir(root); if (!dir) continue;
        struct dirent *e; unsigned int scanned = 0;
        while ((e = readdir(dir)) && scanned++ < 128 && count < 16) {
            if (!sd_number_name(e->d_name, "pcm", 1) || strlen(e->d_name) > 12) continue;
            char pcm[128]; snprintf(pcm, sizeof(pcm), "%s/%.12s", root, e->d_name);
            DIR *subs = opendir(pcm); if (!subs) continue;
            struct dirent *sub; unsigned int seen = 0;
            while ((sub = readdir(subs)) && seen++ < 64 && count < 16) {
                if (!sd_number_name(sub->d_name, "sub", 0) || strlen(sub->d_name) > 12) continue;
                char path[160];
                sd_add(b, "%s{\"card\":%u,\"pcm\":", comma ? "," : "", c);
                sd_string(b, e->d_name, 12); sd_add(b, ",\"sub\":"); sd_string(b, sub->d_name, 12);
                snprintf(path, sizeof(path), "%s/%.12s/info", pcm, sub->d_name);
                sd_add(b, ",\"info\":"); sd_pcm_file(b, path);
                snprintf(path, sizeof(path), "%s/%.12s/status", pcm, sub->d_name);
                sd_add(b, ",\"status\":");
                int was_running = b->running;
                sd_pcm_file(b, path);
                if (e->d_name[strlen(e->d_name) - 1] != 'p') b->running = was_running;
                sd_add(b, "}");
                comma = 1; count++;
            }
            closedir(subs);
        }
        closedir(dir);
    }
    sd_add(b, "],\"pcm_limit\":16,\"pcm_capped\":%s", count == 16 ? "true" : "false");
}
static int sd_publish(int dir, const char *name, const char *next,
                      const struct sd_buf *b)
{
    int existing = sd_file(dir, name), temp = sd_file(dir, next);
    int result = -1;
    if (existing >= 0 && temp >= 0 && ftruncate(temp, 0) == 0 &&
        write(temp, b->text, b->used) == (ssize_t)b->used && fsync(temp) == 0 &&
        renameat(dir, next, dir, name) == 0) result = 0;
    int error = errno;
    if (temp >= 0) close(temp);
    if (existing >= 0) close(existing);
    errno = error;
    return result;
}
static void sd_record(const char *event, const char *detail, int selected,
                      const struct snd_ctl_elem_id *id, unsigned int backend,
                      const char *reason, int baseline)
{
    const char *path = getenv("PS_SPEAKER_DIAG_DIR");
    if (!path || !*path) return; /* Preserve isolated ALSA mocks and opt-out. */
    int original_errno = errno;
    int dir = sd_directory(path), lock = -1, a = -1, old = -1, latest = -1, temp = -1, ff = -1, ft = -1;
    int abnormal = !strcmp(event, "drift") || !strcmp(event, "lockloss") ||
        !strcmp(event, "startfail") || !strcmp(event, "reopen-fail") ||
        !strcmp(event, "restore-fail") || !strcmp(event, "control-fail") ||
        (!strcmp(event, "exit") && !strcmp(detail, "loop-failure"));
    int fault = dir < 0;
    if (fault) goto done;
    lock = sd_file(dir, "recorder.lock");
    if (lock < 0) { fault = 1; goto done; }
    if (flock(lock, LOCK_EX | LOCK_NB) < 0) goto done; /* bounded: never wait */
    a = sd_file(dir, "events.0.jsonl"); old = sd_file(dir, "events.1.jsonl");
    latest = sd_file(dir, "latest.json"); temp = sd_file(dir, "latest.next");
    if (a < 0 || old < 0 || latest < 0 || temp < 0) { fault = 1; goto done; }
    if (abnormal) {
        ff = sd_file(dir, "fault.json"); ft = sd_file(dir, "fault.next");
        if (ff < 0 || ft < 0) { fault = 1; goto done; }
    }
    struct sd_buf b = {0};
    static unsigned long long sequence;
    char boot[80] = "unknown";
    if (sd_text("/proc/sys/kernel/random/boot_id", boot, sizeof(boot)) >= 0) boot[strcspn(boot, "\r\n")] = 0;
    struct timespec mono = {0}, wall = {0};
    int mr = clock_gettime(CLOCK_MONOTONIC, &mono), wr = clock_gettime(CLOCK_REALTIME, &wall);
    unsigned long long start = sd_birth();
    sd_add(&b, "{\"schema\":1,\"source_errno\":%d,\"event\":", original_errno); sd_string(&b, event, 64);
    sd_add(&b, ",\"detail\":"); sd_string(&b, detail, 80);
    sd_add(&b, ",\"boot_id\":"); sd_string(&b, boot, 80);
    sd_add(&b, ",\"pid\":%ld,\"pid_start\":%llu,\"generation\":", (long)getpid(), start);
    char generation[144]; snprintf(generation, sizeof(generation), "%s:%ld:%llu", boot, (long)getpid(), start); sd_string(&b, generation, sizeof(generation));
    sd_add(&b, ",\"sequence\":%llu,\"mono_ms\":%lld,\"wall_ms\":%lld,\"backend\":%u,\"reason\":",
        ++sequence, mr < 0 ? -1LL : (long long)mono.tv_sec * 1000 + mono.tv_nsec / 1000000,
        wr < 0 ? -1LL : (long long)wall.tv_sec * 1000 + wall.tv_nsec / 1000000, backend);
    sd_string(&b, reason, 80); sd_add(&b, ",\"baseline\":%d,\"selected\":", baseline);
    if (selected >= 0 && id) {
        struct snd_ctl_card_info card = {0};
        sd_add(&b, "{\"card_info_errno\":");
        int r = ioctl(selected, SNDRV_CTL_IOCTL_CARD_INFO, &card);
        sd_add(&b, "%d", r < 0 ? errno : 0);
        if (r == 0) { sd_add(&b, ",\"card\":%d,\"card_id\":", card.card); sd_string(&b, (const char *)card.id, sizeof(card.id)); }
        sd_add(&b, ",\"control\":"); sd_control(&b, selected, id); sd_add(&b, "}");
    } else sd_add(&b, "null");
    size_t compact_prefix = b.used;
    sd_cards(&b); sd_add(&b, "}\n");
    struct sd_buf row = {0};
    if (compact_prefix < 2048) {
        memcpy(row.text, b.text, compact_prefix); row.used = compact_prefix;
        sd_add(&row, ",\"pcm_running\":%s}\n", b.running ? "true" : "false");
    } else row.failed = 1;
    if (b.failed || row.failed) { errno = EOVERFLOW; fault = 1; goto done; }
    struct stat st;
    if (fstat(a, &st) < 0 || st.st_size < 0) { fault = 1; goto done; }
    /* A power cut can leave the final JSONL write incomplete. Discard only
     * that trailing row before appending, retaining all complete rows. */
    if (st.st_size > 0) {
        char tail[4096]; size_t n = (unsigned long long)st.st_size < sizeof(tail) ? (size_t)st.st_size : sizeof(tail);
        ssize_t got = pread(a, tail, n, st.st_size - (off_t)n);
        if (got != (ssize_t)n) { fault = 1; goto done; }
        if (tail[n - 1] != '\n') {
            size_t valid = n;
            while (valid && tail[valid - 1] != '\n') valid--;
            off_t recovered = valid ? st.st_size - (off_t)n + (off_t)valid : 0;
            if (ftruncate(a, recovered) < 0) { fault = 1; goto done; }
            st.st_size = recovered;
        }
    }
    if ((unsigned long long)st.st_size + row.used > SD_HISTORY) {
        if (renameat(dir, "events.0.jsonl", dir, "events.1.jsonl") < 0) { fault = 1; goto done; }
        close(a); a = sd_file(dir, "events.0.jsonl");
        if (a < 0) { fault = 1; goto done; }
        st.st_size = 0;
    }
    if (lseek(a, 0, SEEK_END) < 0 || write(a, row.text, row.used) != (ssize_t)row.used) {
        (void)ftruncate(a, st.st_size); fault = 1; goto done;
    }
    if (!strcmp(event, "hold-acquired") && sd_publish(dir, "enabled.json", "enabled.next", &b) < 0) fault = 1;
    if (b.running && sd_publish(dir, "active.json", "active.next", &b) < 0) fault = 1;
    if (abnormal && (ftruncate(ft, 0) < 0 || write(ft, b.text, b.used) != (ssize_t)b.used ||
        fsync(ft) < 0 || renameat(dir, "fault.next", dir, "fault.json") < 0)) fault = 1;
    if (fdatasync(a) < 0 || ftruncate(temp, 0) < 0 ||
        write(temp, b.text, b.used) != (ssize_t)b.used || fsync(temp) < 0 ||
        renameat(dir, "latest.next", dir, "latest.json") < 0 || fsync(dir) < 0) fault = 1;
done:
    if (fault) fprintf(stderr, "speaker-recorder: unavailable (%d)\n", errno);
    if (ft >= 0) close(ft);
    if (ff >= 0) close(ff);
    if (temp >= 0) close(temp);
    if (latest >= 0) close(latest);
    if (old >= 0) close(old);
    if (a >= 0) close(a);
    if (lock >= 0) close(lock);
    if (dir >= 0) close(dir);
    errno = original_errno;
}
#endif
