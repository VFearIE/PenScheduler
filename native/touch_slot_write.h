/* Scoped data-slot update only. Never changes executable pages or file bytes. */
#ifndef TOUCH_SLOT_WRITE_H
#define TOUCH_SLOT_WRITE_H
#include <sys/mman.h>
#include <errno.h>
#include <sys/sysmacros.h>
#ifndef TOUCH_PERMISSION_STATE_DEFINED
struct touch_permission_state {uintptr_t page;size_t length;int protection,active;dev_t device;ino_t inode;};
static struct touch_permission_state touch_pending;
#endif
static int touch_slot_protection(const void *p,const char *expected,int *protection){
 if(!p||!expected||(uintptr_t)p>UINTPTR_MAX-sizeof(uintptr_t))return 0;
 struct stat owner;if(stat(expected,&owner))return 0;
 FILE*f=fopen("/proc/self/maps","re");if(!f)return 0;
 char line[1024],mode[8],file[768];unsigned long long lo,hi,off,ino;unsigned ma,mi;int ok=0;
 while(fgets(line,sizeof line,f))if(sscanf(line,"%llx-%llx %7s %llx %x:%x %llu %767s",&lo,&hi,mode,&off,&ma,&mi,&ino,file)==8&&(uintptr_t)p>=lo&&(uintptr_t)p+sizeof(uintptr_t)<=hi){
  if(mode[0]=='r'&&mode[2]!='x'&&mode[3]=='p'&&ino==(unsigned long long)owner.st_ino&&ma==(unsigned)major(owner.st_dev)&&mi==(unsigned)minor(owner.st_dev)){*protection=PROT_READ|(mode[1]=='w'?PROT_WRITE:0);ok=1;}
  break;
 }
 fclose(f);return ok;
}
static int touch_slot_repair(const char*path){
 if(!touch_pending.active)return 1;
 struct stat owner;int actual;
 if(stat(path,&owner)||owner.st_dev!=touch_pending.device||owner.st_ino!=touch_pending.inode||
    !touch_slot_protection((void*)touch_pending.page,path,&actual)||
    mprotect((void*)touch_pending.page,touch_pending.length,touch_pending.protection)||
    !touch_slot_protection((void*)touch_pending.page,path,&actual)||actual!=touch_pending.protection){touch_error="slot-protection-pending";return 0;}
 touch_pending.active=0;return 1;
}
/* 1 = exchanged, 0 = ownership/race rejection, -1 = protection failure. */
static int touch_slot_exchange(_Atomic(uintptr_t)*slot,uintptr_t *expected,uintptr_t desired){
 Dl_info engine;if(!dladdr((void*)atomic_load_explicit(&touch_original,memory_order_acquire),&engine)||!engine.dli_fname){touch_error="slot-owner-unavailable";return 0;}
 if(!touch_slot_repair(engine.dli_fname))return -1;
 int original;if(!touch_slot_protection(slot,engine.dli_fname,&original)){touch_error="unsafe-slot";return 0;}
 long ps=sysconf(_SC_PAGESIZE);if(ps<=0||(ps&(ps-1))||((uintptr_t)slot%sizeof(uintptr_t))){touch_error="unsafe-page";return 0;}
 uintptr_t page=(uintptr_t)slot&~((uintptr_t)ps-1);
 if((uintptr_t)slot+sizeof(uintptr_t)>page+(uintptr_t)ps){touch_error="unsafe-page";return 0;}
 int changed=!(original&PROT_WRITE);
 if(changed){struct stat owner;if(stat(engine.dli_fname,&owner))return -1;touch_pending=(struct touch_permission_state){.page=page,.length=(size_t)ps,.protection=original,.active=1,.device=owner.st_dev,.inode=owner.st_ino};}
 if(changed&&mprotect((void*)page,(size_t)ps,PROT_READ|PROT_WRITE)){touch_pending.active=0;touch_error="slot-protection-denied";return -1;}
 uintptr_t previous=*expected;
 int exchanged=atomic_compare_exchange_strong_explicit(slot,expected,desired,memory_order_acq_rel,memory_order_acquire);
 if(changed&&mprotect((void*)page,(size_t)ps,original)){
  /* Roll back only our own successful exchange, never another writer. */
  if(exchanged){uintptr_t own=desired;atomic_compare_exchange_strong_explicit(slot,&own,previous,memory_order_acq_rel,memory_order_acquire);}
  (void)touch_slot_repair(engine.dli_fname);
  touch_error="slot-protection-restore-failed";return -1;
 }
 int confirmed=0;if(!touch_slot_protection(slot,engine.dli_fname,&confirmed)||confirmed!=original){touch_error="slot-protection-unconfirmed";return -1;}
 if(changed)touch_pending.active=0;
 return exchanged;
}
#endif
