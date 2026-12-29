"""Real file-backed RO/RW mapping test, no device or network."""
from pathlib import Path
import subprocess,tempfile
r=Path(__file__).resolve().parents[1]
header=(r/'native/touch_slot_write.h').read_text()
code=r'''
#define _GNU_SOURCE
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/mman.h>
#include <fcntl.h>
#include <string.h>
#include <assert.h>
#include <errno.h>
typedef double(*fn)(float);static _Atomic(fn)touch_original;static const char*touch_error;static const char*file;
typedef struct{const char*dli_fname;}Dl_info;
static int dladdr(void*p,Dl_info*i){(void)p;i->dli_fname=file;return 1;}
''' + r'''
static int fail_restore;
static int protected_mprotect(void*p,size_t n,int prot){if(prot==PROT_READ&&fail_restore>0){fail_restore--;errno=EACCES;return -1;}return mprotect(p,n,prot);}
#define mprotect protected_mprotect
''' + header + r'''
#undef mprotect
static void run(int prot){
 long n=sysconf(_SC_PAGESIZE);char path[]="/tmp/touch-slot-XXXXXX";int f=mkstemp(path);assert(f>=0);file=path;assert(!ftruncate(f,n));
 _Atomic(uintptr_t)*p=mmap(0,n,PROT_READ|PROT_WRITE,MAP_PRIVATE,f,0);assert(p!=MAP_FAILED);atomic_store(p,0x1111);assert(!mprotect(p,n,prot));
 int actual;assert(touch_slot_protection(p,file,&actual)&&actual==prot);
 uintptr_t e=0x1111;assert(touch_slot_exchange(p,&e,0x2222)==1);assert(atomic_load(p)==0x2222);assert(touch_slot_protection(p,file,&actual)&&actual==prot);
 e=0x1111;assert(!touch_slot_exchange(p,&e,0x3333));assert(atomic_load(p)==0x2222);assert(touch_slot_protection(p,file,&actual)&&actual==prot);
 if(prot==PROT_READ){
  e=0x2222;fail_restore=3;assert(touch_slot_exchange(p,&e,0x3333)==-1);assert(atomic_load(p)==0x2222);assert(touch_pending.active);
  e=0x2222;assert(touch_slot_exchange(p,&e,0x3333)==-1);assert(atomic_load(p)==0x2222);assert(touch_pending.active);
  assert(touch_slot_protection(p,file,&actual)&&actual==(PROT_READ|PROT_WRITE));
  fail_restore=0;e=0x2222;assert(touch_slot_exchange(p,&e,0x3333)==1);assert(!touch_pending.active);assert(touch_slot_protection(p,file,&actual)&&actual==PROT_READ);
  e=0x3333;assert(touch_slot_exchange(p,&e,0x2222)==1);
 }
 e=0x2222;assert(touch_slot_exchange(p,&e,0x1111)==1);assert(atomic_load(p)==0x1111);assert(touch_slot_protection(p,file,&actual)&&actual==prot);
 file="/tmp/nonexistent-touch-owner";e=0x1111;assert(!touch_slot_exchange(p,&e,0x4444));assert(atomic_load(p)==0x1111);
 assert(!mprotect(p,n,PROT_READ|PROT_EXEC));file=path;assert(!touch_slot_protection(p,file,&actual));
 munmap(p,n);close(f);unlink(path);
}
int main(){run(PROT_READ);run(PROT_READ|PROT_WRITE);puts("PASS real file-backed RO/RW atomic exchange, original protection restored, raced/wrong owner/RX rejected; repeated protection failures repaired before retry");}
'''
with tempfile.TemporaryDirectory() as d:
 p=Path(d);(p/'test.c').write_text(code)
 subprocess.run(['cc','-std=c11','-O2','-Wall','-Wextra','-Werror',str(p/'test.c'),'-o',str(p/'test')],check=True)
 subprocess.run([str(p/'test')],check=True)
