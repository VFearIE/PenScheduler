from pathlib import Path
import subprocess,hashlib,json,struct,shutil
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'.build/fps-rates';OUT.mkdir(parents=True,exist_ok=True)
lib=OUT/'libjsapi_fpsctl_rates117.so'
subprocess.run([shutil.which('zig') or 'zig','cc','-target','aarch64-linux-gnu.2.17','-shared','-fPIC','-Os','-s','-I',str(ROOT/'native'),'-o',str(lib),str(ROOT/'native/fpsctl_rates117.c'),'-ldl'],check=True)
b=lib.read_bytes();assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183)
i=json.loads((ROOT/'native/fpsctl_rates117.identity.json').read_text())
assert hashlib.md5(b[i['offset']:i['offset']+i['length']]).hexdigest()==i['md5'],'native identity drift: review build before updating admission'
shutil.copyfile(lib,ROOT/'src/libs/arm64'/lib.name)
print('PASS fpsctl_rates117 build + immutable identity',len(b),hashlib.sha256(b).hexdigest())
