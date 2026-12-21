/* Stock changes timer values at runtime. Keep all commands and other bytes.
 * Timer magnitudes/offsets are not a device identity or capability check. */
#ifndef PS_INPUT_CONFIG_MATCH_H
#define PS_INPUT_CONFIG_MATCH_H
#include <stddef.h>
#include <string.h>
static int idle_number(const unsigned char *p,size_t n,size_t *digits){
 size_t i=0;unsigned long long value=0;
 while(i<n&&p[i]>='0'&&p[i]<='9'){
  unsigned int digit=p[i]-'0';if(value>(2147483647ULL-digit)/10)return 0;
  value=value*10+digit;i++;
 }
 if(!i||i+3>n||memcmp(p+i,"s =",3))return 0;
 *digits=i;return 1;
}
static int stock_idle_config_matches(const unsigned char *current,size_t cn,const unsigned char *reference,size_t rn){
 if(!current||!reference)return 0;
 /* Preserve every previously accepted exact configuration. */
 if(cn==rn&&!memcmp(current,reference,rn))return 1;
 size_t c=0,r=0;int idle=0,timers=0;
 while(c<cn&&r<rn){
  size_t ce=c,re=r;while(ce<cn&&current[ce]!='\n')ce++;while(re<rn&&reference[re]!='\n')re++;
  size_t cl=ce-c,rl=re-r,cd=0,rd=0;
  if((ce<cn)!=(re<rn))return 0;
  if(rl&&reference[r]=='[')idle=rl==6&&!memcmp(reference+r,"[Idle]",6);
  if(idle&&idle_number(reference+r,rl,&rd)){
   if(!idle_number(current+c,cl,&cd)||cl-cd!=rl-rd||memcmp(current+c+cd,reference+r+rd,rl-rd))return 0;
   timers++;
  }else if(cl!=rl||memcmp(current+c,reference+r,rl))return 0;
  c=ce+(ce<cn);r=re+(re<rn);
 }
 return c==cn&&r==rn&&timers>0;
}
#endif
