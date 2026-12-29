// SPDX-License-Identifier: GPL-3.0-or-later
#define _GNU_SOURCE
#include "vendor/quickjs.h"
#include <dlfcn.h>
#include <link.h>
#include <sys/auxv.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <unistd.h>
#include "touch_gain_logic.h"
#define touch_slot (touch_shared->slot)
static int touch_pinned;
static const char *touch_error="uninitialized";
static int copy_self(const void *p,void *b,size_t n){struct iovec l={b,n},r={(void*)p,n};return p&&process_vm_readv(getpid(),&l,1,&r,1,0)==(ssize_t)n;}
#include "touch_slot_write.h"
#include "touch_layout_runtime.h"
static int region(const void*p,size_t n,const char*expected){int mode;return n==sizeof(uintptr_t)&&touch_slot_protection(p,expected,&mode);}
#include "touch_lazy_runtime.h"
/* All offsets come from verified ELF semantics. No model/hash admission. */
static struct touch_layout touch_verified_layout;
static const struct touch_layout *touch_profile;
static uintptr_t touch_base;
static int touch_available;
static int reviewed(void){
 touch_available=0;
 void*fn=dlsym(RTLD_DEFAULT,"_ZN7greenui31scroller_getSplineFlingDistanceEf");Dl_info info;
 if(!fn||!dladdr(fn,&info)||!info.dli_fbase){touch_error="missing-engine";return 0;}
 uintptr_t base=(uintptr_t)info.dli_fbase;
 struct touch_layout layout;
 if(!touch_layout_runtime_load(info.dli_fname,base,&layout))return 0;
 if((uintptr_t)fn!=base+layout.distance||
    (uintptr_t)dlsym(RTLD_DEFAULT,"_ZN6falcon14getJSNavigatorEP9JSContext")!=base+layout.nav||
    (uintptr_t)dlsym(RTLD_DEFAULT,"_ZN7greenui8Scroller22getSplineFlingDistanceEf")!=base+layout.engine){touch_error="runtime-layout-mismatch";return 0;}
 touch_verified_layout=layout;
 const struct touch_layout *profile=&touch_verified_layout;
 touch_profile=profile;touch_base=base;
 _Atomic(uintptr_t)*slot=(_Atomic(uintptr_t)*)(base+profile->slot);if(!region(slot,sizeof(uintptr_t),info.dli_fname)||((uintptr_t)slot%sizeof(uintptr_t))){touch_error="unsafe-slot";return 0;}
 uintptr_t current=atomic_load_explicit(slot,memory_order_acquire);
 /* Only the verified wrapper may warm its own, validated loader chain.
  * This is not a direct call through an unknown slot. */
 if(current!= (uintptr_t)fn && !(touch_slot==slot&&current==(uintptr_t)touch_shared->callback)){
  if(!touch_lazy_ready(info.dli_fname,base,profile,current))return 0;
  if(atomic_load_explicit(slot,memory_order_acquire)!=current){touch_error="lazy-slot-raced";return 0;}
  double(*warm)(float)=(double(*)(float))(base+profile->engine);
  (void)warm(0.f);
  current=atomic_load_explicit(slot,memory_order_acquire);
  if(current!=(uintptr_t)fn){touch_error="lazy-resolution-failed";return 0;}
 }

 if(current!=(uintptr_t)fn&&!(touch_slot==slot&&current==(uintptr_t)touch_shared->callback)){touch_error="foreign-distance-owner";return 0;}
 atomic_store_explicit(&touch_original,(touch_distance_fn)fn,memory_order_release);touch_slot=slot;touch_available=1;touch_error="ready";return 1;
}
static int caller(JSContext*c){
 /* getJSNavigator returns a JSNavigatorHandler. Handler+0 -> navigator;
  * navigator+0 -> FalconApp. Both reviewed appName getters read +48/+56
  * (this is the package name, whereas getId uses generated internal +16/+24). */
 void*(*nav)(JSContext*)=(void*(*)(JSContext*))(touch_base+(touch_profile?touch_profile->nav:0));
 void*n=touch_profile?nav(c):NULL,*holder=NULL,*app=NULL,*text=NULL;size_t length=0;char id[32]={0};
 if(!copy_self(n,&holder,8)||!copy_self(holder,&app,8)||!copy_self((char*)app+48,&text,8)||!copy_self((char*)app+56,&length,8)||length!=16||!copy_self(text,id,length)||strcmp(id,"8001910000000099")){touch_error="wrong-caller";return 0;}return 1;
}
static JSValue output(JSContext*c,int ok){char b[384];int enabled=atomic_load_explicit(&touch_enabled,memory_order_acquire);unsigned gain=atomic_load_explicit(&touch_multiplier_tenths,memory_order_acquire);snprintf(b,sizeof b,"{\"ok\":%s,\"available\":%s,\"enabled\":%s,\"reason\":\"%s\",\"multiplier\":%u.%u,\"calls\":%u,\"scope\":\"Falcon-inertial-distance-only\"}",ok?"true":"false",touch_available?"true":"false",enabled?"true":"false",touch_error,gain/10,gain%10,atomic_load_explicit(&touch_calls,memory_order_relaxed));return JS_NewString(c,b);}
static JSValue set_multiplier_impl(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){(void)self;double value;
 if(argc!=1||!JS_IsNumber(argv[0])||JS_ToFloat64(c,&value,argv[0])<0||!isfinite(value)||value<0.1||value>10.0||value!=round(value*10.0)/10.0){touch_error="bad-factor";return output(c,0);}
 if(!reviewed()||!caller(c))return output(c,0);
 if(!touch_set_multiplier(value)){touch_error="bad-factor";return output(c,0);}return output(c,1);
}
static JSValue status_impl(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){(void)self;(void)argc;(void)argv;int ok=reviewed()&&caller(c);return output(c,ok);}
static JSValue enable_impl(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){(void)self;(void)argc;(void)argv;if(!reviewed()||!caller(c))return output(c,0);
 if(!touch_pinned){Dl_info me;if(!dladdr((void*)enable_impl,&me)||!me.dli_fname||!dlopen(me.dli_fname,RTLD_NOW|RTLD_NODELETE)){touch_error="pin-failed";return output(c,0);}touch_pinned=1;}
 uintptr_t expected=(uintptr_t)touch_original;uintptr_t current=atomic_load_explicit(touch_slot,memory_order_acquire);
 if(current==(uintptr_t)touch_shared->callback&&atomic_load(&touch_enabled))return output(c,1);
 int exchanged=touch_slot_exchange(touch_slot,&expected,(uintptr_t)touch_shared->callback);if(exchanged!=1){if(!exchanged)touch_error="slot-changed";return output(c,0);}
 atomic_store_explicit(&touch_enabled,1,memory_order_release);return output(c,1);
}
static JSValue disable_impl(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){(void)self;(void)argc;(void)argv;if(!touch_slot){touch_error="disabled";return output(c,1);}int checked=reviewed();if((!checked&&strcmp(touch_error,"foreign-distance-owner"))||!caller(c))return output(c,0);atomic_store_explicit(&touch_enabled,0,memory_order_release);
 uintptr_t expected=(uintptr_t)touch_shared->callback,current=atomic_load_explicit(touch_slot,memory_order_acquire);
 if(current==expected){int exchanged=touch_slot_exchange(touch_slot,&expected,(uintptr_t)touch_original);if(exchanged!=1){if(!exchanged)touch_error="restore-raced";return output(c,0);}}
 if(atomic_load(touch_slot)!=(uintptr_t)touch_original){touch_error="foreign-distance-owner";return output(c,0);}if(touch_pending.active){Dl_info owner;if(!dladdr((void*)atomic_load_explicit(&touch_original,memory_order_acquire),&owner)||!owner.dli_fname||!touch_slot_repair(owner.dli_fname))return output(c,0);}touch_error="disabled";return output(c,1);
}
static JSValue sample_impl(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){(void)self;(void)argc;(void)argv;if(!reviewed()||!caller(c))return output(c,0);
 double(*engine)(float)=dlsym(RTLD_DEFAULT,"_ZN7greenui8Scroller22getSplineFlingDistanceEf");if(!engine)return output(c,0);
 double base=atomic_load_explicit(&touch_original,memory_order_acquire)(1000.f),actual=engine(1000.f);char b[320];unsigned gain=atomic_load_explicit(&touch_multiplier_tenths,memory_order_acquire);snprintf(b,sizeof b,"{\"ok\":true,\"original_distance\":%.9f,\"effective_distance\":%.9f,\"ratio\":%.9f,\"multiplier\":%u.%u,\"enabled\":%s}",base,actual,base?actual/base:0,gain/10,gain%10,atomic_load(&touch_enabled)?"true":"false");return JS_NewString(c,b);
}
static JSValue touch_control(JSContext*c,JSValueConst o,int n,JSValueConst*v,JSValue(*fn)(JSContext*,JSValueConst,int,JSValueConst*)){
 if(atomic_flag_test_and_set_explicit(&touch_shared->control,memory_order_acquire))return JS_NewString(c,"{\"ok\":false,\"available\":false,\"enabled\":false,\"reason\":\"control-busy\"}");
 JSValue r=fn(c,o,n,v);atomic_flag_clear_explicit(&touch_shared->control,memory_order_release);return r;
}
static JSValue set_multiplier(JSContext*c,JSValueConst o,int n,JSValueConst*v){return touch_control(c,o,n,v,set_multiplier_impl);}
static JSValue status(JSContext*c,JSValueConst o,int n,JSValueConst*v){return touch_control(c,o,n,v,status_impl);}
static JSValue enable(JSContext*c,JSValueConst o,int n,JSValueConst*v){return touch_control(c,o,n,v,enable_impl);}
static JSValue disable(JSContext*c,JSValueConst o,int n,JSValueConst*v){return touch_control(c,o,n,v,disable_impl);}
static JSValue sample(JSContext*c,JSValueConst o,int n,JSValueConst*v){return touch_control(c,o,n,v,sample_impl);}
static int init(JSContext*c,JSModuleDef*m){JSValue o=JS_NewObject(c);if(JS_IsException(o))return -1;JS_SetPropertyStr(c,o,"setMultiplier",JS_NewCFunction(c,set_multiplier,"setMultiplier",1));JS_SetPropertyStr(c,o,"sample",JS_NewCFunction(c,sample,"sample",0));JS_SetPropertyStr(c,o,"status",JS_NewCFunction(c,status,"status",0));JS_SetPropertyStr(c,o,"enable",JS_NewCFunction(c,enable,"enable",0));JS_SetPropertyStr(c,o,"disable",JS_NewCFunction(c,disable,"disable",0));return JS_SetModuleExport(c,m,"default",o);}
static JSModuleDef*load(JSContext*c,const char*n){if(strcmp(n,"touch_gain"))return NULL;JSModuleDef*m=JS_NewCModule(c,n,init);if(m)JS_AddModuleExport(c,m,"default");return m;}
/* The installer creates a different DSO path per application update.
 * All copies must use one pinned process owner; never adopt an unknown hook. */
__attribute__((visibility("default"))) struct touch_shared_state *ps_touch_shared_v2(void){return &touch_local;}
static int touch_state_region(const void*p,size_t n,const char*expected){
 if((uintptr_t)p>UINTPTR_MAX-n)return 0;
 FILE*f=fopen("/proc/self/maps","re");if(!f)return 0;
 char line[1024],mode[8],file[768];unsigned long long lo,hi,off,inode;unsigned ma,mi;int ok=0;
 while(fgets(line,sizeof line,f))if(sscanf(line,"%llx-%llx %7s %llx %x:%x %llu %767s",&lo,&hi,mode,&off,&ma,&mi,&inode,file)==8&&(uintptr_t)p>=lo&&(uintptr_t)p+n<=hi&&mode[0]=='r'&&mode[1]=='w'&&mode[2]!='x'&&inode&&!strcmp(file,expected)){ok=1;break;}
 fclose(f);return ok;
}
static int touch_bind_process(void){
 Dl_info me,owner;void *self_handle;
 if(!dladdr((void*)touch_scaled_distance,&me)||!me.dli_fname)return 0;
 self_handle=dlopen(me.dli_fname,RTLD_NOW|RTLD_GLOBAL|RTLD_NODELETE);if(!self_handle)return 0;
 void *get=dlsym(RTLD_DEFAULT,"ps_touch_shared_v2");
 if(!get||!dladdr(get,&owner)||!owner.dli_fname)return 0;
 const char *p=owner.dli_fname;const char *bases[]={"/userdisk/miniapp/data/mini_app/pkg/8001910000000099/","/userdata/miniapp/data/mini_app/pkg/8001910000000099/","/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/","/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/"};
 int own=0;for(unsigned i=0;i<4;i++){size_t n=strlen(bases[i]);if(!strncmp(p,bases[i],n)&&((p[n]=='a'||p[n]=='b')&&!strncmp(p+n+1,"/libs/libjsapi_touch_gain_",26))){const char*q=p+n+27,*digits=q;while(*q>='0'&&*q<='9')q++;if(q>digits&&!strcmp(q,".so"))own=1;}}
 if(!own)return 0;
 struct touch_shared_state *shared=((struct touch_shared_state*(*)(void))get)();
 struct touch_shared_state header;
 if(!copy_self(shared,&header,sizeof header)||header.magic!=UINT64_C(0x5053544f55434831)||header.abi!=2||header.size!=sizeof header)return 0;
 if(!touch_state_region(shared,sizeof *shared,owner.dli_fname))return 0;
 Dl_info cb;if(!header.callback||!dladdr((void*)header.callback,&cb)||cb.dli_fbase!=owner.dli_fbase)return 0;
 touch_shared=shared;
 touch_pinned=1;return 1;
}
extern void registerCModuleLoader(const char*,JSModuleDef*(*)(JSContext*,const char*));
__attribute__((visibility("default"))) void custom_init_jsapis(void){touch_local.callback=touch_scaled_distance;if(!touch_bind_process()){touch_error="singleton-unavailable";return;}registerCModuleLoader("touch_gain",load);}
__attribute__((visibility("default"))) int jsapi_check_unload(void){return touch_pinned;}
