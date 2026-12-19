"""Security/integration tests: synthetic broker sessions only, never real devices."""
import http.client
import importlib.util
import io
import json
from pathlib import Path
import secrets
import tempfile
import threading
import time
import unittest
from email.message import Message
from types import SimpleNamespace
from unittest.mock import patch
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import shell_admin as mod


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = {'PENLOG_TURNSTILE_SITE_KEY': 'prod-site', 'PENLOG_TURNSTILE_SECRET_KEY': 'prod-secret', 'PENLOG_ADMIN_PASSWORD': 'random-test-password', 'PENLOG_SSH_PASSWORD':'separate-shell-password'}
        self.shell = mod.Shell(self.env, self.tmp.name, lambda token: token == 'admin-test')
        self.shell.verify = lambda token, *args: token == 'proof'
        self.calls = []
        self.device = 'D' * 43
        self.shell.relay = self.relay
    def tearDown(self):
        self.tmp.cleanup()
    def relay(self, action, payload):
        self.calls.append((action, payload))
        if action == 'list':
            return {'devices': [{'id': self.device, 'name': 'P5', 'online': True, 'paired': True}]}
        if action == 'command':
            return {'command': 'C' * 43, 'timeout': 8}
        if action == 'status':
            return {'state': 'paired', 'result': {'command': 'C' * 43, 'output_hex': b'secret-result\n'.hex(), 'status': 0, 'truncated': False}}
        return {'ok': True}
    def handler(self, method='GET', data=None, **headers):
        obj = Message()
        for key, value in {'Authorization':'Bearer admin-test', 'Origin':self.shell.origin, **headers}.items(): obj[key] = value
        raw = json.dumps(data).encode() if data is not None else b''
        obj['Content-Length'] = str(len(raw)); obj['Content-Type'] = 'application/json'
        return SimpleNamespace(command=method, headers=obj, client_address=('127.0.0.1', 1), rfile=io.BytesIO(raw), connection=SimpleNamespace(settimeout=lambda _: None))
    def login(self):
        h = self.handler('POST', {'password':'separate-shell-password','turnstile_token':'proof'})
        code, result, headers = self.shell.dispatch(h, '/admin/api/ssh/login')
        cookie = headers['Set-Cookie'].split(';')[0]
        return result['csrf'], cookie
    def test_fail_closed(self):
        self.shell.ts_secret = ''
        with self.assertRaises(mod.Error) as error: self.shell.dispatch(self.handler('POST', {}), '/admin/api/ssh/login')
        self.assertEqual(error.exception.code,503); self.assertEqual(self.calls, [])
    def test_test_keys_rejected(self):
        self.shell.sitekey='1x00000000000000000000AA'; self.assertFalse(self.shell.configured)
    def test_bad_auth(self):
        with self.assertRaises(mod.Error): self.shell.dispatch(self.handler(Authorization='Bearer bad'), '/admin/api/ssh/config')
    def test_origin(self):
        with self.assertRaises(mod.Error) as error: self.shell.dispatch(self.handler('POST', {}, Origin='https://evil.invalid'), '/admin/api/ssh/login')
        self.assertEqual(error.exception.code,403)
    def test_wrong_password_or_turnstile(self):
        for password, proof in [('bad','proof'),('random-test-password','proof'),('separate-shell-password','bad')]:
            with self.assertRaises(mod.Error): self.shell.dispatch(self.handler('POST', {'password':password,'turnstile_token':proof}), '/admin/api/ssh/login')
        self.assertEqual(self.calls, [])
    def test_cookie_and_csrf(self):
        csrf,cookie=self.login(); self.assertTrue(csrf)
        with self.assertRaises(mod.Error) as error: self.shell.dispatch(self.handler('POST', {}, Cookie=cookie), '/admin/api/ssh/exec')
        self.assertEqual(error.exception.code,403)
        header = self.shell.dispatch(self.handler('POST', {'password':'separate-shell-password','turnstile_token':'proof'}), '/admin/api/ssh/login')[2]['Set-Cookie']
        for attribute in ['Secure','HttpOnly','SameSite=Strict','Max-Age=600']: self.assertIn(attribute,header)
    def test_expiry_and_admin_revocation(self):
        csrf,cookie=self.login()
        self.shell.admin_check=lambda _: False
        with self.assertRaises(mod.Error): self.shell.dispatch(self.handler(Cookie=cookie), '/admin/api/ssh/devices')
        self.shell.admin_check=lambda _: True
        for row in self.shell.sessions.values(): row['until']=0
        with self.assertRaises(mod.Error): self.shell.dispatch(self.handler(Cookie=cookie), '/admin/api/ssh/devices')
    def test_execute_poll_and_secret_free_audit(self):
        csrf,cookie=self.login(); headers={'Cookie':cookie,'X-CSRF-Token':csrf}
        data={'device':self.device,'command':'echo private-test-command','shortcut':'free'}
        _, result, _=self.shell.dispatch(self.handler('POST',data,**headers),'/admin/api/ssh/exec')
        self.assertEqual(self.calls[-1][0], 'command'); self.assertIn('echo private-test-command',self.calls[-1][1]['script'])
        _, result, _=self.shell.dispatch(self.handler('POST',{'job':result['job']},**headers),'/admin/api/ssh/result')
        self.assertEqual(result['output'],'secret-result\n'); self.assertFalse(result['pending'])
        audit=(Path(self.tmp.name)/'data/shell-audit.jsonl').read_text()
        for secret in ['private-test-command','secret-result','random-test-password','admin-test',csrf]: self.assertNotIn(secret,audit)
    def test_offline_no_submission(self):
        csrf,cookie=self.login(); self.shell.devices=lambda: {'devices':[]}
        with self.assertRaises(mod.Error): self.shell.dispatch(self.handler('POST',{'device':self.device,'command':'id'},Cookie=cookie,**{'X-CSRF-Token':csrf}),'/admin/api/ssh/exec')
        self.assertEqual(self.calls,[])
    def test_screenshot_chunks_and_repeated_result(self):
        csrf,cookie=self.login();headers={'Cookie':cookie,'X-CSRF-Token':csrf}
        image=b'\x89PNG\r\n\x1a\n'+b'x'*9000
        replies=[b'SCREENSHOT_READY',image[:8192].hex().encode(),image[8192:].hex().encode()]
        def relay(action,payload):
            if action=='status':return {'result':{'command':'C'*43,'output_hex':replies.pop(0).hex(),'status':0,'truncated':False}}
            return self.relay(action,payload)
        self.shell.relay=relay
        _,job,_=self.shell.dispatch(self.handler('POST',{'device':self.device,'shortcut':'screenshot'},**headers),'/admin/api/ssh/exec')
        for expected in [True,True,False,False]:
            _,result,_=self.shell.dispatch(self.handler('POST',{'job':job['job']},**headers),'/admin/api/ssh/result')
            self.assertEqual(result['pending'],expected)
        import base64
        self.assertEqual(base64.b64decode(result['output'].split(',')[1]),image)
    def test_management_auto_model_and_stop(self):
        import assist
        from assist_management import install
        class ManagedBroker(assist.Broker):pass
        install(ManagedBroker,assist.Reject)
        clock=[100.0];operator=secrets.token_urlsafe(36);b=ManagedBroker(operator,lambda:clock[0])
        registered=b.device('register',{'board':'Almond_V0'},'192.0.2.1').splitlines()
        sid,secret,code=registered[2:5]
        paired=b.developer('management-pair',{'code':code,'name':'自动识别'},operator,'127.0.0.1')
        self.assertEqual(paired['name'],'P5')
        rows=b.developer('management-list',{},operator,'127.0.0.1')['devices'];self.assertEqual(rows[0]['name'],'P5')
        self.assertEqual(rows[0]['board'],'Almond_V0')
        renamed=b.developer('management-rename',{'session':sid,'name':'我的 P5'},operator,'127.0.0.1');self.assertEqual(renamed['name'],'我的 P5')
        self.assertEqual(b.developer('management-list',{},operator,'127.0.0.1')['devices'][0]['name'],'我的 P5')
        with self.assertRaises(assist.Reject):b.developer('management-rename',{'session':sid,'name':'x'*41},operator,'127.0.0.1')
        b.developer('management-stop',{'session':sid},operator,'127.0.0.1')
        self.assertNotIn(sid,b.sessions)
        with self.assertRaises(assist.Reject):b.device('poll',{'session':sid,'token':secret,'seq':'1'},'192.0.2.1')
    def test_stop_requires_second_auth_and_confirmation(self):
        csrf,cookie=self.login();headers={'Cookie':cookie,'X-CSRF-Token':csrf}
        with self.assertRaises(mod.Error):self.shell.dispatch(self.handler('POST',{'device':self.device},**headers),'/admin/api/ssh/stop')
        self.assertEqual(self.calls,[])
        _,result,_=self.shell.dispatch(self.handler('POST',{'device':self.device,'confirmed':True},**headers),'/admin/api/ssh/stop')
        self.assertEqual(self.calls[-1],('stop',{'session':self.device}))
    def test_limits(self):
        for _ in range(3): self.shell.rate(('test',),3,60)
        with self.assertRaises(mod.Error): self.shell.rate(('test',),3,60)
    def test_command_validation_and_confirmation(self):
        csrf,cookie=self.login(); headers={'Cookie':cookie,'X-CSRF-Token':csrf}
        for data in [{'device':'bad','command':'id'}, {'device':self.device,'command':'x'*4097}, {'device':self.device,'shortcut':'reboot'}]:
            with self.assertRaises(mod.Error): self.shell.dispatch(self.handler('POST',data,**headers),'/admin/api/ssh/exec')
        self.assertEqual(self.calls,[])
    def test_turnstile_hostname_action(self):
        import urllib.request
        class Response:
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self,_): return json.dumps({'success':True,'hostname':'log.676767767.xyz','action':'penlog-admin'}).encode()
        with patch.object(urllib.request,'urlopen',return_value=Response()):
            self.assertTrue(self.shell.verify_turnstile('test','penlog-admin'))
            self.assertFalse(self.shell.verify_turnstile('test','penlog-shell'))
    def test_http_total_admin_gate(self):
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def do_GET(self): self._security_send(200,{'legacy':True})
            def do_POST(self): self._security_send(200,{'legacy':True})
        sessions={}
        def login(password, revoke=None):
            if revoke: sessions.pop(revoke,None); return
            if password != 'random-test-password': return
            sessions['test-admin-token']=True; return 'test-admin-token'
        shell=mod.install(Handler,self.env,lambda t:t in sessions,self.tmp.name,login)
        shell.verify=lambda token,action:token=='proof'
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler); thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
        try:
            conn=http.client.HTTPConnection(*server.server_address,timeout=3)
            conn.request('POST','/admin/api/login',json.dumps({'password':'random-test-password','turnstile_token':'proof'}),{'Origin':shell.origin,'Content-Type':'application/json'})
            response=conn.getresponse(); result=json.loads(response.read()); self.assertEqual(response.status,200); self.assertEqual(result['token'],'test-admin-token'); conn.close()
            shell.ts_secret=''
            conn=http.client.HTTPConnection(*server.server_address,timeout=3); conn.request('POST','/admin/api/login','{}',{'Origin':shell.origin,'Content-Type':'application/json'})
            response=conn.getresponse(); response.read(); self.assertEqual(response.status,503); conn.close()
        finally: server.shutdown(); server.server_close(); thread.join()
    def test_broker_extension_synthetic_only(self):
        import assist
        from assist_management import install
        # Never call device register/poll: directly create synthetic test fixture.
        class TestBroker(assist.Broker): pass
        install(TestBroker,assist.Reject)
        clock=[100.0]; operator=secrets.token_urlsafe(36); broker=TestBroker(operator,lambda:clock[0])
        broker.sessions[self.device]={'id':self.device,'device':'unused','code':'123456','seq':0,'paired':True,'expires':200,'pair_until':200,'seen':100,'developer':'internal-developer','command':None,'result':None}
        rows=broker.developer('management-list',{},operator,'127.0.0.1'); self.assertTrue(rows['devices'][0]['online']); self.assertNotIn('developer_token',json.dumps(rows)); self.assertNotIn('internal-developer',json.dumps(rows))
        with self.assertRaises(assist.Reject): broker.developer('management-list',{},operator,'198.51.100.10')
        response=broker.developer('management-command',{'session':self.device,'script':'id','request_id':'request_id_123456789'},operator,'127.0.0.1'); self.assertIn('command',response)
        self.assertEqual(broker.sessions[self.device]['command']['state'],'queued')
        clock[0]=121; broker.gc(); self.assertEqual(broker.sessions[self.device]['result']['status'],124)

if __name__=='__main__': unittest.main()
