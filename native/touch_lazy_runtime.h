/* Validate a cold GOT value without invoking it. AT_BASE identifies the actual
 * process interpreter; a foreign DSO with a loader-like filename is insufficient. */
static int touch_loader_code(uintptr_t address){
 uintptr_t interpreter=(uintptr_t)getauxval(AT_BASE);Dl_info info;
 if(!interpreter||address<interpreter||!dladdr((void*)address,&info)||(uintptr_t)info.dli_fbase!=interpreter||!info.dli_fname)return 0;
 int fd=open(info.dli_fname,O_RDONLY|O_CLOEXEC);if(fd<0)return 0;
 struct stat before,after;void*image=MAP_FAILED;int ok=0;
 if(fstat(fd,&before)||!S_ISREG(before.st_mode)||before.st_uid!=0||(before.st_mode&022)||before.st_size<64||before.st_size>16*1024*1024)goto done;
 image=mmap(NULL,(size_t)before.st_size,PROT_READ,MAP_PRIVATE,fd,0);if(image==MAP_FAILED)goto done;
 tl_f f;memset(&f,0,sizeof f);f.b=image;memcpy(&f.h,image,sizeof f.h);
 if(memcmp(f.h.e_ident,"\177ELF\2\1\1",7)||f.h.e_type!=ET_DYN||f.h.e_machine!=EM_AARCH64||f.h.e_phentsize!=56||!f.h.e_phnum||f.h.e_phnum==PN_XNUM||!t_rng(f.h.e_phoff,(tl_u)f.h.e_phnum*56,(tl_u)before.st_size))goto done;
 for(tl_z i=0;i<f.h.e_phnum;i++){t_ph p;memcpy(&p,f.b+f.h.e_phoff+i*56,56);if(!t_rng(p.p_offset,p.p_filesz,(tl_u)before.st_size)||p.p_filesz>p.p_memsz||p.p_vaddr>UINT64_MAX-p.p_memsz)goto done;}
 const unsigned char*original=t_va(&f,address-interpreter,32,PF_R|PF_X);unsigned char loaded[32];
 if(!original||!runtime_code_owner(address,32,&before)||!copy_self((void*)address,loaded,sizeof loaded)||memcmp(original,loaded,sizeof loaded)||fstat(fd,&after)||!runtime_same_file(&before,&after))goto done;
 ok=1;
 done:if(image!=MAP_FAILED)munmap(image,(size_t)before.st_size);close(fd);return ok;
}
static int touch_lazy_ready(const char*path,uintptr_t base,const struct touch_layout*layout,uintptr_t current){
 if(!layout->resolver||!layout->pltgot){touch_error="lazy-layout-unverified";return 0;}
 if(base>UINTPTR_MAX-24||layout->resolver>UINTPTR_MAX-base||layout->pltgot>UINTPTR_MAX-base-24||layout->dynamic>UINTPTR_MAX-base||current!=base+layout->resolver){touch_error="foreign-distance-owner";return 0;}
 uintptr_t got[3];int mode;
 if(!touch_slot_protection((void*)(base+layout->pltgot+8),path,&mode)||!touch_slot_protection((void*)(base+layout->pltgot+16),path,&mode)||!copy_self((void*)(base+layout->pltgot),got,sizeof got)){touch_error="lazy-got-unreadable";return 0;}
 void*h=dlopen(path,RTLD_NOLOAD|RTLD_LAZY);struct link_map*owner=NULL;
 if(!h){touch_error="lazy-link-map-unavailable";return 0;}
 int linked=dlinfo(h,RTLD_DI_LINKMAP,&owner)==0&&owner&&got[1]==(uintptr_t)owner;
 struct link_map header;memset(&header,0,sizeof header);
 linked=linked&&copy_self(owner,&header,sizeof header)&&header.l_addr==base&&(uintptr_t)header.l_ld==base+layout->dynamic;
 dlclose(h);
 if(!linked){touch_error="lazy-link-map-mismatch";return 0;}
 if(!touch_loader_code(got[2])){touch_error="lazy-loader-unverified";return 0;}
 return 1;
}
