#ifndef TOUCH_LAYOUT_RUNTIME_H
#define TOUCH_LAYOUT_RUNTIME_H
#include "touch_layout.h"
#include <sys/mman.h>
#include <sys/sysmacros.h>
static struct touch_layout runtime_layout;
static struct stat runtime_identity;
static int runtime_layout_valid;
static int runtime_same_file(const struct stat*a,const struct stat*b){return a->st_dev==b->st_dev&&a->st_ino==b->st_ino&&a->st_size==b->st_size&&a->st_mtim.tv_sec==b->st_mtim.tv_sec&&a->st_mtim.tv_nsec==b->st_mtim.tv_nsec&&a->st_ctim.tv_sec==b->st_ctim.tv_sec&&a->st_ctim.tv_nsec==b->st_ctim.tv_nsec;}
static int runtime_code_owner(uintptr_t address,size_t n,const struct stat*owner){
 if(address>UINTPTR_MAX-n)return 0;
 FILE*f=fopen("/proc/self/maps","re");if(!f)return 0;
 char line[1024],mode[8];unsigned long long lo,hi,off,ino;unsigned ma,mi;int ok=0;
 while(fgets(line,sizeof line,f))if(sscanf(line,"%llx-%llx %7s %llx %x:%x %llu",&lo,&hi,mode,&off,&ma,&mi,&ino)==7&&address>=lo&&address+n<=hi){ok=mode[0]=='r'&&mode[1]!='w'&&mode[2]=='x'&&ino==(unsigned long long)owner->st_ino&&ma==(unsigned)major(owner->st_dev)&&mi==(unsigned)minor(owner->st_dev);break;}
 fclose(f);return ok;
}
static int touch_layout_runtime_load(const char*path,uintptr_t base,struct touch_layout*out){
 touch_error="layout-open-failed";
 int fd=open(path,O_RDONLY|O_CLOEXEC);if(fd<0)return 0;
 struct stat before,after;int ok=0;void*image=MAP_FAILED;
 touch_error="layout-file-invalid";
 if(fstat(fd,&before)||!S_ISREG(before.st_mode)||before.st_size<=0||before.st_size>64*1024*1024)goto done;
 touch_error="layout-map-failed";
 image=mmap(NULL,(size_t)before.st_size,PROT_READ,MAP_PRIVATE,fd,0);if(image==MAP_FAILED)goto done;
 touch_error="layout-elf-invalid";
 tl_f file;if(!t_open(&file,image,(size_t)before.st_size))goto done;
 touch_error="layout-semantics-unverified";
 struct touch_layout layout;
 if(runtime_layout_valid&&runtime_same_file(&before,&runtime_identity))layout=runtime_layout;
 else if(!touch_layout_discover(image,(size_t)before.st_size,&layout))goto done;
 uintptr_t offsets[]={layout.distance,layout.engine,layout.nav,layout.ctor,layout.handler,layout.app,layout.plt,layout.resolver};
 size_t sizes[]={48,4,220,56,8,232,16,32};unsigned char loaded[232];
 for(size_t i=0;i<8;i++){
  if(i==7&&!layout.resolver)continue;
  touch_error="layout-address-overflow";
  if(offsets[i]>UINTPTR_MAX-base)goto done;
  const unsigned char*original=t_va(&file,offsets[i],sizes[i],PF_R|PF_X);
  touch_error=i==7?"lazy-code-mismatch":"layout-code-mismatch";
  if(!original||!runtime_code_owner(base+offsets[i],sizes[i],&before)||!copy_self((void*)(base+offsets[i]),loaded,sizes[i])||memcmp(original,loaded,sizes[i]))goto done;
 }
 touch_error="layout-file-changed";
 if(fstat(fd,&after)||!runtime_same_file(&before,&after))goto done;
 runtime_layout=layout;runtime_identity=after;runtime_layout_valid=1;*out=layout;ok=1;
 done:if(image!=MAP_FAILED)munmap(image,(size_t)before.st_size);close(fd);return ok;
}
#endif
