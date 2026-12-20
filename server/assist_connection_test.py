"""Local bounded-wait and real TLS/TCP reuse checks; no pens or production."""
import contextlib
import os
from pathlib import Path
import secrets
import ssl
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request
from assist import Broker, Reject, Server, Handler, LONGPOLL_SLOTS, LEASE
from assist_test import wire

ROOT = Path(__file__).resolve().parents[1]

class LongPoll(unittest.TestCase):
    def setUp(self):
        self.op=secrets.token_urlsafe(32);self.b=Broker(self.op)
        self.a=wire(self.b.device('register',{},'192.0.2.1'))
        self.d=self.b.developer('pair',{'code':self.a['code']},self.op,'192.0.2.2')
        self.reply=[];self.errors=[]
    def data(self,seq=1,**more):
        return dict(session=self.a['session'],token=self.a['token'],seq=str(seq),**more)
    def launch(self,a=None):
        a=a or self.a
        def run():
            try:
                meta={};text=self.b.device('poll',dict(session=a['session'],token=a['token'],seq='1',wait='10'),'192.0.2.1',meta)
                self.reply.append((wire(text),meta))
            except Reject as exc:self.errors.append(exc.status)
        t=threading.Thread(target=run);t.start();return t
    def waiting(self,count):
        until=time.monotonic()+2
        while time.monotonic()<until:
            with self.b.lock:
                if len(self.b.waiting)==count:return
            time.sleep(.005)
        self.fail('waiter count')
    def stop_all(self):
        with self.b.lock:self.b.sessions.clear();self.b.changed.notify_all()
    def test_command_wakes_without_locking_or_replay(self):
        t=self.launch();self.waiting(1);begun=time.monotonic()
        c=self.b.developer('command',dict(self.d,script='printf test',request_id='a'*20),self.op,'192.0.2.2')
        t.join(1);self.assertFalse(t.is_alive());self.assertLess(time.monotonic()-begun,1)
        self.assertEqual(self.reply[0][0]['command'],c['command']);self.assertEqual(self.reply[0][1]['X-PenAssist-TTL'],'request')
        self.assertEqual(wire(self.b.device('poll',self.data(2),'192.0.2.1'))['command'],'-')
        self.assertFalse(self.b.waiting)
    def test_stop_renew_and_management_revoke_wake(self):
        for action in ('stop','renew','management-stop'):
            with self.subTest(action=action):
                self.setUp();t=self.launch();self.waiting(1)
                if action=='stop':self.b.developer('stop',self.d,self.op,'192.0.2.2')
                elif action=='renew':self.b.device('renew',self.data(2),'192.0.2.1')
                else:
                    import assist_management
                    class Managed(Broker):pass
                    assist_management.install(Managed,Reject)
                    Managed.developer(self.b,'management-stop',self.d,self.op,'127.0.0.1')
                t.join(1);self.assertFalse(t.is_alive());self.assertIn(self.errors[0],(401,409));self.assertFalse(self.b.waiting)
    def test_capacity_16_and_control_requests_remain_available(self):
        registrations=[self.a]
        for n in range(LONGPOLL_SLOTS):registrations.append(wire(self.b.device('register',{},'192.0.3.'+str(n))))
        threads=[self.launch(a) for a in registrations[:LONGPOLL_SLOTS]]
        try:
            self.waiting(LONGPOLL_SLOTS);meta={};a=registrations[-1];begun=time.monotonic()
            self.b.device('poll',dict(session=a['session'],token=a['token'],seq='1',wait='10'),'192.0.3.99',meta)
            self.assertEqual(meta['X-PenAssist-Poll'],'fallback');self.assertLess(time.monotonic()-begun,.5)
            self.assertEqual(self.b.developer('status',self.d,self.op,'192.0.2.2')['state'],'paired')
        finally:
            self.stop_all()
            for t in threads:t.join(2)
        self.assertFalse(self.b.waiting)
    def test_superseded_poll_never_delivers_or_reauthenticates_seq(self):
        t=self.launch();self.waiting(1)
        self.b.device('poll',self.data(2),'192.0.2.1');t.join(1)
        self.assertEqual(self.errors,[409]);self.assertEqual(self.b.sessions[self.a['session']]['seq'],2)
    def test_wait_validation_and_old_protocol(self):
        for value in ('11','-1','1.0','01','',None,10):
            with self.assertRaises(Reject):self.b.device('poll',self.data(wait=value),'192.0.2.1')
        meta={};begun=time.monotonic();text=self.b.device('poll',self.data(),'192.0.2.1',meta)
        self.assertLess(time.monotonic()-begun,.1);self.assertEqual(meta,{});self.assertEqual(len(text.splitlines()),10)
    def test_ttl_is_at_acceptance_and_seen_is_not_synthetic(self):
        meta={};s=self.b.sessions[self.a['session']];s['expires']=self.b.clock()+10
        begun=time.monotonic();text=self.b.device('poll',self.data(wait='1'),'192.0.2.1',meta)
        self.assertGreater(time.monotonic()-begun,.9);self.assertGreaterEqual(wire(text)['remaining'],9)
        self.assertGreater(self.b.clock()-s['seen'],.9)
        self.assertLess(s['expires']-self.b.clock(),9)
    def test_hard_expiry_releases_slot(self):
        self.b.sessions[self.a['session']]['expires']=self.b.clock()+.15
        t=self.launch();t.join(1);self.assertFalse(t.is_alive());self.assertEqual(self.errors,[401]);self.assertFalse(self.b.waiting)
    def test_spurious_notify_does_not_complete_wait_or_extend_ttl(self):
        t=self.launch();self.waiting(1);s=self.b.sessions[self.a['session']];expires=s['expires'];seen=s['seen']
        for _ in range(5):
            with self.b.lock:self.b.changed.notify_all()
            time.sleep(.01)
        self.assertTrue(t.is_alive());self.assertEqual(s['seen'],seen);self.assertEqual(s['expires'],expires)
        self.stop_all();t.join(1)

class TLSReuse(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.geteuid()!=0:raise unittest.SkipTest('requires disposable root sandbox')
        cls.tmp=tempfile.TemporaryDirectory(prefix='assist-reuse-');cls.dir=Path(cls.tmp.name)
        cls.worker=cls.dir/'worker';cls.binary=cls.dir/'device'
        subprocess.run(['cc','-std=c11','-O2','-Wall','-Wextra','-Werror','-Wno-deprecated-declarations','-o',str(cls.worker),str(ROOT/'tools/assist_transport.c'),'-ldl'],check=True,capture_output=True)
        subprocess.run(['cc','-DASSIST_POWER_TRANSPORT_TEST','-std=c11','-O2','-Wall','-Wextra','-Werror','-o',str(cls.binary),str(ROOT/'tools/assist_device.c')],check=True,capture_output=True)
        worker=cls.worker.read_bytes();cls.binary.write_bytes(cls.binary.read_bytes()+worker+b'PSATRN12'+struct.pack('<Q',len(worker)))
        cls.cert=cls.dir/'cert.pem';cls.key=cls.dir/'key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(cls.key),'-out',str(cls.cert)],check=True,capture_output=True)
    @classmethod
    def tearDownClass(cls):cls.tmp.cleanup()
    def setUp(self):
        self.op=secrets.token_urlsafe(32);self.b=Broker(self.op);self.connections=0;self.requests=[];self.force_close=False;owner=self
        # Model the public Caddy/CF persistent frontend. Production broker keeps
        # Connection: close and 32 thread slots; only this test adapter reuses.
        class Frontend(Handler):
            protocol_version='HTTP/1.1'
            def setup(self):super().setup();owner.connections+=1
            def send_header(self,key,value):
                if key.lower()=='connection' and not owner.force_close:return
                super().send_header(key,value)
            def do_POST(self):
                owner.requests.append(self.path)
                self.headers['X-Forwarded-Proto']='https';self.headers['X-Real-IP']='127.0.0.1'
                super().do_POST();self.close_connection=owner.force_close
        self.server=Server(('127.0.0.1',0),self.b);self.server.RequestHandlerClass=Frontend
        ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_2;ctx.load_cert_chain(self.cert,self.key)
        self.server.socket=ctx.wrap_socket(self.server.socket,server_side=True)
        threading.Thread(target=self.server.serve_forever,daemon=True).start()
        self.url='https://127.0.0.1:'+str(self.server.server_port)
    def tearDown(self):
        with self.b.lock:self.b.sessions.clear();self.b.changed.notify_all()
        self.server.shutdown();self.server.server_close()
    @contextlib.contextmanager
    def worker_process(self,cert=None):
        p=subprocess.Popen([str(self.worker),self.url,str(cert or self.cert)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            self.assertEqual(p.stdout.read(4),struct.pack('<I',0x50534132));yield p
        finally:p.kill();p.wait();p.stdin.close();p.stdout.close()
    def call(self,p,action,payload=''):
        body=payload.encode();p.stdin.write(struct.pack('<III',action,len(body),16 if action==1 else 7)+body);p.stdin.flush()
        result,length,ttl,waited=struct.unpack('<IIII',p.stdout.read(16));return result,p.stdout.read(length).decode(),ttl,waited
    def test_same_tcp_reuse_and_reconnect_after_server_close(self):
        with self.worker_process() as p:
            rc,text,_,_=self.call(p,0);self.assertEqual(rc,0);a=wire(text)
            for seq in (1,2,3):
                self.assertEqual(self.call(p,1,f"session={a['session']}&token={a['token']}&seq={seq}")[0],0)
            self.assertEqual(self.connections,1);self.assertEqual(len(self.requests),4)
            self.force_close=True
            self.assertEqual(self.call(p,1,f"session={a['session']}&token={a['token']}&seq=4")[0],0)
            self.assertEqual(self.call(p,1,f"session={a['session']}&token={a['token']}&seq=5")[0],0)
            self.assertEqual(self.connections,2)
        # New worker owns a new cache, never inherits the previous connection.
        with self.worker_process() as p:self.assertEqual(self.call(p,0)[0],0)
        self.assertEqual(self.connections,3)
    def test_trusted_ca_required(self):
        with self.worker_process('/etc/ssl/certs/ca-certificates.crt') as p:
            self.assertEqual(self.call(p,0)[0],60)
        self.assertEqual(len(self.b.sessions),0)
    def test_longpoll_metadata_and_bound(self):
        with self.worker_process() as p:
            _,text,_,_=self.call(p,0);a=wire(text);begun=time.monotonic()
            result,text,ttl,waited=self.call(p,1,f"session={a['session']}&token={a['token']}&seq=1&wait=1")
            self.assertEqual((result,ttl,waited),(0,1,1));self.assertGreater(time.monotonic()-begun,.9);self.assertEqual(self.connections,1)
    def test_daemon_reuses_executes_once_and_cancel_interrupts_wait(self):
        folder=self.dir/('session-'+secrets.token_hex(4));folder.mkdir(mode=0o700)
        def cli(action,*args):return subprocess.check_output([str(self.binary),action,str(folder),*args],text=True).strip()
        def until(fn,seconds=5):
            end=time.monotonic()+seconds
            while time.monotonic()<end:
                value=fn()
                if value:return value
                time.sleep(.025)
            self.fail('daemon condition')
        self.assertEqual(cli('start',self.url,str(self.cert)),'STARTED')
        try:
            status=until(lambda:(s if s.startswith('PSA1\nconnected\n') else None) if (s:=cli('status')) else None)
            d=self.b.developer('pair',{'code':status.splitlines()[2]},self.op,'127.0.0.1')
            until(lambda:bool(self.b.waiting));deadline=int((folder/'state').read_text().splitlines()[5])
            time.sleep(.3)
            self.b.developer('command',dict(d,script='printf reuse-ok',request_id='b'*20),self.op,'127.0.0.1')
            result=until(lambda:self.b.developer('status',d,self.op,'127.0.0.1')['result'])
            self.assertEqual(bytes.fromhex(result['output_hex']),b'reuse-ok');self.assertEqual(result['status'],0)
            self.assertEqual((folder/'transport.status').read_text(),'libcurl-reuse\n')
            self.assertLessEqual(deadline-int((folder/'state').read_text().splitlines()[5]),1)
            self.assertEqual(self.connections,1);until(lambda:bool(self.b.waiting));begun=time.monotonic()
            self.assertEqual(cli('cancel'),'OK');until(lambda:cli('status')=='ENDED')
            self.assertLess(time.monotonic()-begun,2);self.assertNotIn(d['session'],self.b.sessions)
        finally:
            cli('cancel');until(lambda:cli('status')=='ENDED')

    def test_worker_launch_failure_falls_back_without_extra_registration(self):
        binary=self.dir/('bad-worker-'+secrets.token_hex(3))
        raw=self.binary.read_bytes();length=struct.unpack('<Q',raw[-8:])[0]
        invalid=b'not-an-executable'
        binary.write_bytes(raw[:-16-length]+invalid+b'PSATRN12'+struct.pack('<Q',len(invalid)));binary.chmod(0o700)
        folder=self.dir/('fallback-'+secrets.token_hex(3));folder.mkdir(mode=0o700)
        def cli(action,*args):return subprocess.check_output([str(binary),action,str(folder),*args],text=True).strip()
        self.assertEqual(cli('start',self.url,str(self.cert)),'STARTED')
        try:
            until=time.monotonic()+5
            while time.monotonic()<until and not cli('status').startswith('PSA1\nconnected\n'):time.sleep(.025)
            self.assertTrue(cli('status').startswith('PSA1\nconnected\n'))
            self.assertEqual((folder/'transport.status').read_text(),'curl-shortpoll\n')
            self.assertEqual(len(self.b.sessions),1)
            time.sleep(1.3);self.assertLessEqual(len(self.requests),4)
        finally:
            cli('cancel');until=time.monotonic()+8
            while time.monotonic()<until and cli('status')!='ENDED':time.sleep(.025)
            self.assertEqual(cli('status'),'ENDED')
    def test_old_server_ignores_wait_and_new_client_keeps_one_second_pacing(self):
        original=self.b.device
        def legacy(action,data,ip,metadata=None):
            data=dict(data);data.pop('wait',None)
            return original(action,data,ip)
        self.b.device=legacy
        folder=self.dir/('legacy-'+secrets.token_hex(3));folder.mkdir(mode=0o700)
        def cli(action,*args):return subprocess.check_output([str(self.binary),action,str(folder),*args],text=True).strip()
        cli('start',self.url,str(self.cert))
        try:
            until=time.monotonic()+4
            while time.monotonic()<until and not cli('status').startswith('PSA1\nconnected\n'):time.sleep(.025)
            self.assertTrue(cli('status').startswith('PSA1\nconnected\n'))
            time.sleep(2.2);self.assertLessEqual(len(self.requests),5);self.assertEqual(self.connections,1)
            self.assertFalse(self.b.waiting)
        finally:
            cli('cancel');until=time.monotonic()+8
            while time.monotonic()<until and cli('status')!='ENDED':time.sleep(.025)
            self.assertEqual(cli('status'),'ENDED')
    def test_full_ten_second_wait_does_not_shift_local_hard_deadline(self):
        folder=self.dir/('ttl-'+secrets.token_hex(3));folder.mkdir(mode=0o700)
        def cli(action,*args):return subprocess.check_output([str(self.binary),action,str(folder),*args],text=True).strip()
        cli('start',self.url,str(self.cert))
        try:
            until=time.monotonic()+4
            while time.monotonic()<until and not self.b.waiting:time.sleep(.025)
            self.assertTrue(self.b.waiting)
            initial=int((folder/'state').read_text().splitlines()[5]);begun=time.monotonic()
            until=begun+12
            while time.monotonic()<until:
                with self.b.lock:seq=next(iter(self.b.sessions.values()))['seq']
                if seq>=2:break
                time.sleep(.025)
            self.assertGreaterEqual(seq,2);self.assertGreater(time.monotonic()-begun,9)
            self.assertLessEqual(initial-int((folder/'state').read_text().splitlines()[5]),1)
            self.assertEqual(self.connections,1)
        finally:
            cli('cancel');until=time.monotonic()+8
            while time.monotonic()<until and cli('status')!='ENDED':time.sleep(.025)
            self.assertEqual(cli('status'),'ENDED')

    def test_client_disconnect_releases_wait_slot_on_bounded_deadline(self):
        import socket
        with self.worker_process() as p:
            _,text,_,_=self.call(p,0);a=wire(text)
        payload=f"session={a['session']}&token={a['token']}&seq=1&wait=1".encode()
        ctx=ssl.create_default_context(cafile=str(self.cert))
        sock=ctx.wrap_socket(socket.create_connection(('127.0.0.1',self.server.server_port)),server_hostname='127.0.0.1')
        sock.sendall(b'POST /assist/v1/device/poll HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: '+str(len(payload)).encode()+b'\r\n\r\n'+payload)
        until=time.monotonic()+1
        while time.monotonic()<until and not self.b.waiting:time.sleep(.01)
        self.assertTrue(self.b.waiting);sock.close()
        until=time.monotonic()+2
        while time.monotonic()<until and self.b.waiting:time.sleep(.01)
        self.assertFalse(self.b.waiting)

if __name__=='__main__':unittest.main(verbosity=2)
