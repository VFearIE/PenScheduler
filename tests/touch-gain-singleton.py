from pathlib import Path
import subprocess,tempfile
r=Path(__file__).resolve().parents[1]
s=(r/'native/touch_gain.c').read_text();s=s.replace('static int touch_bind_process(void){','static int touch_bind_process(void){')
# Use an isolated owned fixture prefix, leaving production path checks intact.
start=s.index('const char *bases[]=');end=s.index(';\n int own=0;',start)
s=s[:start]+'const char *bases[]={"/tmp/ps-touch-singleton-test/","/invalid/a/","/invalid/b/","/invalid/c/"}'+s[end:]
s=s.replace('!strcmp(file,expected)','(strlen(file)>=strlen(expected)&&!strcmp(file+strlen(file)-strlen(expected),expected))') # PRoot maps prepend its host rootfs path; production uses exact paths.
a=s.index('static int reviewed(void){');z=s.index('static int caller(JSContext*c){',a)
s=s[:a]+'static int reviewed(void){touch_available=1;touch_error="ready";uintptr_t v=atomic_load(touch_slot);if(v!=(uintptr_t)touch_original&&v!=(uintptr_t)touch_shared->callback){touch_error="foreign-distance-owner";return 0;}return 1;}\n'+s[z:]
a=s.index('static int caller(JSContext*c){');z=s.index('static JSValue output(',a)
s=s[:a]+'static int caller(JSContext*c){(void)c;return 1;}\n'+s[z:]
# This fixture mocks capability discovery; real RO/RW pages are tested separately.
s=s.replace('#include "touch_slot_write.h"','#include <sys/mman.h>\nstatic int touch_slot_repair(const char*p){(void)p;touch_pending.active=0;return 1;}\nstatic int touch_slot_protection(const void*p,const char*e,int*m){(void)p;(void)e;*m=PROT_READ|PROT_WRITE;return 1;}\nstatic int touch_slot_exchange(_Atomic(uintptr_t)*p,uintptr_t*e,uintptr_t v){return atomic_compare_exchange_strong(p,e,v);}')
extra=r'''
__attribute__((visibility("default"))) int test_bind(void){touch_local.callback=touch_scaled_distance;int r=touch_bind_process();Dl_info i;dladdr((void*)touch_scaled_distance,&i);fprintf(stderr,"bind=%d self=%s default=%p ownget=%p state=%p callback=%p copy=%d region=%d err=%s\n",r,i.dli_fname,dlsym(RTLD_DEFAULT,"ps_touch_shared_v2"),ps_touch_shared_v2,(void*)&touch_local,(void*)touch_local.callback,copy_self(&touch_local,&(struct touch_shared_state){0},sizeof touch_local),touch_state_region(&touch_local,sizeof touch_local,i.dli_fname),dlerror());return r;}
__attribute__((visibility("default"))) uintptr_t test_state(void){return (uintptr_t)touch_shared;}
__attribute__((visibility("default"))) uintptr_t test_callback(void){return (uintptr_t)touch_shared->callback;}
__attribute__((visibility("default"))) int test_factor(double f){return touch_set_multiplier(f);}
__attribute__((visibility("default"))) int test_tenths(void){return atomic_load(&touch_multiplier_tenths);}
__attribute__((visibility("default"))) void test_original(touch_distance_fn f){atomic_store(&touch_original,f);}
__attribute__((visibility("default"))) double test_run(float v){return touch_shared->callback(v);}
__attribute__((visibility("default"))) void test_slot(_Atomic(uintptr_t)*p){touch_slot=p;}
__attribute__((visibility("default"))) int test_enable(void){enable(NULL,JS_UNDEFINED,0,NULL);return atomic_load(&touch_enabled);}
__attribute__((visibility("default"))) int test_disable(void){disable(NULL,JS_UNDEFINED,0,NULL);return atomic_load(&touch_enabled);}
__attribute__((visibility("default"))) int test_status(void){status(NULL,JS_UNDEFINED,0,NULL);return touch_available&&atomic_load(&touch_enabled);}
__attribute__((visibility("default"))) unsigned test_calls(void){return atomic_load(&touch_calls);}
'''
with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
 p=Path(tmp);source=p/'module.c';source.write_text(s+extra)
 base=Path('/tmp/ps-touch-singleton-test/a/libs');base.mkdir(parents=True,exist_ok=True)
 for n in [101,102,'']:subprocess.run(['cc','-shared','-fPIC','-fvisibility=hidden','-std=gnu11','-I',str(r/'native'),str(source),'-ldl','-lm','-o',str(base/f'libjsapi_touch_gain_{n}.so')],check=True)
 harness=r'''
#include <assert.h>
#include <stdlib.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdatomic.h>
static double original(float v){return v*2.;}
int main(void){
 if(getenv("BAD_NAME")){void*q=dlopen("/tmp/ps-touch-singleton-test/a/libs/libjsapi_touch_gain_.so",RTLD_NOW|RTLD_LOCAL);assert(q);assert(!((int(*)(void))dlsym(q,"test_bind"))());puts("PASS empty module numeric id rejected");return 0;}
 const char*a="/tmp/ps-touch-singleton-test/a/libs/libjsapi_touch_gain_101.so",*b="/tmp/ps-touch-singleton-test/a/libs/libjsapi_touch_gain_102.so";
 void*x=dlopen(a,RTLD_NOW|RTLD_LOCAL);assert(x);int(*bindx)(void)=dlsym(x,"test_bind");assert(bindx());
 int(*setx)(double)=dlsym(x,"test_factor");assert(setx(3.));void(*setorig)(double(*)(float))=dlsym(x,"test_original");setorig(original);_Atomic(uintptr_t) slot=(uintptr_t)original;((void(*)(_Atomic(uintptr_t)*))dlsym(x,"test_slot"))(&slot);assert(((int(*)(void))dlsym(x,"test_enable"))());
 void*y=dlopen(b,RTLD_NOW|RTLD_LOCAL);assert(y);int(*bindy)(void)=dlsym(y,"test_bind");assert(bindy());
 uintptr_t(*sx)(void)=dlsym(x,"test_state"),(*sy)(void)=dlsym(y,"test_state");assert(sx()==sy());assert(((int(*)(void))dlsym(y,"test_status"))());
 int(*factor)(void)=dlsym(y,"test_tenths");assert(factor()==30);int(*sety)(double)=dlsym(y,"test_factor");assert(sety(2.9));assert(((int(*)(void))dlsym(x,"test_tenths"))()==29);
 double(*run)(float)=dlsym(y,"test_run");assert(run(100)==580.);unsigned(*calls)(void)=dlsym(x,"test_calls");assert(calls()==1);
 assert(!sety(2.75));assert(!((int(*)(void))dlsym(y,"test_disable"))());assert(atomic_load(&slot)==(uintptr_t)original);assert(run(100)==200.);assert(((int(*)(void))dlsym(x,"test_enable"))());dlclose(x);assert(run(100)==580.);assert(calls()==2);dlclose(y);
 y=dlopen(b,RTLD_NOW|RTLD_LOCAL);assert(y);assert(((int(*)(void))dlsym(y,"test_bind"))());assert(((int(*)(void))dlsym(y,"test_tenths"))()==29);
 puts("PASS real two DSOs: shared owner/factor/calls, cross-copy update, original callback, dlclose/reopen retain owner");
}
'''
 (p/'test.c').write_text(harness);subprocess.run(['cc',str(p/'test.c'),'-ldl','-Wl,--unresolved-symbols=ignore-in-shared-libs','-o',str(p/'test')],check=True)
 # Supply only the QuickJS registration imports; the test calls production sharing + math.
 stub=r'''#include <stddef.h>
void registerCModuleLoader(void*a,void*b){} void*JS_NewCModule(void*a,void*b,void*c){return 0;}int JS_AddModuleExport(){return 0;}int JS_SetModuleExport(){return 0;}long JS_NewObject(){return 0;}int JS_SetPropertyStr(){return 0;}long JS_NewCFunction2(){return 0;}long JS_NewString(){return 0;}int JS_ToFloat64(){return -1;}'''
 (p/'stub.c').write_text(stub);subprocess.run(['cc','-shared','-fPIC',str(p/'stub.c'),'-o',str(p/'stub.so')],check=True)
 import os
 env=dict(os.environ,LD_PRELOAD=str(p/'stub.so'));subprocess.run([str(p/'test')],env=env,check=True);subprocess.run([str(p/'test')],env=dict(env,BAD_NAME="1"),check=True)
