"""客户端诊断模块到本地 HTTP 解析器的内存联调，不访问网络。"""
import io, json, os, subprocess, sys, secrets, tempfile, time
from pathlib import Path
from types import SimpleNamespace
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'server'))
from server import State, Handler
js=r'''
import fs from 'node:fs'
const lib=fs.readFileSync('src/lib/report.js')
const {collectInfo,utf8,hmacSha256,toHex}=await import('data:text/javascript;base64,'+lib.toString('base64'))
const scenario=['mode: "280x936": 60 30000','"width":936\n"height":280\nTARGET=48','FUTURE_Atlas9_V4\nOK=1\nCPU=0-3']
const info=await collectInfo(()=>scenario.shift())
info.app.version=JSON.parse(fs.readFileSync('package.json')).version
info.user_note="中文 ' 换行\n第二行"
info.fps.probe={ok:true,ticks10:69,ticks60:254,ratio:3.68,effective:true}
const body=JSON.stringify(info),ts=String(Math.floor(Date.now()/1000))
const sig=toHex(hmacSha256(utf8(fs.readFileSync(0,'utf8')),utf8(body+ts)))
process.stdout.write('POST /api/upload HTTP/1.0\r\nContent-Length: '+utf8(body).length+'\r\nX-Timestamp: '+ts+'\r\nX-Signature: '+sig+'\r\n\r\n'+body)
'''
key=secrets.token_hex(24)
request=subprocess.run(['node','--input-type=module','-e',js],input=key.encode(),capture_output=True,cwd=root,check=True).stdout
with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
    state=State({'PENLOG_SECRET':key,'PENLOG_ADMIN_PASSWORD':secrets.token_hex(16)},Path(tmp))
    out=io.BytesIO()
    transport=SimpleNamespace(settimeout=lambda t:None,makefile=lambda *a:io.BytesIO(request),sendall=out.write)
    Handler(transport,('127.0.0.1',0),SimpleNamespace(state=state))
    headers,response=out.getvalue().split(b'\r\n\r\n',1)
    assert b'200 OK' in headers
    data=state.store.detail(json.loads(response)['id'])['data']
    assert data==json.loads(request.split(b'\r\n\r\n',1)[1])
    row,=state.store.index()
    assert row['model']=='FUTURE_Atlas9_V4' and row['vrefresh']==60 and row['app_version']=='1.0.9'
    print('PASS JS report -> Python HTTP 200, unknown board, UTF-8 roundtrip, payload identical')
