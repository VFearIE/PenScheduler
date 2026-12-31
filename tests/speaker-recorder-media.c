/* Host media-recorder harness. Reuses the existing fully mocked ALSA harness;
 * PS_SPEAKER_RECORDER_TEST redirects ALL player logs and proc discovery to tmp. */
#define main sd_fixture_main
#include "speaker-recorder.c"
#undef main
int main(int argc, char **argv)
{
    if (argc > 1 && !strcmp(argv[1], "direct")) {
        struct sd_player p = {0};
        struct stat st = { .st_ino = 123, .st_dev = 456 };
        sd_player_line(&p, "ERROR shm_open failed", "soundplayer", &st, 0, 1);
        sd_player_line(&p, "mediaPlayerError: 0", "soundplayer", &st, 1, 1);
        assert(p.count == 0);
        sd_player_line(&p, "GST_PLAYER error from element private code: 100 errno: -1 https://PRIVATE/token", "soundplayer", &st, 2, 1);
        assert(p.count == 1 && p.errors[0].code == 100 && p.errors[0].err == -1);
        sd_player_line(&p, "snd_pcm_open error /private/ret=-77 ret: -16 errno=16 Device or resource busy", "soundplayer", &st, 3, 1);
        assert(p.errors[1].code == -16 && p.errors[1].err == 16);
        int v = 0;
        assert(sd_player_integer("{\"mediaPlayerError\":3}", "mediaPlayerError", &v) && v == 3);
        assert(sd_player_integer("{\"audioOutputErrorType\":1}", "audioOutputErrorType", &v) && v == 1);
        assert(sd_player_integer("[GST_PLAYER] Error received from element alsasink: Device or resource busy code(100)", "code", &v) && v == 100);
        sd_player_line(&p, "[GST_PLAYER] Error received from element alsasink: Device or resource busy code(100)", "miniapp", &st, 4, 0);
        assert(p.errors[p.count-1].code == 100 && !strcmp(p.errors[p.count-1].message,"device-busy"));
        sd_player_line(&p, "onError code=100", "miniapp", &st, 5, 0);
        assert(p.errors[p.count-1].code == 100 && !strcmp(p.errors[p.count-1].category,"video-error-event"));
        assert(!sd_player_integer("code=2147483648", "code", &v));
        assert(!sd_player_integer("code=-2147483649", "code", &v));
        assert(!sd_player_integer("code=13PRIVATE", "code", &v));
        assert(!sd_player_integer("/code=13", "code", &v));
        assert(sd_player_integer("code=-2147483648", "code", &v) && v == INT_MIN);
        assert(sd_player_logname("DictPen_20261231_112233.log"));
        assert(!sd_player_logname("DictPen_20261231_112233.log.extra"));
        assert(!sd_player_logname("../DictPen_20261231_112233.log"));
        assert(!sd_player_logname("DictPen_2026123x_112233.log"));
        for (unsigned int i = 0; i < 20; i++) sd_player_line(&p, "av_read_frame error ret=-5", "miniapp", &st, i, 1);
        assert(p.count == 8 && p.errors[0].offset == 12 && p.errors[7].offset == 19);
        return 0;
    }
    if (argc > 1 && !strcmp(argv[1], "append")) {
        errno = EBUSY; sd_record("health", "fixture", -1, NULL, 0, "fixture", 0);
        FILE *f = fopen(FIXTURE "/playerlogs/SoundPlayer.log", "a"); assert(f);
        assert(fputs("av_read_frame error ret=-5 Input/output error\n", f) >= 0); fclose(f);
        errno = EBUSY; sd_record("health", "fixture", -1, NULL, 0, "fixture", 0);
        assert(errno == EBUSY); return 0;
    }
    return sd_fixture_main(argc, argv);
}
