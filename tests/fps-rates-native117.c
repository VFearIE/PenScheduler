#include <assert.h>
#include "../native/fpsctl_rates117.c"
int main(void){
 int allowed[]={10,20,30,40,45,48,50,60};
 for(int i=-1;i<243;i++){
  int expected=0;for(unsigned k=0;k<sizeof(allowed)/sizeof(allowed[0]);k++)if(i==allowed[k])expected=1;
  assert(valid_level(i)==expected);
 }
 puts("PASS actual native C rate validator: six new rates + legacy45/48; all other -1..242 rejected");
 return 0;
}
