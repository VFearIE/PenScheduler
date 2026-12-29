/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef TOUCH_LAYOUT_H
#define TOUCH_LAYOUT_H
#include <elf.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>
#include <fcntl.h>
typedef unsigned char tl_b;
typedef uint64_t tl_u;
typedef uint32_t tl_w;
typedef size_t tl_z;
typedef Elf64_Shdr tl_s;
typedef Elf64_Sym tl_y;
typedef Elf64_Rela tl_r;
typedef Elf64_Phdr t_ph;
typedef Elf64_Ehdr tl_e;
typedef Elf64_Dyn tl_dyn;
enum {T0=0x94000000,T1=0xd65f03c0,T2=0x90000000,T3=0xa94153f3,T4=0xa8c47bfd,T5=0x910003fd,T6=0xaa1303e0,T7=0xf9000674,T8=0xf94013f5};
#define TL static inline
#define TLF "_ZN6falcon"
#define TLG "_ZN7greenui"
struct touch_layout { uintptr_t distance,slot,nav,engine; const char *name; uintptr_t ctor,handler,app,plt,resolver,pltgot,dynamic; };
typedef struct tl_file {const tl_b *b; tl_e h; tl_s sy,st,dy;} tl_f;
TL int t_rng(tl_u a,tl_u z,tl_u n){return a<=n&&z<=n-a;}
TL tl_w t_w(const void *p){tl_w w;memcpy(&w,p,4);return w;}
TL tl_s t_sh(const tl_f*f,tl_z i){tl_s s;memcpy(&s,f->b+f->h.e_shoff+i*sizeof s,sizeof s);return s;}
TL const tl_b *t_va(const tl_f*f,tl_u a,tl_u z,unsigned flags){
const tl_b *r=NULL;
for(tl_z i=0;i<f->h.e_phnum;i++){t_ph p;memcpy(&p,f->b+f->h.e_phoff+i*sizeof p,sizeof p);
if(p.p_type==PT_LOAD&&a>=p.p_vaddr&&t_rng(a-p.p_vaddr,z,p.p_filesz)&&(p.p_flags&flags)==flags&&(!(flags&PF_W)||!(p.p_flags&PF_X))){if(r)return NULL;r=f->b+p.p_offset+(a-p.p_vaddr);}}
return r;
}
TL tl_y t_sym(const tl_f*f,tl_z i){tl_y s;memcpy(&s,f->b+f->sy.sh_offset+i*sizeof s,sizeof s);return s;}
TL int t_find(const tl_f*f,const char*n,tl_y*out,tl_z*idx){
int found=0;for(tl_z i=0;i<f->sy.sh_size/24;i++){tl_y s=t_sym(f,i);
if(s.st_name>=f->st.sh_size||!memchr(f->b+f->st.sh_offset+s.st_name,0,f->st.sh_size-s.st_name))return 0;
if(!strcmp((const char*)f->b+f->st.sh_offset+s.st_name,n)){if(found++)return 0;*out=s;*idx=i;}}
return found;
}
TL int t_func(const tl_f*f,const char*n,tl_z bytes,tl_y*s){tl_z i;
return t_find(f,n,s,&i)&&s->st_shndx>0&&s->st_shndx<f->h.e_shnum&&s->st_size==bytes&&
ELF64_ST_TYPE(s->st_info)==STT_FUNC&&ELF64_ST_BIND(s->st_info)==STB_GLOBAL&&!(s->st_value&3)&&t_va(f,s->st_value,bytes,PF_R|PF_X);
}
TL int t_rel(const tl_f*f,const char*n,unsigned type,tl_u*slot){
tl_y s;tl_z idx=0;if(!t_find(f,n,&s,&idx))return 0;int found=0;
for(tl_z k=0;k<f->h.e_shnum;k++){tl_s t=t_sh(f,k);if(t.sh_type!=SHT_RELA)continue;
for(tl_z j=0;j<t.sh_size;j+=24){tl_r r;memcpy(&r,f->b+t.sh_offset+j,sizeof r);
if(ELF64_R_SYM(r.r_info)==idx){if(found++||ELF64_R_TYPE(r.r_info)!=type||(type==R_AARCH64_JUMP_SLOT&&!(t.sh_flags&SHF_INFO_LINK))||r.r_addend||r.r_offset%8||!t_va(f,r.r_offset,8,PF_R|PF_W))return 0;*slot=r.r_offset;}}}
if(!found)return 0;
for(tl_z k=0;k<f->h.e_shnum;k++){tl_s t=t_sh(f,k);if(t.sh_type!=SHT_RELA)continue;
for(tl_z j=0;j<t.sh_size;j+=24){tl_r r;memcpy(&r,f->b+t.sh_offset+j,sizeof r);if(r.r_offset==*slot&&ELF64_R_SYM(r.r_info)!=idx)return 0;}}
return 1;
}
TL int t_add(tl_u a,int64_t d,tl_u*out){
if(d<0){tl_u v=(tl_u)(-(d+1))+1;if(v>a)return 0;*out=a-v;}else{if((tl_u)d>UINT64_MAX-a)return 0;*out=a+(tl_u)d;}return 1;
}
TL int64_t t_sign(tl_u v,unsigned bits){return (int64_t)(v&((UINT64_C(1)<<(bits-1))-1))-(int64_t)(v&(UINT64_C(1)<<(bits-1)));}
TL int t_page(tl_u pc,tl_w w,tl_u*out){return (w&0x9f000000)==T2&&t_add(pc&~UINT64_C(4095),t_sign(((w>>5)&0x7ffff)*4+((w>>29)&3),21)*4096,out);}
TL int t_pair(const tl_f*f,tl_u pc,tl_z a,tl_z b,unsigned scale,tl_u*out){
const tl_b*p=t_va(f,pc,b*4+4,PF_R|PF_X);tl_u page;
return p&&t_page(pc+a*4,t_w(p+a*4),&page)&&t_add(page,(int64_t)(((t_w(p+b*4)>>10)&4095)*scale),out);
}
TL int t_plt(const tl_f*f,tl_u a,const char*n){
const tl_b*p=t_va(f,a,16,PF_R|PF_X);tl_u page,slot;
if(!p||!t_rel(f,n,R_AARCH64_JUMP_SLOT,&slot))return 0;
tl_w w=t_w(p),l=t_w(p+4),d=t_w(p+8);
return (w&0x9f00001f)==0x90000010&&(l&0xffc003ff)==0xf9400211&&
(d&0xffc003ff)==0x91000210&&t_w(p+12)==0xd61f0220&&t_page(a,w,&page)&&
t_rng(page,((d>>10)&4095),UINT64_MAX)&&t_rng(page,((l>>10)&4095)*8,UINT64_MAX)&&page+((l>>10)&4095)*8==slot&&page+((d>>10)&4095)==slot;
}
TL int t_call(const tl_f*f,tl_u pc,const char*n){
const tl_b*p=t_va(f,pc,4,PF_R|PF_X);tl_u target;
return p&&t_add(pc,t_sign(t_w(p)&0x3ffffff,26)*4,&target)&&t_plt(f,target,n);
}
TL int t_match(const tl_f*f,tl_u a,const tl_w*t,tl_z n,const tl_b*imm,tl_z ni,const char*const*calls){
const tl_b*p=t_va(f,a,n*4,PF_R|PF_X);if(!p)return 0;tl_z ci=0;
for(tl_z i=0;i<n;i++){tl_w w=t_w(p+i*4),v=t[i];
if(v==T0||v==0x14000000){if((w&0xfc000000)!=v||!t_call(f,a+i*4,calls[ci++]))return 0;w&=0xfc000000;}
else if((v&0x9f000000)==T2)w&=0x9f00001f;
for(tl_z j=0;j<ni;j++)if(i==imm[j])w&=~0x3ffc00;
if(w!=v)return 0;
}return 1;
}
static const tl_w tl_d[]={
0xa9bf7bfd,T5,T0,T2,0xfd400001,0x1e610800,T0,T2,0xfd400001,0xa8c17bfd,0x1e610800,T1
};
static const tl_w tl_nav[]={
0xa9bc7bfd,T5,0xa90153f3,0xa9025bf5,0xaa0003f5,0xa90363f7,T0,0x90000003,0x91000063,0xaa0103e2,0xaa0103f3,0xaa0003f4,0xaa0003e1,0xaa1503e0,T0,0xaa0103f6,0xaa0003f7,0x52800022,T0,0xaa0003f8,0x310032df,0x540000c9,0xb94002e0,0x51000400,0xb90002e0,0x7100001f,0x5400030d,0x3100327f,0x540000c9,0xb9400280,0x51000400,0xb9000280,0x7100001f,0x540000ed,0xaa1803e0,T3,0xa9425bf5,0xa94363f7,T4,T1,0xaa1403e1,0xaa1303e2,0xaa1503e0,T0,0xaa1803e0,T3,0xa9425bf5,0xa94363f7,T4,T1,0xaa1703e1,0xaa1603e2,0xaa1503e0,T0,0x17ffffe5
};
static const tl_w tl_ctor[]={
0xa9be7bfd,T5,0xf9000bf3,0xaa0103f3,0xf9400421,0xa9007c13,0xf900081f,0x91002020,T0,0xf9400660,0xf9400bf3,0x91003000,0xa8c27bfd,0x14000000
};
static const tl_w tl_h[]={
0xf9000001,T1
};
static const tl_w tl_p[]={
0xa9bc7bfd,0x91004103,T5,0xa90153f3,0xf9401c14,0xf90013f5,0xf9000103,0xf9401815,0xab1402bf,0xfa401aa0,0x540005a0,0xf9001ff4,0xaa0803f3,0xf1003e9f,0x54000288,0xf100069f,0x54000141,0x394002a0,0x39004100,T6,T7,0x3834687f,T3,T8,T4,T1,0xb5000214,T7,T6,0x3834687f,T3,T8,T4,T1,0x9100e3e1,0xaa0803e0,0xd2800002,T0,0xaa0003e3,0xf9000260,0xf9401fe1,0xf9000a61,0xaa1403e2,0xaa1503e1,0xaa0303e0,T0,0xf9400263,T6,0xf9401ff4,T7,0x3834687f,T3,T8,T4,T1,T2,0x91000000,T0
};
static const tl_w tl_x[]={
0xa9bc7bfd,0x90000001,T5,0xf9400022,0xaa0003e1,0xa90153f3,0x91004100,0xf9401c34,0xf90013f5,0xf9400043,0xf9001fe3,0xd2800003,0xf9000100,0xf9401835,0xab1402bf,0xfa401aa0,0x540004e0,0xf9001bf4,0xaa0803f3,0xf1003e9f,0x540002a8,0xf100069f,0x54000221,0x394002a1,0x39004101,0x90000001,T7,0x3834681f,0xf9400021,0xf9401fe0,0xf9400022,0xeb020000,0xd2800002,0x540002a1,T6,T3,T8,T4,T1,0xb4fffe54,0x14000008,0x9100c3e1,0xaa0803e0,0xd2800002,T0,0xf9401be1,0xf9000260,0xf9000a61,0xaa1403e2,0xaa1503e1,T0,0xf9400260,0xf9401bf4,0x17ffffe4,T0,T2,0x91000000,T0
};
TL int t_open(tl_f*f,const void*b,tl_z n){
if(!b||n<sizeof f->h)return 0;
memset(f,0,sizeof *f);f->b=b;memcpy(&f->h,b,sizeof f->h);tl_e*h=&f->h;
if(memcmp(h->e_ident,"\177ELF\2\1\1",7)||h->e_machine!=EM_AARCH64||h->e_type!=ET_DYN||h->e_version!=EV_CURRENT||h->e_ehsize!=64||h->e_phentsize!=56||h->e_shentsize!=64||!h->e_phnum||h->e_phnum==PN_XNUM||!h->e_shnum||h->e_shstrndx>=h->e_shnum||!t_rng(h->e_phoff,(tl_u)h->e_phnum*56,n)||!t_rng(h->e_shoff,(tl_u)h->e_shnum*64,n))return 0;
for(tl_z i=0;i<h->e_phnum;i++){t_ph p;memcpy(&p,f->b+h->e_phoff+i*56,56);if(!t_rng(p.p_offset,p.p_filesz,n)||p.p_filesz>p.p_memsz||p.p_vaddr>UINT64_MAX-p.p_memsz||(p.p_align>1&&((p.p_align&(p.p_align-1))||p.p_vaddr%p.p_align!=p.p_offset%p.p_align)))return 0;}
unsigned sy=0,dy=0;tl_z si=0;tl_s re={0},jp={0};
for(tl_z i=0;i<h->e_shnum;i++){tl_s s=t_sh(f,i);if((s.sh_type!=SHT_NOBITS&&!t_rng(s.sh_offset,s.sh_size,n))||s.sh_addr>UINT64_MAX-s.sh_size)return 0;
if(s.sh_type==SHT_DYNSYM){if(sy++)return 0;f->sy=s;si=i;}
if(s.sh_type==SHT_DYNAMIC){if(dy++)return 0;f->dy=s;}}
if(!sy||!dy||f->sy.sh_entsize!=24||f->sy.sh_size%24||f->sy.sh_link>=h->e_shnum)return 0;
f->st=t_sh(f,f->sy.sh_link);if(f->st.sh_type!=SHT_STRTAB||!f->st.sh_size)return 0;
for(tl_z i=0;i<h->e_shnum;i++){tl_s s=t_sh(f,i);if(s.sh_type==SHT_REL)return 0;if(s.sh_type==SHT_RELA){if(s.sh_entsize!=24||s.sh_size%24||s.sh_link!=si||t_va(f,s.sh_addr,s.sh_size,PF_R)!=f->b+s.sh_offset)return 0;
if(s.sh_flags&SHF_INFO_LINK){if(jp.sh_size)return 0;jp=s;}else{if(re.sh_size)return 0;re=s;}
for(tl_z j=0;j<s.sh_size;j+=24){tl_r r;memcpy(&r,f->b+s.sh_offset+j,24);if(ELF64_R_SYM(r.r_info)>=f->sy.sh_size/24||!t_va(f,r.r_offset,8,PF_R))return 0;}}}
tl_u tags[]={DT_SYMTAB,DT_STRTAB,DT_SYMENT,DT_STRSZ,DT_RELAENT,DT_RELA,DT_RELASZ,DT_JMPREL,DT_PLTRELSZ,DT_PLTREL},vals[]={f->sy.sh_addr,f->st.sh_addr,24,f->st.sh_size,24,re.sh_addr,re.sh_size,jp.sh_addr,jp.sh_size,DT_RELA};unsigned seen=0;
if(f->dy.sh_entsize!=16||f->dy.sh_size%16||!t_va(f,f->dy.sh_addr,f->dy.sh_size,PF_R))return 0;
int end=0;for(tl_z j=0;j<f->dy.sh_size;j+=16){tl_dyn d;memcpy(&d,f->b+f->dy.sh_offset+j,16);if(d.d_tag==DT_NULL){end=1;break;}for(tl_z k=0;k<10;k++)if((tl_u)d.d_tag==tags[k]){if((seen&(1u<<k))||d.d_un.d_val!=vals[k])return 0;seen|=1u<<k;}}
return end&&seen==1023&&re.sh_size&&jp.sh_size&&t_va(f,f->sy.sh_addr,f->sy.sh_size,PF_R)==f->b+f->sy.sh_offset&&t_va(f,f->st.sh_addr,f->st.sh_size,PF_R)==f->b+f->st.sh_offset;
}
/* GNU AArch64 PLT0: derive addresses from dynamic metadata and relocation
 * ordering, never a board name or a fixed code/GOT address. */
TL int t_lazy(const tl_f*f,tl_u slot,tl_u plt,tl_u*resolver,tl_u*got){
 unsigned seen=0;tl_u jump=0,bytes=0;
 for(tl_z j=0;j<f->dy.sh_size;j+=16){tl_dyn d;memcpy(&d,f->b+f->dy.sh_offset+j,16);if(d.d_tag==DT_NULL)break;
  if(d.d_tag==DT_PLTGOT){if(seen&1)return 0;seen|=1;*got=d.d_un.d_val;}
  if(d.d_tag==DT_JMPREL){if(seen&2)return 0;seen|=2;jump=d.d_un.d_val;}
  if(d.d_tag==DT_PLTRELSZ){if(seen&4)return 0;seen|=4;bytes=d.d_un.d_val;}
 }
 if(seen!=7||*got%8||!t_va(f,*got,24,PF_R|PF_W)||!t_rng(*got,24,UINT64_MAX)||slot<*got+24)return 0;
 const tl_b*r=t_va(f,jump,bytes,PF_R),*initial=t_va(f,slot,8,PF_R|PF_W);if(!r||!initial||bytes%24)return 0;
 tl_z index=0,found=0;
 for(tl_z j=0;j<bytes;j+=24){tl_r rel;memcpy(&rel,r+j,24);if(rel.r_offset>=*got&&rel.r_offset<*got+24)return 0;if(rel.r_offset==slot){if(found++)return 0;index=j/24;}}
 if(found!=1||index>(UINT64_MAX-32)/16||!t_rng(*got+24,index*8,UINT64_MAX)||slot!=*got+24+index*8)return 0;
 memcpy(resolver,initial,8);if(*resolver%16||!t_rng(*resolver,32+index*16,UINT64_MAX)||plt!=*resolver+32+index*16)return 0;
 const tl_b*p=t_va(f,*resolver,32,PF_R|PF_X);tl_u page,load,add;
 if(!p||t_w(p)!=0xa9bf7bf0||(t_w(p+4)&0x9f00001f)!=0x90000010||
    (t_w(p+8)&0xffc003ff)!=0xf9400211||(t_w(p+12)&0xffc003ff)!=0x91000210||t_w(p+16)!=0xd61f0220||
    t_w(p+20)!=0xd503201f||t_w(p+24)!=0xd503201f||t_w(p+28)!=0xd503201f||
    !t_page(*resolver+4,t_w(p+4),&page)||!t_add(page,((t_w(p+8)>>10)&4095)*8,&load)||
    !t_add(page,(t_w(p+12)>>10)&4095,&add)||load!=*got+16||add!=load)return 0;
 return 1;
}
TL int touch_layout_discover(const void*elf,size_t size,struct touch_layout*out){
if(!out)return 0;
memset(out,0,sizeof *out);tl_f f;tl_y d,n,e,c,h,a;tl_u slot,v;
const char*dist=TLG "31scroller_getSplineFlingDistanceEf";
const char*dec=TLG "30scroller_getSplineDecelerationEf";
const char*create="_ZNSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEE9_M_createERmm";
const char*thrower="_ZSt19__throw_logic_errorPKc";
if(!t_open(&f,elf,size)||!t_func(&f,dist,48,&d)||!t_func(&f,TLF "14getJSNavigatorEP9JSContext",220,&n)||!t_func(&f,TLG "8Scroller22getSplineFlingDistanceEf",4,&e)||!t_func(&f,TLF "11JSNavigatorC1EPNS_9FalconAppE",56,&c)||!t_func(&f,TLF "18JSNavigatorHandlerC1EPNS_11JSNavigatorE",8,&h)||!t_func(&f,"_ZNK6falcon9FalconApp10getAppNameB5cxx11Ev",232,&a)||!t_rel(&f,dist,R_AARCH64_JUMP_SLOT,&slot))return 0;
const tl_b di[]={4,8},ni[]={8},pi[]={56},xi[]={3,28,56};
const char*dc[]={dec,"exp"},*nc[]={"JS_GetGlobalObject","JS_GetPropertyStr","JS_GetOpaque","__JS_FreeValue","__JS_FreeValue"},*cc[]={"jquick_atomic_inc","jquick_atomic_inc"},*pc[]={create,"memcpy",thrower},*xc[]={create,"memcpy","__stack_chk_fail",thrower},*ec[]={dist};
const tl_w branch[]={0x14000000};
if(!t_match(&f,d.st_value,tl_d,12,di,2,dc)||!t_match(&f,n.st_value,tl_nav,55,ni,1,nc)||!t_match(&f,c.st_value,tl_ctor,14,NULL,0,cc)||!t_match(&f,h.st_value,tl_h,2,NULL,0,NULL)||!t_match(&f,e.st_value,branch,1,NULL,0,ec))return 0;
const tl_b*p;
if(!t_pair(&f,n.st_value,7,8,1,&v)||(p=t_va(&f,v,12,PF_R))==NULL||memcmp(p,"__NAVIGATOR",12))return 0;
const unsigned pairs[][3]={{3,4,8},{7,8,8}};const tl_u constants[]={UINT64_C(0x3ffbc7c09563f34a),UINT64_C(0x408852d2e0000000)};
for(tl_z i=0;i<2;i++){tl_u value;if(!t_pair(&f,d.st_value,pairs[i][0],pairs[i][1],8,&v)||(p=t_va(&f,v,8,PF_R))==NULL)return 0;memcpy(&value,p,8);if(value!=constants[i])return 0;}
int ap=t_match(&f,a.st_value,tl_p,58,pi,1,pc);if(!ap&&!t_match(&f,a.st_value,tl_x,58,xi,3,xc))return 0;
if(!t_pair(&f,a.st_value,55,56,1,&v)||(p=t_va(&f,v,40,PF_R))==NULL||memcmp(p,"basic_string::_M_construct null not valid",40))return 0;
if(!ap){tl_u g,t;if(!t_rel(&f,"__stack_chk_guard",R_AARCH64_GLOB_DAT,&g)||!t_pair(&f,a.st_value,1,3,8,&v)||v!=g||!t_pair(&f,a.st_value,25,28,8,&t)||t!=g)return 0;}
*out=(struct touch_layout){.distance=d.st_value,.slot=slot,.nav=n.st_value,.engine=e.st_value,.ctor=c.st_value,.handler=h.st_value,.app=a.st_value};tl_w bw=t_w(t_va(&f,e.st_value,4,PF_R|PF_X));if(!t_add(e.st_value,t_sign(bw&0x3ffffff,26)*4,&v)){memset(out,0,sizeof *out);return 0;}out->plt=v;out->dynamic=f.dy.sh_addr;out->name="ELF";
/* Fully resolved slots need no PLT0. An unfamiliar lazy ABI stays ineligible. */
tl_u resolver=0,got=0;if(t_lazy(&f,slot,v,&resolver,&got)){out->resolver=resolver;out->pltgot=got;}return 1;
}
TL int touch_layout_read_file(const char*path,struct touch_layout*out){
if(!out)return 0;
memset(out,0,sizeof *out);if(!path)return 0;int fd=open(path,O_RDONLY);if(fd<0)return 0;struct stat a,b;int ok=0;
if(!fstat(fd,&a)&&S_ISREG(a.st_mode)&&a.st_size>0&&a.st_size<=64*1024*1024){tl_z n=(tl_z)a.st_size,z=0;tl_b*p=malloc(n);if(p){while(z<n){ssize_t r=read(fd,p+z,n-z);if(r<=0)break;z+=(tl_z)r;}if(z==n&&!fstat(fd,&b)&&a.st_dev==b.st_dev&&a.st_ino==b.st_ino&&a.st_size==b.st_size&&a.st_mtime==b.st_mtime&&a.st_ctime==b.st_ctime)ok=touch_layout_discover(p,n,out);free(p);}}close(fd);return ok;
}
#undef TLF
#undef TLG
#undef TL
#endif
