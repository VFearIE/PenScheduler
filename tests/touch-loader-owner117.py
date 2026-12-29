"""Production interpreter ownership/loaded-byte checks with real RX mappings."""
from pathlib import Path
import subprocess,tempfile
ROOT=Path(__file__).resolve().parents[1]
code=r'''
#define _GNU_SOURCE
#include <assert.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#include <link.h>
#include <sys/auxv.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <unistd.h>
static const char*touch_error;static uintptr_t interpreter,reported;static const char*filename;
static int copy_self(const void*p,void*b,size_t n){struct iovec l={b,n},r={(void*)p,n};return p&&process_vm_readv(getpid(),&l,1,&r,1,0)==(ssize_t)n;}
#include "touch_layout_runtime.h"
static int touch_slot_protection(const void*p,const char*s,int*m){(void)p;(void)s;(void)m;return 0;}
static unsigned long fake_aux(unsigned long tag){assert(tag==AT_BASE);return interpreter;}
static int fake_addr(const void*p,Dl_info*i){(void)p;memset(i,0,sizeof *i);i->dli_fname=filename;i->dli_fbase=(void*)reported;return 1;}
#define getauxval fake_aux
#define dladdr fake_addr
#include "touch_lazy_runtime.h"
#undef getauxval
#undef dladdr
int main(void){
 char path[]="/tmp/touch-loader117-XXXXXX";int fd=mkstemp(path);assert(fd>=0);long page=sysconf(_SC_PAGESIZE);assert(!ftruncate(fd,page));
 unsigned char*map=mmap(NULL,(size_t)page,PROT_READ|PROT_WRITE,MAP_PRIVATE,fd,0);assert(map!=MAP_FAILED);
 unsigned char*image=calloc(1,(size_t)page);assert(image);Elf64_Ehdr*h=(void*)image;memcpy(h->e_ident,"\177ELF\2\1\1",7);h->e_type=ET_DYN;h->e_machine=EM_AARCH64;h->e_phoff=64;h->e_phentsize=56;h->e_phnum=1;
 Elf64_Phdr*p=(void*)(image+64);p->p_type=PT_LOAD;p->p_flags=PF_R|PF_X;p->p_filesz=(Elf64_Xword)page;p->p_memsz=(Elf64_Xword)page;
 for(int i=0;i<32;i++)image[256+i]=(unsigned char)(i+1);
 assert(pwrite(fd,image,(size_t)page,0)==page);memcpy(map,image,(size_t)page);assert(!mprotect(map,(size_t)page,PROT_READ|PROT_EXEC));
 filename=path;reported=interpreter=(uintptr_t)map;uintptr_t target=interpreter+256;
 assert(touch_loader_code(target));
 interpreter=0;assert(!touch_loader_code(target));interpreter=(uintptr_t)map;
 reported++;assert(!touch_loader_code(target));reported=interpreter;
 assert(!touch_loader_code(interpreter-1));
 assert(!mprotect(map,(size_t)page,PROT_READ|PROT_WRITE));assert(!touch_loader_code(target));
 map[256]^=1;assert(!mprotect(map,(size_t)page,PROT_READ|PROT_EXEC));assert(!touch_loader_code(target));
 assert(!mprotect(map,(size_t)page,PROT_READ|PROT_WRITE));map[256]^=1;assert(!mprotect(map,(size_t)page,PROT_READ|PROT_EXEC));assert(touch_loader_code(target));
 assert(!fchmod(fd,0622));assert(!touch_loader_code(target));assert(!fchmod(fd,0600));assert(touch_loader_code(target));
 unsigned short wrong=EM_X86_64;assert(pwrite(fd,&wrong,2,18)==2);assert(!touch_loader_code(target));wrong=EM_AARCH64;assert(pwrite(fd,&wrong,2,18)==2);assert(touch_loader_code(target));
 assert(!unlink(path));int replacement=open(path,O_CREAT|O_EXCL|O_WRONLY,0600);assert(replacement>=0);assert(write(replacement,image,(size_t)page)==page);close(replacement);assert(!touch_loader_code(target));
 unlink(path);munmap(map,(size_t)page);close(fd);free(image);
 puts("PASS production loader check: actual RX maps/inode/file bytes; wrong AT_BASE, foreign base, RW, tamper, writable owner, architecture, replaced inode rejected");
}
'''
with tempfile.TemporaryDirectory(prefix='touch-loader117-') as td:
 p=Path(td);(p/'test.c').write_text(code)
 subprocess.run(['cc','-std=gnu11','-O2','-Wall','-Wextra','-Werror','-Wno-unused-function','-I'+str(ROOT/'native'),str(p/'test.c'),'-ldl','-o',str(p/'test')],check=True)
 subprocess.run([str(p/'test')],check=True)
