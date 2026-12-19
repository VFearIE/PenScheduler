#!/usr/bin/env python3
from pathlib import Path
import hashlib, os, shutil, struct, subprocess
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'.build/speaker'
OUT.mkdir(parents=True,exist_ok=True)
zig=os.environ.get('ZIG_EXE') or shutil.which('zig')
if not zig: raise SystemExit('zig not found')
base=[zig,'cc','-target','aarch64-linux-gnu.2.17','-std=gnu11','-O2','-Wall','-Wextra','-Werror','-Wno-unused-parameter']
subprocess.run(base+['-s','-o',str(OUT/'speaker-route'),str(ROOT/'native/speaker/route.c')],check=True)
subprocess.run(base+['-s','-fPIC','-fvisibility=hidden','-shared','-Wno-cast-function-type','-o',str(OUT/'libjsapi_speaker_control.so'),str(ROOT/'native/speaker/jsapi.c'),'-Wl,-soname,libjsapi_speaker_control.so'],check=True)
for p in (OUT/'speaker-route',OUT/'libjsapi_speaker_control.so'):
 b=p.read_bytes(); assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<H',b,18)[0]==183 and struct.unpack_from('<H',b,16)[0] in ((2,3) if p.name=='speaker-route' else (3,))
 print(p.name,p.stat().st_size,hashlib.sha256(b).hexdigest())
