"""Real JS-entrypoint regression; ELF semantics tested by touch-layout117.py."""
from pathlib import Path
import subprocess, tempfile
root=Path(__file__).resolve().parents[1]
source=(root/'native/touch_gain.c').read_text()
assert 'touch_profiles' not in source
assert 'p5_resolver' not in source
assert 'touch_lazy_ready' in source
# Execute production setMultiplier/enable/disable with only capability/caller
# discovery stubbed. This verifies the real QuickJS numeric tag gate, JSON,
# live slot ownership, foreign-owner refusal, and repeated disable behavior.
body=source.replace('static int reviewed(void){','static int reviewed_real(void){').replace('static int caller(JSContext*c){','static int caller_real(JSContext*c){')
body=body.replace('#include "vendor/quickjs.h"','#include "vendor/quickjs.h"\nstatic int reviewed(void);\nstatic int caller(JSContext*);')
# Discovery is mocked in this JS API fixture; file-backed protection is
# exercised separately by touch-slot-protection117.py.
body=body.replace('#include "touch_slot_write.h"', '#include <sys/mman.h>\nstatic int repairs,repair_failure;static int touch_slot_repair(const char*p){(void)p;repairs++;if(repair_failure)return 0;touch_pending.active=0;return 1;}\nstatic int touch_slot_protection(const void*p,const char*e,int*m){(void)p;(void)e;*m=PROT_READ|PROT_WRITE;return 1;}\nstatic int touch_slot_exchange(_Atomic(uintptr_t)*p,uintptr_t*e,uintptr_t v){return atomic_compare_exchange_strong(p,e,v);}')
harness=r'''
#include <assert.h>
#include <stdlib.h>
static char result[512];
static int allowed=1;
static double original(float v){return fabs(v)*.5;}
static double foreign(float v){return v;}
static int reviewed(void){touch_available=1;uintptr_t current=atomic_load(touch_slot);if(current!=(uintptr_t)touch_original&&current!=(uintptr_t)touch_shared->callback){touch_error="foreign-distance-owner";return 0;}touch_error="ready";return 1;}
static int caller(JSContext*c){(void)c;if(!allowed)touch_error="wrong-caller";return allowed;}
JSValue JS_NewStringLen(JSContext*c,const char*s,size_t n){(void)c;assert(n<sizeof result);memcpy(result,s,n);result[n]=0;return JS_UNDEFINED;}
JSValue JS_NewString(JSContext*c,const char*s){return JS_NewStringLen(c,s,strlen(s));}
int JS_ToFloat64(JSContext*c,double*out,JSValueConst v){(void)c;*out=JS_VALUE_GET_TAG(v)==JS_TAG_INT?JS_VALUE_GET_INT(v):JS_VALUE_GET_FLOAT64(v);return 0;}
static void set(double v,int ok){JSValue arg=__JS_NewFloat64(NULL,v);set_multiplier(NULL,JS_UNDEFINED,1,&arg);assert(strstr(result,ok?"\"ok\":true":"\"ok\":false"));}
int main(void){
 _Atomic(uintptr_t) slot=(uintptr_t)original;
 touch_shared->callback=touch_scaled_distance;touch_slot=&slot;touch_pinned=1;atomic_store(&touch_original,original);
 set(.1,1);assert(strstr(result,"\"multiplier\":0.1"));
 enable(NULL,JS_UNDEFINED,0,NULL);assert(atomic_load(&slot)==(uintptr_t)touch_scaled_distance);
 assert(touch_scaled_distance(-1000)==50);
 set(10,1);assert(atomic_load(&slot)==(uintptr_t)touch_scaled_distance);assert(touch_scaled_distance(1000)==5000);
 enable(NULL,JS_UNDEFINED,0,NULL);assert(strstr(result,"\"ok\":true"));
 set(2.5,1);assert(strstr(result,"\"multiplier\":2.5"));assert(touch_scaled_distance(1000)==1250);
 double bad[]={0,-1,10.1,2.75,NAN,INFINITY,-INFINITY};
 for(unsigned i=0;i<sizeof bad/sizeof *bad;i++){set(bad[i],0);assert(strstr(result,"bad-factor"));assert(atomic_load(&touch_multiplier_tenths)==25);}
 JSValue args[]={JS_FALSE,JS_TRUE,JS_NULL,JS_UNDEFINED,JS_MKPTR(JS_TAG_STRING,"2.5")};
 for(unsigned i=0;i<sizeof args/sizeof *args;i++){set_multiplier(NULL,JS_UNDEFINED,1,&args[i]);assert(strstr(result,"bad-factor"));}
 set_multiplier(NULL,JS_UNDEFINED,0,NULL);assert(strstr(result,"bad-factor"));
 allowed=0;set(1,0);assert(atomic_load(&touch_multiplier_tenths)==25);allowed=1;
 disable(NULL,JS_UNDEFINED,0,NULL);assert(!atomic_load(&touch_enabled));assert(atomic_load(&slot)==(uintptr_t)original);assert(touch_scaled_distance(1000)==500);
 disable(NULL,JS_UNDEFINED,0,NULL);assert(strstr(result,"\"ok\":true"));
 touch_pending.active=1;repair_failure=1;int before_repairs=repairs;disable(NULL,JS_UNDEFINED,0,NULL);assert(strstr(result,"\"ok\":false")&&touch_pending.active&&repairs==before_repairs+1);repair_failure=0;disable(NULL,JS_UNDEFINED,0,NULL);assert(strstr(result,"\"ok\":true")&&!touch_pending.active&&repairs==before_repairs+2);
 atomic_store(&slot,(uintptr_t)foreign);atomic_store(&touch_enabled,1);
 disable(NULL,JS_UNDEFINED,0,NULL);assert(!atomic_load(&touch_enabled));assert(atomic_load(&slot)==(uintptr_t)foreign);assert(strstr(result,"foreign-distance-owner"));
 puts("PASS real JS entrypoints: strict Number/bad-factor JSON; live gain; idempotent enable/disable; caller gate; owned-slot restore; foreign owner preserved");
}
'''
with tempfile.TemporaryDirectory() as temp:
 p=Path(temp);(p/'entry.c').write_text(body+harness)
 subprocess.run(['cc','-std=gnu11','-ffunction-sections','-fdata-sections','-Wl,--gc-sections','-I',str(root/'native'),str(p/'entry.c'),'-ldl','-lm','-o',str(p/'entry')],check=True)
 subprocess.run([str(p/'entry')],check=True)
assert 'RTLD_NODELETE' in source
permissions=(root/'native/touch_slot_write.h').read_text()
assert "mode[2]!='x'" in permissions and 'mprotect' in permissions
assert 'owner.st_ino' in permissions and 'original' in permissions
