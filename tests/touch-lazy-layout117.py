"""Real ELF cold resolver discovery, no native library execution or device I/O."""
from pathlib import Path
import os, runpy, struct, subprocess, tempfile
ROOT=Path(__file__).resolve().parents[1]
ELF=runpy.run_path(str(ROOT/'tests/touch-layout117.py'))['ELF']
SAMPLES=[
 ('P5',ROOT.parent/'transparency-research/libfalcon.so',(0x44b8f0,0x5605b8,0x330740,0x44c8b0,0x16f180,0x55efe8)),
 ('X7',ROOT.parent/'touch-explore/x7-libfalcon.so',(0x47c960,0xa0f520,0x33ae00,0x47d920,0x270a20,0xa0d6f0)),
 ('SpaceOne',ROOT.parent/'space-one-adaptation/space-one-libfalcon.so',(0x480c80,0xa28020,0x33fc80,0x481c40,0x275330,0xa26160))]
DRIVER=r'''
#include <stdio.h>
#include "touch_layout.h"
int main(int n,char**v){struct touch_layout l;if(n!=2)return 2;int ok=touch_layout_read_file(v[1],&l);printf("%d %lx %lx %lx %lx %lx %lx\n",ok,(unsigned long)l.distance,(unsigned long)l.slot,(unsigned long)l.nav,(unsigned long)l.engine,(unsigned long)l.resolver,(unsigned long)l.pltgot);return 0;}
'''
with tempfile.TemporaryDirectory(prefix='touch-lazy-layout117-') as td:
 td=Path(td);(td/'driver.c').write_text(DRIVER)
 subprocess.run([os.environ.get('CC','cc'),'-std=c11','-Wall','-Wextra','-Werror','-O2','-I'+str(ROOT/'native'),str(td/'driver.c'),'-o',str(td/'driver')],check=True)
 checks=0
 def check(label,data,expected):
  global checks
  (td/'fixture.so').write_bytes(data)
  r=subprocess.run([str(td/'driver'),str(td/'fixture.so')],text=True,capture_output=True,check=True)
  values=tuple(int(x,16) for x in r.stdout.split())
  assert values==expected,(label,values,expected);checks+=1
 for name,path,values in SAMPLES:
  b=path.read_bytes();e=ELF(b);good=(1,)+values;cold_denied=good[:5]+(0,0)
  check(name,b,good)
  check(name+' unrelated metadata',b+b'board=unknown,rk9999\0'+bytes(8192),good)
  moved=bytearray(b);newoff=(len(moved)+7)&~7;moved.extend(bytes(newoff-len(moved)));moved.extend(b[e.shoff:e.shoff+len(e.sh)*64]);struct.pack_into('<Q',moved,40,newoff)
  check(name+' moved section table',moved,good)
  def mutate(label,offset,data,expected=cold_denied):
   changed=bytearray(b);changed[offset:offset+len(data)]=data;check(name+' '+label,changed,expected)
  resolver=values[4];slot=values[1]
  for index in range(8):mutate('PLT0 word '+str(index),e.offset(resolver)+index*4,bytes(4))
  mutate('slot initial pointer to unrelated text',e.offset(slot),struct.pack('<Q',values[0]))
  mutate('slot initial pointer overflow',e.offset(slot),struct.pack('<Q',2**64-16))
  dy=next(s for s in e.sh if s[1]==6)
  tags={}
  for off in range(dy[4],dy[4]+dy[5],16):
   tag,value=struct.unpack_from('<qQ',b,off)
   if tag==0:break
   tags[tag]=off
  mutate('missing DT_PLTGOT',tags[3],struct.pack('<q',0x70000001))
  mutate('wrong DT_PLTGOT',tags[3]+8,struct.pack('<Q',values[5]+8))
  mutate('overflow DT_PLTGOT',tags[3]+8,struct.pack('<Q',2**64-8))
  rel=e.rel('_ZN7greenui31scroller_getSplineFlingDistanceEf')
  mutate('wrong relocation addend',rel+16,struct.pack('<Q',1),(0,0,0,0,0,0,0))
 print(f'PASS touch-lazy-layout117: {checks} real ELF cases, P5/X7/SpaceOne; metadata/address variation accepted, unknown lazy semantics denied')
