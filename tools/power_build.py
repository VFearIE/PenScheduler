#!/usr/bin/env python3
"""Build standalone exact-profile shared keepawake helper, no deployment."""
import argparse,hashlib,json,os,platform,shutil,struct,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--out',required=True,type=Path);p.add_argument('--cc',default=os.environ.get('CC'));p.add_argument('--zig',default=os.environ.get('ZIG_EXE') or shutil.which('zig'));a=p.parse_args()
if a.cc:compiler=[a.cc]
elif a.zig:compiler=[a.zig,'cc','-target','aarch64-linux-musl']
elif platform.machine() in ('aarch64','arm64') and shutil.which('gcc'):compiler=['gcc']
else:raise SystemExit('Set ZIG_EXE / --zig for cross build, or --cc aarch64 musl compiler')
a.out.mkdir(parents=True,exist_ok=True)
target=a.out/'awake-helper'
subprocess.run(compiler+['-static','-std=c11','-Os','-g0','-s','-Wall','-Wextra','-Werror','-Wno-misleading-indentation','-o',str(target),str(ROOT/'native/power/awake.c'),str(ROOT/'native/power/profiles.c')],check=True)
b=target.read_bytes()
if b[:5]!=b'\x7fELF\x02' or struct.unpack_from('<HH',b,16)!=(2,183):raise SystemExit('Expected ELF64 aarch64 static executable')
# No PT_INTERP: safe on both stock libc generations.
phoff=struct.unpack_from('<Q',b,32)[0];size,count=struct.unpack_from('<HH',b,54)
if any(struct.unpack_from('<I',b,phoff+i*size)[0]==3 for i in range(count)):raise SystemExit('Unexpected dynamic interpreter')
target.chmod(0o700)
from power_profiles import PROFILE_SPECS
m={'target':'aarch64-linux-musl','static':True,'size':len(b),'sha256':hashlib.sha256(b).hexdigest(),'profiles':[spec[1] for spec in PROFILE_SPECS]}
m['sources']={str(path.relative_to(ROOT)):{'size':path.stat().st_size,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()} for path in (ROOT/'native/power/awake.c',ROOT/'native/power/input_config_match.h',ROOT/'native/power/profiles.c',ROOT/'native/power/profiles.h',ROOT/'tools/power_profiles.py',ROOT/'tools/power_build.py')}
(a.out/'power-manifest.json').write_text(json.dumps(m,indent=2)+'\n');print(json.dumps(m))
