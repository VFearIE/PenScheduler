#include <assert.h>
#include <stdio.h>
#include "../native/pen_tip_wake_logic.h"
static struct pen_wake_logic w;
static void fresh(void){memset(&w,0,sizeof w);w.screen=-1;pen_wake_screen(&w,0);}
static int event(int n,int k,int v,int ms){return pen_wake_event(&w,1,n,k,v,ms);}
static int cycle(int start,int end){assert(!event(0,134,1,start));return event(0,134,0,end);}
int main(void){
 fresh();assert(!cycle(0,50));assert(!cycle(100,150));assert(cycle(200,250));assert(w.bypass);
 assert(!cycle(300,350));pen_wake_screen(&w,0);assert(w.bypass);
 pen_wake_screen(&w,-1);pen_wake_screen(&w,0);assert(w.bypass);
 pen_wake_screen(&w,1);assert(!w.bypass);pen_wake_screen(&w,0);
 assert(!cycle(1000,1100));assert(!cycle(1200,1300));assert(cycle(1400,1500));
 puts("PASS complete triple, stale-off bypass, unknown bypass, confirmed-on and second-off reset");
 fresh();assert(!cycle(0,100));assert(!cycle(200,300));assert(!event(0,134,1,400));
 assert(!event(0,134,2,500));assert(!event(0,134,2,600));assert(!w.bypass);
 assert(event(0,134,0,700));
 fresh();for(int i=0;i<10;i++)assert(!event(0,134,0,i));
 assert(!event(0,134,2,20));assert(!event(0,134,0,30));assert(!w.count);
 puts("PASS incomplete hold, autorepeat, orphan releases ignored");
 fresh();assert(!cycle(0,10));assert(!cycle(1000,1010));assert(!cycle(2000,2001));assert(!w.bypass);
 fresh();assert(!cycle(0,10));assert(!cycle(1000,1010));assert(cycle(1990,2000));
 fresh();assert(!cycle(0,10));assert(!cycle(100,110));assert(!cycle(200,2001));
 assert(!cycle(2100,2200));assert(!cycle(2300,2400));assert(cycle(2500,2600));
 puts("PASS slow triple, exact 2s boundary, third release deadline, rolling window");
 fresh();
 for(int t=0;t<3;t++){
  int ms=t*100;
  assert(!event(0,134,1,ms));assert(!event(0,134,1,ms+1));
  assert(!event(0,183,1,ms+2));assert(!event(1,184,1,ms+3));
  assert(!event(0,134,0,ms+10));assert(!event(0,183,0,ms+11));
  assert(event(1,184,0,ms+12)==(t==2));
 }
 puts("PASS overlapping keycodes/nodes count once per complete physical session");
 for(int sc=-1;sc<=1;sc++){
  fresh();pen_wake_screen(&w,sc);
  for(int t=0;t<3;t++){assert(!pen_wake_event(&w,0,0,134,1,t*100));assert(!pen_wake_event(&w,0,0,134,0,t*100+1));}
  assert(!w.count&&!w.bypass);
  if(sc!=0){assert(!cycle(0,10));assert(!cycle(20,30));assert(!cycle(40,50));assert(!w.count);}
 }
 fresh();assert(!cycle(0,10));assert(!cycle(20,30));pen_wake_screen(&w,1);pen_wake_screen(&w,0);assert(!cycle(40,50));assert(w.count==1);
 fresh();w.down[0]=1;assert(!event(0,134,0,10));assert(!w.count);
 fresh();assert(!event(0,999,1,0));
 puts("PASS on/unknown/unprotected never count, episode reset, pre-existing hold ignored");
 return 0;
}
