"""Local server-root administration; no TCP or private-key export."""
import json,os,socket,struct,threading,stat
from socketserver import UnixStreamServer,BaseRequestHandler

def start(broker,path):
    parent=os.path.dirname(path);info=os.stat(parent)
    if info.st_uid or info.st_mode&0o077:raise RuntimeError('private control parent required')
    try:
        info=os.lstat(path)
        if not stat.S_ISSOCK(info.st_mode) or info.st_uid:raise RuntimeError('unsafe existing control')
        os.unlink(path)
    except FileNotFoundError:pass
    class Control(BaseRequestHandler):
        def handle(self):
            _,uid,_=struct.unpack('3i',self.request.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            if uid:return
            self.request.settimeout(2);raw=b''
            while len(raw)<1024 and not raw.endswith(b'\n'):
                part=self.request.recv(1024-len(raw))
                if not part:return
                raw+=part
            try:
                data=json.loads(raw);action=data.get('action')
                if action not in ('list','status','stop','certificate'):raise ValueError('invalid action')
                result=broker.admin(action,data)
                self.request.sendall(json.dumps(result).encode()+b'\n')
            except Exception:self.request.sendall(b'{"error":"control rejected"}\n')
    service=UnixStreamServer(path,Control);os.chmod(path,0o600)
    thread=threading.Thread(target=service.serve_forever,daemon=True,name='internal-root-control');thread.start();return service
