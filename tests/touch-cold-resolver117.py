"""Production cold-admission branches with explicit loader/readback doubles."""
from pathlib import Path
import subprocess,tempfile
r=Path(__file__).resolve().parents[1]
s=(r/'native/touch_gain.c').read_text();a=s.index(' if(current!= (uintptr_t)fn');z=s.index('\n if(current!=(uintptr_t)fn',a);block=s[a:z]
lazy=(r/'native/touch_lazy_runtime.h').read_text();lazy=lazy[lazy.index('static int touch_lazy_ready('):]
code=r'''
#define _GNU_SOURCE
#include <stdint.h>
#include <stdatomic.h>
#include <stddef.h>
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <dlfcn.h>
#include <link.h>
#include "touch_layout.h"
static const char*touch_error;static int readable=1,opened=1,linked=1,loader=1,closed,calls,do_resolve=1,race;
static uintptr_t got[3],resolved;static struct link_map owner;
static _Atomic(uintptr_t)*active_slot;
static int touch_slot_protection(const void*p,const char*s,int*m){(void)p;(void)s;*m=1;return readable;}
static int copy_self(const void*p,void*b,size_t n){if(!readable)return 0;if(p==&owner){memcpy(b,p,n);return 1;}assert(n==sizeof got);memcpy(b,got,n);return 1;}
static void*mock_open(const char*p,int f){(void)p;assert(f==(RTLD_NOLOAD|RTLD_LAZY));return opened?(void*)1:NULL;}
static int mock_info(void*h,int request,void*out){assert(h==(void*)1&&request==RTLD_DI_LINKMAP);*(struct link_map**)out=&owner;return linked?0:-1;}
static int mock_close(void*h){assert(h==(void*)1);closed++;return 0;}
static int touch_loader_code(uintptr_t p){assert(p==got[2]);if(race)atomic_store(active_slot,0x999);return loader;}
#define dlopen mock_open
#define dlinfo mock_info
#define dlclose mock_close
'''+lazy+r'''
#undef dlopen
#undef dlinfo
#undef dlclose
static struct {uintptr_t callback;} shared;static __typeof__(shared)*touch_shared=&shared;static _Atomic(uintptr_t)*touch_slot;
static double engine(float f){assert(f==0.f);calls++;if(do_resolve)atomic_store(active_slot,resolved);return 0.;}
static int exercise(uintptr_t resolver,uintptr_t current){
 static _Atomic(uintptr_t) storage;atomic_store(&storage,current);_Atomic(uintptr_t)*slot=&storage;active_slot=slot;touch_slot=slot;
 uintptr_t base=(uintptr_t)engine-0x1000;struct touch_layout layout={.engine=0x1000,.resolver=resolver,.pltgot=0x3000,.dynamic=0x4000};const struct touch_layout*profile=&layout;
 struct{const char*dli_fname;}info={"fixture"};void*fn=(void*)resolved;
'''+block+r'''
 return 1;
}
static void reset(uintptr_t base){readable=opened=linked=loader=do_resolve=1;race=0;got[1]=(uintptr_t)&owner;got[2]=0xabc;owner.l_addr=base;owner.l_ld=(void*)(base+0x4000);}
int main(void){uintptr_t base=(uintptr_t)engine-0x1000;resolved=base+0x1234;shared.callback=base+0x777;reset(base);
 for(uintptr_t off=0x5000;off<0x8000;off+=0x1000){int before=calls;assert(exercise(off,base+off));assert(calls==before+1);}
 int before=calls;assert(!exercise(0,base+0x5000));assert(!strcmp(touch_error,"lazy-layout-unverified"));
 assert(!exercise(0x5000,base+0x888));assert(!strcmp(touch_error,"foreign-distance-owner"));
 readable=0;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-got-unreadable"));reset(base);
 opened=0;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-link-map-unavailable"));reset(base);
 got[1]++;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-link-map-mismatch"));reset(base);
 owner.l_addr++;assert(!exercise(0x5000,base+0x5000));reset(base);
 owner.l_ld=NULL;assert(!exercise(0x5000,base+0x5000));reset(base);
 linked=0;assert(!exercise(0x5000,base+0x5000));reset(base);
 loader=0;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-loader-unverified"));reset(base);
 race=1;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-slot-raced"));reset(base);
 assert(calls==before);do_resolve=0;assert(!exercise(0x5000,base+0x5000));assert(!strcmp(touch_error,"lazy-resolution-failed"));assert(calls==before+1);reset(base);
 before=calls;assert(exercise(0x5000,resolved));assert(exercise(0x5000,shared.callback));assert(calls==before);assert(closed>0);
 struct touch_layout overflow={.resolver=1,.pltgot=1,.dynamic=1};assert(!touch_lazy_ready("fixture",UINTPTR_MAX,&overflow,0));
 puts("PASS production cold path: relocated resolver offsets; no warm for foreign/unreadable/wrong link_map/foreign loader/raced slot; failed resolution rejected; resolved/owned slots untouched");}
'''
with tempfile.TemporaryDirectory(prefix='touch-cold117-') as t:
 p=Path(t);(p/'test.c').write_text(code)
 subprocess.run(['cc','-std=gnu11','-Wall','-Wextra','-Werror','-I'+str(r/'native'),str(p/'test.c'),'-o',str(p/'test')],check=True)
 subprocess.run([str(p/'test')],check=True)
