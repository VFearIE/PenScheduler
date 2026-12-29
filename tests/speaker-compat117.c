/* Host-only compatibility regression: every ALSA/IPC syscall is mocked by
 * speaker-native.c. No device is opened, no playback or recording occurs.
 * cc -std=gnu11 -Wall -Wextra -Werror tests/speaker-compat117.c -o /tmp/speaker-compat117
 */
#define SPEAKER_COMPAT117
#include "speaker-native.c"

int main(void)
{
    assert(existing_native_tests() == 0);
    const char *const boards[] = {
        "rockchip,rk3562-y02-v10", "rockchip,rk3566-almond-v2",
        "rockchip,rk3562-y02-1-v10"
    };
    struct snd_ctl_elem_id route;
    unsigned int previous;
    for (unsigned int b = 0; b < sizeof(boards) / sizeof(boards[0]); b++) {
        /* A restarted holder must retain its original Enable baseline while
         * performing no new Disable write. Only explicit restore writes Enable.
         * Exercise both an ordinary rejoin and loss/rebuild of lock or driver. */
        for (int fault = 0; fault <= 3; fault++) {
            if (fault == 1) continue; /* Firmware Enable drift tested below. */
            reset(boards[b]); amp(1); rk(0, "rockchiprk817co");
            assert(select_route(&route) >= 0 && save_route(1) == 0);
            cards[1].value = 0; expected_previous = 1; health_script = fault;
            assert(run("hold") == 0);
            assert(writes == 1 && cards[1].value == 1 && !saved_exists);
            assert(locks == (fault ? 2 : 1) && rival_denied == 2);
            assert(cards[0].value == 3 && !cards[0].owner);
            assert(answers[0] == '1' && answers[1] == '1');
        }
        /* Readback and ownership, not a stale zero, certify effective mute. */
        reset(boards[b]); amp(1);
        cards[1].value = 0;
        int fd = select_route(&route);
        assert(fd >= 0 && !held_off(fd, &route));
        assert(maintain(fd, &route) == 0 && locks == 1 && !writes);
        assert(held_off(fd, &route));
        assert(maintain(fd, &route) == 0 && locks == 1 && !writes);
        cards[1].value = 1;
        assert(!held_off(fd, &route) && !writes);
        assert(maintain(fd, &route) == 0 && writes == 1 && cards[1].value == 0);
        assert(held_off(fd, &route));
        assert(save_route(1) == 0 && saved_route(&previous) == 1 && previous == 1);
        /* A newly competing owner cannot be bypassed, even when value is zero. */
        int rival = alloc_handle(2);
        cards[1].owner = rival;
        assert(!held_off(fd, &route));
        assert(maintain(fd, &route) < 0 && writes == 1 && cards[1].value == 0);
        assert(saved_route(&previous) == 1 && previous == 1);
        mock_close(rival); mock_close(fd);
        /* HP, BT and combined RK817 paths stay independent on AW profiles. */
        const unsigned int paths[] = {3, 4, 5, 6, 8, 9, 10};
        for (unsigned int p = 0; p < sizeof(paths) / sizeof(paths[0]); p++) {
            reset(boards[b]); amp(1); rk(0, "ff800000sairk81");
            cards[0].value = paths[p]; expected_previous = 1;
            assert(run("hold") == 0);
            assert(cards[0].value == paths[p] && !cards[0].owner);
            assert(writes == 2 && locks == 1);
        }
    }
    /* Space's complete topology and all shared-path values are exercised by
     * speaker-capability.c; no product-name exception is allowed here. */
    fprintf(stdout, "speaker-compat117: rejoin writes, drift, lock ownership and HP/BT isolation passed (mock only)\n");
    return 0;
}
