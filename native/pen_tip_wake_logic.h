#ifndef PEN_TIP_WAKE_LOGIC_H
#define PEN_TIP_WAKE_LOGIC_H
#include <stdint.h>
#include <string.h>

#define PEN_WAKE_NODES 128
#define PEN_WAKE_WINDOW_MS 2000
struct pen_wake_logic {
    unsigned char down[PEN_WAKE_NODES];
    int screen, bypass, active, count;
    int64_t began, starts[3];
};
static inline void pen_wake_reset(struct pen_wake_logic *w) {
    memset(w->down, 0, sizeof w->down);
    w->active = w->count = 0;
}
static inline void pen_wake_screen(struct pen_wake_logic *w, int screen) {
    if (screen != w->screen || screen != 0) pen_wake_reset(w);
    w->screen = screen;
    if (screen == 1) w->bypass = 0;
}
static inline int pen_wake_any(const struct pen_wake_logic *w) {
    for (int i = 0; i < PEN_WAKE_NODES; ++i) if (w->down[i]) return 1;
    return 0;
}
/* Call only for grabbed nodes, with monotonically ordered event timestamps.
 * Seed down[] with EVIOCGKEY at grab: a pre-existing hold is not a new press. */
static inline int pen_wake_event(struct pen_wake_logic *w, int protected,
                                int node, int code, int value, int64_t ms) {
    if (!protected || w->screen != 0 || w->bypass) {
        pen_wake_reset(w);
        return 0;
    }
    int bit = code == 134 ? 1 : code == 183 ? 2 : code == 184 ? 4 : 0;
    if (node < 0 || node >= PEN_WAKE_NODES || !bit || (value != 0 && value != 1)) return 0;
    int was = pen_wake_any(w);
    if (value) w->down[node] |= bit;
    else w->down[node] &= (unsigned char)~bit;
    int down = pen_wake_any(w);
    if (!was && down) { w->active = 1; w->began = ms; }
    if (!was || down || !w->active) return 0;
    w->active = 0;
    if (w->count == 3) {
        w->starts[0] = w->starts[1]; w->starts[1] = w->starts[2]; w->count = 2;
    }
    w->starts[w->count++] = w->began;
    if (w->count != 3 || ms < w->starts[0] || ms - w->starts[0] > PEN_WAKE_WINDOW_MS) return 0;
    w->bypass = 1;
    pen_wake_reset(w);
    return 1;
}
#endif
