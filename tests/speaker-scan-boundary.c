/* Audit regressions use the production route and the existing inert fixture.
 * cc -std=gnu11 -O2 -Wall -Wextra -Werror tests/speaker-scan-boundary.c -o /tmp/speaker-scan-boundary
 */
#define main capability_test_main
/* speaker-native.c undefines main while embedding route.c, so explicitly
 * rename the capability entry point below with its supported test switch. */
#undef main
#define SPEAKER_SCAN_BOUNDARY
#include "speaker-capability.c"

static void assert_rejected(const char *reason)
{
    assert(run("probe")==2);
    assert(!strcmp(route_reason,reason));
    assert(!writes && !locks && !unlinks && !saved_exists && handle_live==0);
    assert(cards[1].value==3 && !cards[1].owner);
}

int main(void)
{
    assert(capability_test_main()==0);
    struct snd_ctl_elem_id route;
    static const char second[]="/sys/bus/i2c/devices/4-0034/of_node/phandle";
    const int errors[]={EACCES,EIO};
    for(unsigned int e=0;e<sizeof(errors)/sizeof(errors[0]);e++) {
        /* A second matching codec unreadable at open OR read invalidates
         * uniqueness; treating it as a non-match hid the audit failure. */
        unknown(); topology_entries[3]="4-0034"; cell(second,0xe1);
        topology_denied=second; topology_open_errno=errors[e];
        assert_rejected("topology-codec-phandle-read");
        unknown(); topology_entries[3]="4-0034"; cell(second,0xe1);
        topology_read_failed=second; topology_read_errno=errors[e];
        assert_rejected("topology-codec-phandle-read");
        for(unsigned int position=0;position<2;position++) {
            unsigned int index=position?2:0;
            unknown(); rk(1,"rk817sairk81");
            if(position) { amp(2); topology(2); }
            cards[index].open_error=errors[e];
            assert_rejected("card-open-incomplete");
            unknown(); rk(1,"rk817sairk81");
            if(position) { amp(2); topology(2); }
            cards[index].info_error=errors[e];
            assert_rejected("card-info-incomplete");
        }
    }
    const int gone_errors[]={ENODEV,ENXIO,EBUSY};
    for(unsigned int e=0;e<sizeof(gone_errors)/sizeof(gone_errors[0]);e++) {
        unknown(); rk(1,"rk817sairk81"); cards[0].open_error=gone_errors[e];
        assert_rejected("card-open-incomplete");
    }
    /* Unidentified non-AW and apparently absent nodes can also hide an AW. */
    unknown(); rk(1,"rk817sairk81"); cards[7].open_error=EACCES;
    assert_rejected("card-open-incomplete");
    unknown(); rk(2,"other-sairk81"); cards[2].info_error=EIO;
    assert_rejected("card-info-incomplete");

    const size_t invalid_lengths[]={0,1,3,5,257};
    for(unsigned int i=0;i<sizeof(invalid_lengths)/sizeof(invalid_lengths[0]);i++) {
        unknown(); topology_entries[3]="4-0034";
        unsigned char bytes[257]={0,0,0,0xe1};
        property(second,bytes,invalid_lengths[i]);
        assert_rejected("topology-codec-phandle-invalid");
    }
    unknown(); topology_entries[3]="4-0034"; cell(second,0);
    assert_rejected("topology-codec-phandle-invalid");
    /* Ordinary non-DT I2C devices lack phandle; other valid phandles differ.
     * Both are safe exclusions and must not block compatible hardware. */
    unknown(); topology_entries[3]="4-0034";
    assert(run("probe")==0 && !strcmp(route_reason,"aw-topology") && handle_live==0);
    unknown(); topology_entries[3]="4-0034"; cell(second,0xe2);
    assert(run("probe")==0 && !writes && !locks && handle_live==0);
    /* Many ordinary ENOENT sound nodes don't imply an incomplete scan. */
    unknown(); assert(run("probe")==0 && !strcmp(route_reason,"aw-topology"));
    reset("vendor,rk817-only"); rk(7,"other-sairk81");
    assert(run("probe")==0 && !strcmp(route_reason,"rk817-legacy") && !writes && !locks);
    reset("vendor,no-sound");
    assert(run("probe")==2 && !strcmp(route_reason,"no-independent-aw") && !writes && !locks);

    /* Space is authorized by the generic path, not enum 5's product string. */
    static const char space[]="rockchip,rk3562-y03-v10\0rockchip,rk3562";
    unknown(); compatible=space; compatible_length=sizeof(space);
    assert(select_route(&route)>=0 && route_identity.board==BOARD_AUTO_AW);
    assert(!strcmp(route_reason,"aw-topology") && save_route(1)==0 && saved_bytes[5]==3);
    unknown(); compatible=space; compatible_length=sizeof(space);
    text(MACHINE "/status","disabled"); assert_rejected("topology-machine-status");
    unknown(); compatible=space; compatible_length=sizeof(space);
    topology_link_count=0; assert_rejected("topology-machine-driver");
    for(unsigned int path=0;path<11;path++) {
        unknown(); compatible=space; compatible_length=sizeof(space);
        cards[1].value=path; expected_previous=1;
        assert(run("hold")==0 && writes==2 && locks==1 && cards[0].value==1);
        assert(cards[1].value==path && !cards[1].owner && !saved_exists);
    }
    /* Reserved enum5 does not authorize or silently migrate old snapshots. */
    unknown(); compatible=space; compatible_length=sizeof(space);
    assert(select_route(&route)>=0 && save_route(1)==0);
    struct saved_state legacy={0}; memcpy(legacy.magic,saved_magic,sizeof(saved_magic));
    legacy.identity=route_identity; legacy.identity.board=BOARD_SPACE_ONE; legacy.previous=1;
    memcpy(saved_bytes,&legacy,sizeof(legacy)); saved_length=sizeof(legacy);
    assert(run("restore")==1 && !writes && !locks && saved_exists);

    static const char padded[]="vendor,new-pen-v1\0vendor,soc-a\0";
    unknown(); compatible=padded; compatible_length=sizeof(padded);
    assert_rejected("board-identity-missing");
    fprintf(stdout,"speaker-scan-boundary: all audit regressions reject incomplete identity; ordinary ENOENT, RK817 legacy and Space generic capability pass (mock only)\n");
    return 0;
}
