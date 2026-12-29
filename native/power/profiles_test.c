/* Pure identity boundary tests: no device access or power mutations. */
#include "profiles.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int count;
static void check(const char *name,int ok){
 if(!ok){fprintf(stderr,"FAIL %s\n",name);exit(1);}
 count++;printf("PASS %s\n",name);
}
#define ID(s) (const unsigned char *)(s),sizeof(s)-1
int main(void){
 check("append-only profile count",stock_profile_count==4);
 check("X7 retains saved index 0",stock_profile_match(ID("rockchip,rk3562-y02-v10\0rockchip,rk3562\0"))==0);
 check("P5 retains saved index 1",stock_profile_match(ID("rockchip,rk3566-almond-v2\0rockchip,rk3566\0"))==1);
 check("longlife appends saved index 2",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0rockchip,rk3562\0"))==2);
 check("longlife output is supported",!strcmp(stock_profile_name(2),"RK3562_Y02-1_V0"));
 check("negative saved index rejected",!strcmp(stock_profile_name(-1),"unsupported"));
 check("out of range saved index rejected",!strcmp(stock_profile_name((int)stock_profile_count),"unsupported"));
 check("same board wrong SoC rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0rockchip,rk3566\0"))==-1);
 check("same SoC other firmware board rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v11\0rockchip,rk3562\0"))==-1);
 check("Y02-1 generic board rejected",stock_profile_match(ID("rockchip,rk3562-y02-1\0rockchip,rk3562\0"))==-1);
 check("board-only identity rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0"))==-1);
 check("SoC-only identity rejected",stock_profile_match(ID("rockchip,rk3562\0"))==-1);
 check("compatible order must match",stock_profile_match(ID("rockchip,rk3562\0rockchip,rk3562-y02-1-v10\0"))==-1);
 check("extra compatible rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0rockchip,rk3562\0vendor,extra\0"))==-1);
 check("missing final NUL rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0rockchip,rk3562"))==-1);
 check("extra final NUL rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10\0rockchip,rk3562\0\0"))==-1);
 check("unterminated board rejected",stock_profile_match(ID("rockchip,rk3562-y02-1-v10"))==-1);
 check("Space One appends saved index 3",stock_profile_match(ID("rockchip,rk3562-y03-v10\0rockchip,rk3562\0"))==3);
 check("Space One output is supported",!strcmp(stock_profile_name(3),"RK3562_Y03_V0"));
 check("Space One wrong SoC rejected",stock_profile_match(ID("rockchip,rk3562-y03-v10\0rockchip,rk3566\0"))==-1);
 check("Space One other firmware rejected",stock_profile_match(ID("rockchip,rk3562-y03-v11\0rockchip,rk3562\0"))==-1);
 check("Space One generic board rejected",stock_profile_match(ID("rockchip,rk3562-y03\0rockchip,rk3562\0"))==-1);
 check("Space One board-only rejected",stock_profile_match(ID("rockchip,rk3562-y03-v10\0"))==-1);
 check("Space One reordered identity rejected",stock_profile_match(ID("rockchip,rk3562\0rockchip,rk3562-y03-v10\0"))==-1);
 check("Space One extra compatible rejected",stock_profile_match(ID("rockchip,rk3562-y03-v10\0rockchip,rk3562\0vendor,extra\0"))==-1);
 check("Space One missing final NUL rejected",stock_profile_match(ID("rockchip,rk3562-y03-v10\0rockchip,rk3562"))==-1);
 check("Space One extra final NUL rejected",stock_profile_match(ID("rockchip,rk3562-y03-v10\0rockchip,rk3562\0\0"))==-1);
 check("empty identity rejected",stock_profile_match((const unsigned char *)"",0)==-1);
 check("NULL identity rejected",stock_profile_match(NULL,8)==-1);
 printf("{\"profile_passed\":%d,\"failed\":0}\n",count);
 return 0;
}
