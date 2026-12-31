from pathlib import Path as P
from zipfile import ZipFile, ZIP_STORED
import hashlib, json, os, re, struct
pkg=json.loads(P('package.json').read_text(encoding='utf-8'))
appid,v=pkg['appid'],pkg['version']
so='libs/arm64/libjsapi_bridge.so'
so_fps='libs/arm64/libjsapi_fpsctl.so'
so_rates='libs/arm64/libjsapi_fpsctl_rates117.so'
so_speaker='libs/arm64/libjsapi_speaker_control.so'
js=['app.js.bin','index.js.bin','about.js.bin','restore.js.bin','touch_restore.js.bin']
with ZipFile(appid+'.'+v.replace('.','_')+'.amr') as z:
    data={k:z.read(k) for k in z.namelist() if not k.endswith('/')}
m=json.loads(data.pop('manifest.json'))
assert re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+',v)
assert m['appid']==appid and m['version']==v and m['quickjs']==pkg['quickjs']
data[so]=P('src/'+so).read_bytes()
assert hashlib.md5(data[so]).hexdigest()=='596874907697fdbd1c8faed0bb34222f'
sos=[so]
assert P('src/'+so_fps).is_file()
if P('src/'+so_fps).is_file():
    b=P('src/'+so_fps).read_bytes()
    assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183)
    data[so_fps]=b
    sos.append(so_fps)
b=P('src/'+so_rates).read_bytes()
assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183)
identity=json.loads(P('native/fpsctl_rates117.identity.json').read_text())
assert hashlib.md5(b[identity['offset']:identity['offset']+identity['length']]).hexdigest()==identity['md5']
data[so_rates]=b;sos.append(so_rates)
assert P('src/'+so_speaker).is_file()
b=P('src/'+so_speaker).read_bytes()
assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183)
data[so_speaker]=b
sos.append(so_speaker)
so_touch='libs/arm64/libjsapi_touch_gain.so'
b=P('src/'+so_touch).read_bytes()
assert b[:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',b,16)==(3,183)
data[so_touch]=b;sos.append(so_touch)
assert all(data[k][0]==1 for k in js)
assist_stage=P(os.environ.get('ASSIST_STAGE','.build/assist'))
assets=['assist-device','assist-ca.pem','assets/speaker-route','assets/speaker-control.sh','assets/awake-helper','assets/pen-tip-guard','assets/internal-debug-device','assets/internal-lan-relay']
for name in assets:
    if name.startswith('assets/'):
        src=P(name)
        data[name]=src.read_bytes()
    else:
        data[name]=(assist_stage/name).read_bytes()
assert data['assist-device'][:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',data['assist-device'],16)==(2,183)
assert data['assets/speaker-route'][:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',data['assets/speaker-route'],16)==(2,183)
assert data['assets/speaker-control.sh'].startswith(b'#!/bin/sh')
assert data['assets/awake-helper'][:5]==b'\x7fELF\x02' and struct.unpack_from('<HH',data['assets/awake-helper'],16)==(2,183)
assert b'BEGIN CERTIFICATE' in data['assist-ca.pem']
assert b'PSBENCH' not in data[js[1]] and b'QA10' not in data[js[1]] and b'REVQA' not in data[js[1]] and b'HOLD108' in data[js[1]] and b'PS113' in data[js[1]] and b'driveFlip' in data[js[1]]
assert data['app_icon.png']==P('app_icon.png').read_bytes() and any(k.startswith('images/') for k in data)
assert all(k in js+sos+assets+['app_icon.png'] or k.startswith('images/') for k in data)
m['cert']={k:{'size':len(data[k]),'md5':hashlib.md5(data[k]).hexdigest()} for k in js+sos+assets}
data['manifest.json']=json.dumps(m,ensure_ascii=False,separators=(',',':')).encode()
out=P(appid+'.'+v+'.amr'); tmp=out.with_suffix('.building')
with ZipFile(tmp,'w',compression=ZIP_STORED) as z:
    for k,b in data.items():z.writestr(k,b)
with ZipFile(tmp) as z:
    assert z.testzip() is None
    for k,c in json.loads(z.read('manifest.json'))['cert'].items():
        b=z.read(k); assert c==dict(size=len(b),md5=hashlib.md5(b).hexdigest())
os.replace(tmp,out)
print('PASS AMR',out,out.stat().st_size,'bytes, cert='+str(len(m['cert']))+', bytecode=01, MD5',hashlib.md5(out.read_bytes()).hexdigest())
