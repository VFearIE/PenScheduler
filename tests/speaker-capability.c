/* Host-only: all filesystem/ALSA/IPC access is simulated. No device or audio.
 * cc -std=gnu11 -O2 -Wall -Wextra -Werror tests/speaker-capability.c -o /tmp/speaker-capability
 */
#define SPEAKER_COMPAT117
#include "speaker-native.c"

#define MACHINE "/sys/firmware/devicetree/base/aw883x-sound"
#define CODEC "/sys/firmware/devicetree/base/i2c@ffa20000/aw883xx@34"
static void property(const char *path, const void *bytes, size_t length)
{
    unsigned int i;
    for(i=0;i<topology_file_count;i++) if(!strcmp(topology_files[i].path,path)) break;
    if(i==topology_file_count) { assert(i<32); topology_file_count++; }
    assert(length<=sizeof(topology_files[i].bytes));
    strcpy(topology_files[i].path,path); memcpy(topology_files[i].bytes,bytes,length);
    topology_files[i].length=length;
}
static void text(const char *path, const char *value)
{ property(path,value,strlen(value)+1); }
static void cell(const char *path, uint32_t value)
{
    unsigned char bytes[]={value>>24,value>>16,value>>8,value};
    property(path,bytes,sizeof(bytes));
}
static void link_to(const char *path,const char *target)
{
    unsigned int i;
    for(i=0;i<topology_link_count;i++) if(!strcmp(topology_links[i].path,path)) break;
    if(i==topology_link_count) { assert(i<16); topology_link_count++; }
    strcpy(topology_links[i].path,path); strcpy(topology_links[i].target,target);
}
static void topology(unsigned int card)
{
    char path[128];
    snprintf(path,sizeof(path),"/sys/class/sound/card%u/device/driver",card);
    link_to(path,"/sys/bus/platform/drivers/rk-multicodecs");
    snprintf(path,sizeof(path),"/sys/class/sound/card%u/device/of_node",card);
    link_to(path,MACHINE);
    text(MACHINE "/compatible","rockchip,multicodecs-card");
    text(MACHINE "/rockchip,card-name","rockchip-aw883xx");
    text(MACHINE "/status","okay");
    cell(MACHINE "/rockchip,codec",0xe1);
    link_to("/sys/bus/i2c/devices/3-0034/driver","/sys/bus/i2c/drivers/aw883xx_smartpa");
    link_to("/sys/bus/i2c/devices/3-0034/of_node",CODEC);
    cell("/sys/bus/i2c/devices/3-0034/of_node/phandle",0xe1);
    text(CODEC "/compatible","awinic,aw883xx_smartpa");
    text(CODEC "/status","okay");
    cell(CODEC "/#sound-dai-cells",0);
    cell(CODEC "/reg",0x34);
    topology_entries[0]="."; topology_entries[1]="i2c-3"; topology_entries[2]="3-0034";
    topology_entries[3]=NULL; topology_dir_available=1;
}
static void unknown(void)
{ reset("vendor,new-pen-v1"); amp(0); rk(1,"rockchippdmrk81"); topology(0); }

#ifdef SPEAKER_SCAN_BOUNDARY
static int capability_test_main(void)
#else
int main(void)
#endif
{
    assert(existing_native_tests()==0);
    struct snd_ctl_elem_id route;
    unsigned int previous;
    unknown();
    int fd=select_route(&route);
    assert(fd>=0 && route_identity.board==BOARD_AUTO_AW && !writes && !locks);
    assert(!strcmp(route_reason,"aw-topology")); mock_close(fd);
    /* Unknown board is a capability success without adding an enum/name. */
    unknown(); expected_previous=1;
    assert(run("hold")==0 && writes==2 && locks==1 && cards[0].value==1);
    assert(cards[1].value==3 && !cards[1].owner);
    unknown(); assert(run("probe")==0 && !strcmp(output,"aw-topology"));
    assert(!writes && !locks && !unlinks && !saved_exists);
    assert(handle_live==0 && handle_peak<=2 && handle_total<=16);
    unknown(); topology_link_count=0;
    assert(run("probe")==2 && !strcmp(output,"topology-machine-driver"));
    assert(!writes && !locks && !unlinks);

    /* Evidence failures on unknown boards cannot enter the shared RK route. */
    for(int fault=0;fault<30;fault++) {
        unknown();
        switch(fault) {
        case 0: topology_link_count=0; break;
        case 1: link_to("/sys/class/sound/card0/device/driver","/sys/bus/platform/drivers/simple-audio-card"); break;
        case 2: link_to("/sys/class/sound/card0/device/of_node","/tmp/aw883x-sound"); break;
        case 3: text(MACHINE "/compatible","rockchip,multicodecs-card-other"); break;
        case 4: text(MACHINE "/rockchip,card-name","speaker-and-headphone"); break;
        case 5: text(MACHINE "/status","disabled"); break;
        case 6: { unsigned char refs[8]={0,0,0,0xe1,0,0,0,0xe2}; property(MACHINE "/rockchip,codec",refs,8); break; }
        case 7: cell(MACHINE "/rockchip,codec",0); break;
        case 8: topology_dir_available=0; break;
        case 9: cell("/sys/bus/i2c/devices/3-0034/of_node/phandle",0xe2); break;
        case 10: link_to("/sys/bus/i2c/devices/3-0034/driver","/sys/bus/i2c/drivers/shared-codec"); break;
        case 11: text(CODEC "/compatible","awinic,aw883xx_unknown"); break;
        case 12: text(CODEC "/status","disabled"); break;
        case 13: cell(CODEC "/#sound-dai-cells",1); break;
        case 14: cell(CODEC "/reg",0x35); break;
        case 15: topology_entries[3]="4-0034"; cell("/sys/bus/i2c/devices/4-0034/of_node/phandle",0xe1); break;
        case 16: { unsigned char huge[257]={0}; property(MACHINE "/compatible",huge,sizeof(huge)); break; }
        case 17: property(MACHINE "/compatible","rockchip,multicodecs-card",24); break;
        case 18: link_to("/sys/bus/i2c/devices/3-0034/of_node","/tmp/aw883xx@34"); break;
        case 19: amp(2); topology(2); break;
        case 20: cards[0].extra_amp=1; break;
        case 21: cards[0].list_fault=1; break;
        case 22: cards[0].list_fault=2; break;
        case 23: cards[0].list_fault=3; break;
        case 24: topology_dir_repeat=1; break;
        case 25: topology_dir_error=1; break;
        case 26: topology_denied=MACHINE "/status"; break;
        case 27: link_to("/sys/class/sound/card0/device/driver","/tmp/rk-multicodecs"); break;
        case 28: link_to("/sys/bus/i2c/devices/3-0034/driver","/tmp/aw883xx_smartpa"); break;
        case 29: { static char too_long[257]; memset(too_long,'a',sizeof(too_long));
            memcpy(too_long,"vendor,new-pen-v1",strlen("vendor,new-pen-v1")+1);
            compatible=too_long; compatible_length=sizeof(too_long); break; }
        }
        assert(run("hold")==2 && !writes && !locks && !saved_exists);
        assert(cards[1].value==3 && !cards[1].owner);
    }
    /* Short DT reads are accumulated; absent status follows DT semantics. */
    unknown(); topology_read_chunk=1;
    assert(run("probe")==0 && !writes && !locks);
    unknown();
    for(unsigned int i=0;i<topology_file_count;i++)
        if(!strcmp(topology_files[i].path,MACHINE "/status") ||
           !strcmp(topology_files[i].path,CODEC "/status"))
            strcpy(topology_files[i].path,"/not-present");
    assert(run("probe")==0 && !writes && !locks);
    /* Known board path deliberately remains byte-for-byte v2 ABI compatible. */
    reset("rockchip,rk3562-y02-v10"); amp(0);
    assert(run("probe")==0 && !strcmp(output,"aw-legacy-reviewed"));
    topology(0); text(MACHINE "/status","disabled");
    assert(run("probe")==0 && !strcmp(output,"aw-legacy-reviewed") && !writes && !locks);
    /* Missing exact DT board identity is never auto-authorized. */
    unknown(); compatible="";
    assert(run("hold")==2 && !writes && !locks);
    unknown(); compatible_length=strlen(compatible);
    assert(run("hold")==2 && !writes && !locks);

    /* v3 snapshots store exact board AND machine/codec paths, not a hash or
     * the shared BOARD_OTHER value. Different unknown boards cannot restore. */
    unknown(); assert(select_route(&route)>=0 && save_route(1)==0);
    assert(saved_length==sizeof(struct saved_state)+sizeof(struct aw_topology));
    assert(saved_bytes[5]==3 && saved_route(&previous)==1 && previous==1);
    compatible="vendor,different-pen-v1";
    assert(run("restore")==1 && !writes && !locks && saved_exists);
    compatible="vendor,new-pen-v1";
    assert(select_route(&route)>=0 && saved_route(&previous)==1);
    route_topology.machine[sizeof(MACHINE)-2]^=1;
    assert(saved_route(&previous)==-1);
    assert(select_route(&route)>=0);
    route_topology.codec[sizeof(CODEC)-2]^=1;
    assert(saved_route(&previous)==-1);
    assert(select_route(&route)>=0);
    saved_bytes[5]=2;
    assert(run("restore")==1 && !writes && !locks && saved_exists);

    unknown(); assert(select_route(&route)>=0 && save_route(1)==0);
    size_t valid_length=saved_length;
    for(size_t n=0;n<valid_length+2;n++) if(n!=valid_length) {
        saved_length=n; assert(saved_route(&previous)==-1);
    }
    saved_length=valid_length;
    saved_bytes[sizeof(struct saved_state)-1]=0xff;
    assert(saved_route(&previous)==-1);
    /* v2 snapshots of existing supported boards stay the same size/magic. */
    reset("rockchip,rk3562-y02-v10"); amp(0);
    assert(select_route(&route)>=0 && save_route(1)==0);
    assert(saved_length==sizeof(struct saved_state) && saved_bytes[5]==2);

    /* Same first compatible but a different complete list is a new identity. */
    static const char board_a[]="vendor,new-pen-v1\0vendor,soc-a";
    static const char board_b[]="vendor,new-pen-v1\0vendor,soc-b";
    unknown(); compatible=board_a; compatible_length=sizeof(board_a);
    assert(select_route(&route)>=0 && save_route(1)==0);
    compatible=board_b; compatible_length=sizeof(board_b);
    assert(run("restore")==1 && !writes && !locks && saved_exists);

    /* Card/numid/phandle renumbering is not a physical identity change. */
    unknown(); assert(select_route(&route)>=0 && save_route(1)==0);
    memset(&cards[0],0,sizeof(cards[0])); amp(9); cards[9].numid=77; topology(9);
    cell(MACHINE "/rockchip,codec",0xa7);
    cell("/sys/bus/i2c/devices/3-0034/of_node/phandle",0xa7);
    assert(select_route(&route)>=0 && saved_route(&previous)==1);
    cards[9].value=0; expected_previous=1;
    assert(run("hold")==0 && writes==1 && cards[9].value==1 && !saved_exists);

    /* Existing hold, drift, cancellation and driver rebuild semantics also
     * apply to v3 automatic profiles, preserving both initial baselines. */
    for(unsigned int initial=0;initial<2;initial++) {
        unknown(); cards[0].value=expected_previous=initial;
        assert(run("hold")==0 && cards[0].value==initial && !saved_exists);
        assert(writes==(initial?2:1) && locks==1);
    }
    for(int fault=1;fault<=6;fault++) {
        unknown(); expected_previous=1; health_script=fault;
        int outcome=run("hold");
        if(fault>=4) assert(outcome==1 && saved_exists && cards[0].value==0 && writes==1);
        else assert(outcome==0 && !saved_exists && cards[0].value==1 &&
                    writes==(fault==1?3:2));
    }

    /* A surviving fd/lock does not bypass changed board or codec evidence. */
    unknown(); fd=select_route(&route);
    assert(maintain(fd,&route)==0 && writes==1);
    compatible="vendor,different-pen-v1";
    assert(!held_off(fd,&route) && maintain(fd,&route)<0 && writes==1);
    compatible="vendor,new-pen-v1"; text(CODEC "/status","disabled");
    assert(!held_off(fd,&route) && maintain(fd,&route)<0 && writes==1);
    /* Reopen on changed topology cannot destroy the original restore key. */
    unknown(); fd=select_route(&route); struct route_identity id=route_identity;
    struct aw_topology old=route_topology;
    compatible="vendor,different-pen-v1";
    assert(reopen_control(&route,&id)<0);
    assert(!memcmp(&old,&route_topology,sizeof(old)) && !writes && !locks);
    mock_close(fd);
    fprintf(stdout, "speaker-capability: attested unknown boards, bounded topology rejection, legacy ABI, v3 exact restoration and revalidation passed (mock only)\n");
    return 0;
}
