#ifndef PEN_SPEAKER_TOPOLOGY_H
#define PEN_SPEAKER_TOPOLOGY_H
#include <dirent.h>
#include <limits.h>
#include <stdlib.h>

/* No DT compiler, subprocess, register, calibration or PCM access. Fixed-size
 * properties and at most 512 I2C directory entries bound discovery work. */
#define AW_DT_BYTES 256
struct aw_topology {
    /* Full root compatible list, including NUL separators, is an exact key. */
    char board[AW_DT_BYTES];
    char machine[AW_DT_BYTES];
    char codec[AW_DT_BYTES];
};

/* -1 unavailable, -2 malformed/too long, otherwise exact byte count. */
static ssize_t aw_property(const char *path, void *bytes, size_t capacity)
{
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    unsigned char data[AW_DT_BYTES + 1];
    size_t used = 0;
    while (used < sizeof(data)) {
        ssize_t n = read(fd, data + used, sizeof(data) - used);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) { int error = errno; close(fd); errno = error; return -1; }
        if (!n) break;
        used += (size_t)n;
    }
    close(fd);
    if (used > capacity) return -2;
    memcpy(bytes, data, used);
    return (ssize_t)used;
}

static int aw_string_is(const unsigned char *value, ssize_t n, const char *text)
{
    return n == (ssize_t)strlen(text) + 1 && !memcmp(value, text, (size_t)n);
}

static uint32_t aw_be32(const unsigned char *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
        ((uint32_t)p[2] << 8) | p[3];
}

static int aw_dt_node(const char *link, char node[AW_DT_BYTES])
{
    char resolved[PATH_MAX];
    static const char root[] = "/sys/firmware/devicetree/base/";
    if (!realpath(link, resolved)) return 0;
    if (strncmp(resolved, root, sizeof(root) - 1) ||
        strlen(resolved) >= AW_DT_BYTES) return -1;
    strcpy(node, resolved);
    return 1;
}

static int aw_driver(const char *link, const char *driver)
{
    char resolved[PATH_MAX];
    if (!realpath(link, resolved)) return 0;
    const char *name = strrchr(resolved, '/');
    char expected[PATH_MAX];
    const char *bus = !strcmp(driver, "rk-multicodecs") ? "platform" : "i2c";
    snprintf(expected, sizeof(expected), "/sys/bus/%s/drivers/%s", bus, driver);
    return name && !strcmp(resolved, expected) ? 1 : -1;
}

static int aw_enabled(const char *node)
{
    char path[AW_DT_BYTES + 32]; unsigned char value[AW_DT_BYTES];
    snprintf(path, sizeof(path), "%s/status", node);
    ssize_t n = aw_property(path, value, sizeof(value));
    /* DT specifies an absent status as available, never an unreadable status. */
    if (n == -1) return errno == ENOENT ? 1 : 0;
    return aw_string_is(value, n, "okay") || aw_string_is(value, n, "ok") ? 1 : -1;
}

/* 1 attested, 0 evidence unavailable (legacy known profiles only), -1
 * contradictory or malformed evidence. Reason strings are safe diagnostics. */
static int aw_attest(unsigned int card, struct aw_topology *result,
                     const char **reason)
{
    char path[AW_DT_BYTES + 64]; unsigned char value[AW_DT_BYTES];
    struct aw_topology candidate = {0};
    int checked;
#define AW_CHECK(call, why) do { checked = (call); if (checked != 1) { \
    *reason = (why); return checked; } } while (0)
#define AW_PROP(suffix, expected, why) do { \
    snprintf(path, sizeof(path), "%s/%s", candidate.machine, (suffix)); \
    ssize_t count = aw_property(path, value, sizeof(value)); \
    if (count == -1) { *reason = (why); return 0; } \
    if (!aw_string_is(value, count, (expected))) { *reason = (why); return -1; } \
} while (0)
    snprintf(path, sizeof(path), "/sys/class/sound/card%u/device/driver", card);
    AW_CHECK(aw_driver(path, "rk-multicodecs"), "topology-machine-driver");
    snprintf(path, sizeof(path), "/sys/class/sound/card%u/device/of_node", card);
    AW_CHECK(aw_dt_node(path, candidate.machine), "topology-machine-node");
    AW_PROP("compatible", "rockchip,multicodecs-card", "topology-machine-compatible");
    AW_PROP("rockchip,card-name", "rockchip-aw883xx", "topology-machine-card-name");
    AW_CHECK(aw_enabled(candidate.machine), "topology-machine-status");
    snprintf(path, sizeof(path), "%s/rockchip,codec", candidate.machine);
    ssize_t n = aw_property(path, value, sizeof(value));
    if (n == -1) { *reason = "topology-codec-reference"; return 0; }
    if (n != 4 || !aw_be32(value)) { *reason = "topology-codec-reference"; return -1; }
    uint32_t phandle = aw_be32(value);
    DIR *directory = opendir("/sys/bus/i2c/devices");
    if (!directory) { *reason = "topology-i2c-unavailable"; return 0; }
    unsigned int entries = 0, matches = 0;
    int valid = 1;
    const char *failure = "topology-codec-unbound";
    struct dirent *entry;
    errno = 0;
    while ((entry = readdir(directory))) {
        if (++entries > 512) { failure = "topology-i2c-limit"; valid = -1; break; }
        const char *name = entry->d_name;
        unsigned int bus, address; int end = 0;
        if (sscanf(name, "%u-%4x%n", &bus, &address, &end) != 2 || name[end] ||
            address > 0x7f || strlen(name) > 24) continue;
        /* The formatted round-trip excludes signs, slashes and short addresses. */
        char canonical[32];
        snprintf(canonical, sizeof(canonical), "%u-%04x", bus, address);
        if (strcmp(name, canonical)) continue;
        snprintf(path, sizeof(path), "/sys/bus/i2c/devices/%s/of_node/phandle", canonical);
        n = aw_property(path, value, sizeof(value));
        if (n == -1 && errno == ENOENT) { errno = 0; continue; }
        /* A missing phandle cannot be referenced by this machine card. Other
         * failures leave identity unknown, so uniqueness is not established. */
        if (n == -1) { failure = "topology-codec-phandle-read"; valid = -1; break; }
        if (n != 4 || !aw_be32(value)) {
            failure = "topology-codec-phandle-invalid"; valid = -1; break;
        }
        if (aw_be32(value) != phandle) { errno = 0; continue; }
        if (++matches > 1) { failure = "topology-codec-ambiguous"; valid = -1; break; }
        snprintf(path, sizeof(path), "/sys/bus/i2c/devices/%s/driver", canonical);
        checked = aw_driver(path, "aw883xx_smartpa");
        if (checked != 1) { failure = "topology-codec-driver"; valid = checked; break; }
        snprintf(path, sizeof(path), "/sys/bus/i2c/devices/%s/of_node", canonical);
        checked = aw_dt_node(path, candidate.codec);
        if (checked != 1) { failure = "topology-codec-node"; valid = checked; break; }
        snprintf(path, sizeof(path), "%s/compatible", candidate.codec);
        n = aw_property(path, value, sizeof(value));
        if (!aw_string_is(value, n, "awinic,aw883xx_smartpa")) {
            failure = "topology-codec-compatible"; valid = n == -1 ? 0 : -1; break;
        }
        checked = aw_enabled(candidate.codec);
        if (checked != 1) { failure = "topology-codec-status"; valid = checked; break; }
        snprintf(path, sizeof(path), "%s/#sound-dai-cells", candidate.codec);
        n = aw_property(path, value, sizeof(value));
        if (n != 4 || aw_be32(value)) {
            failure = "topology-codec-dai-cells"; valid = n == -1 ? 0 : -1; break;
        }
        snprintf(path, sizeof(path), "%s/reg", candidate.codec);
        n = aw_property(path, value, sizeof(value));
        if (n != 4 || aw_be32(value) != address) {
            failure = "topology-codec-address"; valid = n == -1 ? 0 : -1; break;
        }
        errno = 0;
    }
    int directory_error = errno;
    closedir(directory);
    if (valid != 1) { *reason = failure; return valid; }
    if (directory_error) { *reason = "topology-i2c-read"; return 0; }
    if (matches != 1) { *reason = failure; return -1; }
    *result = candidate;
    *reason = "aw-topology";
    return 1;
#undef AW_CHECK
#undef AW_PROP
}
#endif
