from pathlib import Path
import subprocess,os,argparse,shutil,struct,platform
r=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,default=r/'.build/power-key-check');a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
if platform.machine() in ('aarch64','arm64'):
 cc=[os.environ.get('CC') or shutil.which('gcc') or 'cc']
else:
 zig=os.environ.get('ZIG_EXE') or shutil.which('zig')
 if not zig:raise SystemExit('Set ZIG_EXE to build aarch64 power-key-check')
 cc=[zig,'cc','-target','aarch64-linux-musl']
bin=a.out/'power-key-check'
subprocess.run(cc+['-static','-std=c11','-Os','-s','-Wall','-Wextra','-Werror','-o',str(bin),str(r/'native/power_key_check.c')],check=True)
b=bin.read_bytes();assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(2,183)
bin.chmod(0o700);print('PASS static aarch64 power-key-check',len(b))
