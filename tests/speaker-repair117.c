#define SPEAKER_COMPAT117
#include "speaker-native.c"
int main(void){
 assert(existing_native_tests()==0);
 struct snd_ctl_elem_id route;unsigned int previous;
 reset("rockchip,rk3562-y02-v10");amp(1);rk(0,"rockchiprk817co");
 int fd=select_route(&route);assert(fd>=0&&save_route(1)==0);struct route_identity identity=route_identity;
 assert(maintain(fd,&route)==0);int initial=writes;assert(cards[1].value==0);
 int same=repair_control(fd,&route,&identity);assert(same==fd&&writes==initial);
 cards[1].value=1;fd=repair_control(fd,&route,&identity);assert(fd>=0&&cards[1].value==0&&writes==initial+1);
 assert(saved_route(&previous)==1&&previous==1&&cards[0].value==3&&!cards[0].owner);
 cards[1].owner=0;assert(repair_control(fd,&route,&identity)==fd&&cards[1].value==0);
 int rival=alloc_handle(2);cards[1].owner=rival;int before=writes;
 assert(repair_control(fd,&route,&identity)<0&&writes==before&&cards[1].owner==rival&&saved_exists);mock_close(rival);
 reset("rockchip,rk3562-y02-v10");amp(1);fd=select_route(&route);assert(save_route(1)==0);identity=route_identity;assert(maintain(fd,&route)==0);strcpy(cards[1].control,"Unexpected Speaker");before=writes;
 assert(repair_control(fd,&route,&identity)<0&&writes==before&&saved_exists);
 reset("rockchip,rk3562-y02-v10");amp(1);fd=select_route(&route);assert(save_route(1)==0);identity=route_identity;assert(maintain(fd,&route)==0);cards[1].value=1;fail_write=1;before=writes;
 assert(repair_control(fd,&route,&identity)<0&&writes==before+2&&cards[1].value==1&&saved_exists);
 reset("rockchip,rk3562-y02-v10");amp(1);assert(run("repair")==1&&!writes&&!locks);
 assert(select_route(&route)>=0&&save_route(1)==0);assert(run("repair")==1&&!writes&&!locks&&saved_exists);
 request_live=1;status_reply='1';assert(run("repair")==0&&!strcmp(output,"blocked")&&!writes&&!locks&&saved_exists);
 status_reply='2';assert(run("repair")==1&&!writes&&!locks&&saved_exists);
 fprintf(stdout,"PASS off-only repair retains baseline/shared routes, no redundant OFF, rejects foreign lock/identity/write failures; no baseline or responder cannot repair; status remains read-only\n");
 return 0;
}
