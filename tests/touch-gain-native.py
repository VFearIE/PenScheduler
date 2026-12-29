from pathlib import Path
import subprocess as s, tempfile
code=Path('native/touch_gain_logic.h').read_text()
with tempfile.TemporaryDirectory(dir='/tmp') as t:
 p=Path(t)
 (p/'test.c').write_text('#include <assert.h>\n#include <stdio.h>\n'+code+r'''
static double forced;
static double original(float v){return fabs(v)*.5;}
static double exceptional(float v){(void)v;return forced;}
int main(void){
 atomic_store(&touch_original,original);
 assert(atomic_load(&touch_multiplier_tenths)==29);
 const double factors[]={.1,1.,2.5,10.};
 for(unsigned f=0;f<sizeof factors/sizeof *factors;f++){
  assert(touch_set_multiplier(factors[f]));
  for(int i=-50;i<=50;i++){
   float v=i*100.f;
   atomic_store(&touch_enabled,0);
   double base=touch_scaled_distance(v);assert(base==original(v));
   atomic_store(&touch_enabled,1);
   assert(touch_scaled_distance(v)==base*factors[f]);
   atomic_store(&touch_enabled,0);assert(touch_scaled_distance(v)==base);
  }
 }
 /* All 100 UI values, strict non-step rejection, no implicit clamping. */
 for(int n=1;n<=100;n++)assert(touch_set_multiplier(n/10.));
 const double invalid[]={0.,-.1,-1.,10.1,11.,2.75,.15,NAN,INFINITY,-INFINITY,
  nextafter(.1,0.),nextafter(.1,1.),nextafter(2.5,0.),nextafter(2.5,3.),
  nextafter(10.,0.),nextafter(10.,11.)};
 assert(touch_set_multiplier(2.5));
 for(unsigned i=0;i<sizeof invalid/sizeof *invalid;i++){
  assert(!touch_set_multiplier(invalid[i]));
  assert(atomic_load(&touch_multiplier_tenths)==25);
 }
 /* Gain changes while enabled take effect immediately, signed velocities use
    the same engine input; exceptional engine distances stay exceptional. */
 atomic_store(&touch_enabled,1);
 assert(touch_set_multiplier(.1));assert(touch_scaled_distance(-1000.f)==50.);
 assert(touch_set_multiplier(10.));assert(touch_scaled_distance(1000.f)==5000.);
 assert(atomic_load(&touch_calls)==406);
 atomic_store(&touch_original,exceptional);
 forced=-3.;assert(touch_scaled_distance(1)==-3.);
 forced=INFINITY;assert(isinf(touch_scaled_distance(1)));
 forced=NAN;assert(isnan(touch_scaled_distance(1)));
 forced=DBL_MAX;assert(touch_scaled_distance(1)==DBL_MAX);
 atomic_store(&touch_enabled,0);assert(touch_scaled_distance(1)==DBL_MAX);
 puts("PASS default 2.9; 100 exact tenths; .1/1/2.5/10; signed velocity; invalid unchanged; finite clamp; exact disabled path; live updates");
}
''')
 s.run(['cc','-std=c11','-Wall','-Wextra','-Werror',str(p/'test.c'),'-lm','-o',str(p/'test')],check=True)
 s.run([str(p/'test')],check=True)
