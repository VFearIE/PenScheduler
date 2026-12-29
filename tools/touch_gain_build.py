from pathlib import Path
import subprocess,shutil,os,struct,hashlib
r=Path(__file__).resolve().parents[1];out=r/'.build/touch-gain';out.mkdir(parents=True,exist_ok=True);p=out/'libjsapi_touch_gain.so'
subprocess.run([os.environ.get('ZIG_EXE') or shutil.which('zig'),'cc','-target','aarch64-linux-gnu.2.17','-std=gnu11','-shared','-fPIC','-Os','-s','-fvisibility=hidden','-Wall','-Wextra','-Werror','-Wno-unused-parameter','-Wno-misleading-indentation','-I',str(r/'native'),'-o',str(p),str(r/'native/touch_gain.c'),'-ldl','-lm'],check=True)
b=p.read_bytes();assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183);shutil.copyfile(p,r/'src/libs/arm64'/p.name);print('PASS touch gain native',len(b),hashlib.sha256(b).hexdigest())
