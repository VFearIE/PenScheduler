"""Local-only functional/security checks; no production/device networking."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import secrets
import ssl
import stat
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request

from assist import Broker, Handler, Reject, Server, TTL, PAIR_TTL, LEASE, MAX_OUTPUT

ROOT = Path(__file__).resolve().parents[1]


def wire(text):
    r = text.splitlines()
    assert len(r) == 10 and r[0] == 'PSA1'
    return dict(session=r[2], token=r[3], code=r[4], remaining=int(r[5]), phase=r[6], command=r[7], script=r[9])


class Clock:
    def __init__(self): self.t = 1000
    def __call__(self): return self.t
    def advance(self, n): self.t += n


class Invariants(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.op = secrets.token_urlsafe(32)
        self.b = Broker(self.op, self.clock)
        self.a = wire(self.b.device('register', {}, '192.0.2.1'))
        self.seq = 0

    def device(self, action, **data):
        self.seq += 1
        return self.b.device(action, dict(session=self.a['session'], token=self.a['token'], seq=str(self.seq), **data), '192.0.2.1')

    def pair(self):
        return self.b.developer('pair', {'code': self.a['code']}, self.op, '192.0.2.2')

    def rejected(self, status, fn):
        with self.assertRaises(Reject) as raised: fn()
        self.assertEqual(raised.exception.status, status)

    def test_separate_auth_single_use_code(self):
        self.rejected(401, lambda: self.b.developer('pair', {'code': self.a['code']}, self.a['code'], '192.0.2.2'))
        self.pair()
        self.rejected(404, self.pair)

    def test_pair_rate_limit_account_wide(self):
        wrong = next(f'{n:06d}' for n in range(100) if f'{n:06d}' != self.a['code'])
        for n in range(5):
            self.rejected(404, lambda: self.b.developer('pair', {'code': wrong}, self.op, '192.0.2.' + str(n + 2)))
        self.rejected(429, self.pair)

    def test_code_valid_for_session_and_renew_preserves_code(self):
        self.clock.advance(1000)
        self.device('poll')
        self.pair()  # Pair code remains valid after five minutes within consent TTL.
        self.a = wire(self.b.device('register', {}, '192.0.2.8')); self.seq = 0
        self.clock.advance(100)
        r = wire(self.device('renew'))
        self.assertEqual(r['code'], self.a['code'])
        self.assertEqual(r['session'], self.a['session'])
        self.assertEqual(r['remaining'], TTL)
        self.a.update(r)
        self.pair()
        self.clock.advance(PAIR_TTL + 1)
        self.rejected(401, lambda: self.device('poll'))

    def test_renew_resets_server_expiry_and_rotates_secret(self):
        self.pair()
        self.clock.advance(123)
        old = self.a['token']
        r = wire(self.device('renew'))
        self.assertEqual(r['remaining'], TTL)
        self.assertNotEqual(r['token'], old)
        # A lost renewal response can recover through old token for at most 30s.
        recovered = wire(self.device('poll'))
        self.assertEqual(recovered['token'], r['token'])
        self.a.update(recovered)
        self.device('poll')  # New-token ACK retires old immediately.
        self.seq += 1
        self.rejected(401, lambda: self.b.device('poll', dict(session=self.a['session'], token=old, seq=str(self.seq)), '192.0.2.1'))

    def test_offline_blocks_commands_but_reconnects(self):
        d = self.pair()
        self.clock.advance(LEASE + 1)
        s = self.b.developer('status', d, self.op, '192.0.2.2')
        self.assertEqual(s['state'], 'offline')
        self.rejected(409, lambda: self.b.developer('command', dict(d, script='printf ok', request_id='a'*20), self.op, '192.0.2.2'))
        self.device('poll')
        self.assertEqual(self.b.developer('status', d, self.op, '192.0.2.2')['state'], 'paired')

    def test_replay_cross_session_results_and_bounds(self):
        d = self.pair()
        c = self.b.developer('command', dict(d, script='printf ok', request_id='a'*20), self.op, '192.0.2.2')
        got = wire(self.device('poll'))
        self.assertEqual(got['command'], c['command'])
        self.assertEqual(bytes.fromhex(got['script']), b'printf ok')
        self.rejected(409, lambda: self.b.device('poll', dict(session=self.a['session'], token=self.a['token'], seq=str(self.seq)), '192.0.2.1'))
        self.rejected(409, lambda: self.device('result', command='x'*43, output='6f6b', status='0'))
        self.rejected(400, lambda: self.device('result', command=c['command'], output='00'*(MAX_OUTPUT+1), status='0'))
        self.device('result', command=c['command'], output='6f6b', status='0')
        self.rejected(409, lambda: self.device('result', command=c['command'], output='6f6b', status='0'))
        self.rejected(409, lambda: self.b.developer('command', dict(d, script='printf again', request_id='a'*20), self.op, '192.0.2.2'))
        other = wire(self.b.device('register', {}, '192.0.2.5'))
        self.rejected(401, lambda: self.b.device('poll', dict(session=other['session'], token=self.a['token'], seq='1'), '192.0.2.5'))

    def test_delayed_command_not_executed_twice(self):
        d = self.pair()
        c = self.b.developer('command', dict(d, script='printf ok', request_id='a'*20), self.op, '192.0.2.2')
        self.device('poll')
        self.assertEqual(wire(self.device('poll'))['command'], '-')
        self.clock.advance(17)
        self.rejected(409, lambda: self.device('result', command=c['command'], output='', status='0'))
        self.assertEqual(self.b.developer('status', d, self.op, '192.0.2.2')['result']['status'], 124)

    def test_status_distinguishes_heartbeat_and_command_progress(self):
        d = self.pair()
        status = self.b.developer('status', d, self.op, '192.0.2.2')
        self.assertEqual((status['heartbeat_age'], status['lease_seconds'], status['command_state']), (0, LEASE, 'idle'))
        self.b.developer('command', dict(d, script='id', request_id='diagnostic-request1'), self.op, '192.0.2.2')
        self.assertEqual(self.b.developer('status', d, self.op, '192.0.2.2')['command_state'], 'queued')
        self.clock.advance(2.5)
        self.device('poll')
        status = self.b.developer('status', d, self.op, '192.0.2.2')
        self.assertEqual(status['heartbeat_age'], 0)
        self.assertEqual(status['command_state'], 'delivered')
        self.clock.advance(LEASE)
        status = self.b.developer('status', d, self.op, '192.0.2.2')
        self.assertEqual(status['state'], 'offline')
        self.assertEqual(status['heartbeat_age'], LEASE)
        self.assertNotIn('device', status)
        self.assertNotIn('developer', status)

    def test_queued_command_expires_before_reconnect_without_execution(self):
        d = self.pair()
        c = self.b.developer('command', dict(d, script='printf never', request_id='stale-request-0001'), self.op, '192.0.2.2')
        self.clock.advance(17)
        self.assertEqual(wire(self.device('poll'))['command'], '-')
        result = self.b.developer('status', d, self.op, '192.0.2.2')['result']
        self.assertEqual((result['command'], result['status']), (c['command'], 124))

    def test_device_and_developer_stop_and_hard_expiry(self):
        d = self.pair()
        self.device('stop')
        self.rejected(401, lambda: self.b.developer('status', d, self.op, '192.0.2.2'))
        self.a = wire(self.b.device('register', {}, '192.0.2.8'));self.seq=0
        d = self.pair()
        self.b.developer('stop', d, self.op, '192.0.2.2')
        self.rejected(401, lambda: self.device('poll'))
        self.a = wire(self.b.device('register', {}, '192.0.2.9'));self.seq=0
        self.clock.advance(TTL)
        self.rejected(401, lambda: self.device('renew'))


class LocalTLSRoundtrip(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.geteuid() != 0:
            raise unittest.SkipTest('daemon intentionally requires root; use disposable local sandbox')
        cls.tmp = tempfile.TemporaryDirectory(prefix='penassist-test-')
        cls.folder = Path(cls.tmp.name)
        cls.binary = cls.folder / 'assist-device'
        subprocess.run(['cc', '-DASSIST_POWER_TRANSPORT_TEST', '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', '-o', str(cls.binary), str(ROOT/'tools/assist_device.c')], check=True, capture_output=True)
        cls.key, cls.cert = cls.folder/'key.pem', cls.folder/'cert.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', str(cls.key), '-out', str(cls.cert)], check=True, capture_output=True)
        cls.operator = secrets.token_urlsafe(32)
        cls.broker = Broker(cls.operator)
        cls.renew_fault = None
        # Only local test TLS termination injects proxy headers, never a production bypass.
        class TLSHandler(Handler):
            def do_POST(self):
                if self.path == '/assist/v1/device/renew' and cls.renew_fault:
                    fault=cls.renew_fault;cls.renew_fault=None
                    if fault=='not-delivered':
                        self.rfile.read(int(self.headers['Content-Length']))
                        self.close_connection=True
                        return
                    # Apply renewal, then lose its reply. Recovery must be a
                    # normal authenticated poll using the bounded old bearer.
                    original=self.wfile
                    class LostReply:
                        def write(self, data): raise BrokenPipeError()
                        def flush(self): pass
                        @property
                        def closed(self): return False
                    self.wfile=LostReply()
                    try:
                        self.headers['X-Forwarded-Proto']='https'
                        self.headers['X-Real-IP']='127.0.0.1'
                        try:super().do_POST()
                        except BrokenPipeError:pass
                    finally:self.wfile=original;self.close_connection=True
                    return
                self.headers['X-Forwarded-Proto'] = 'https'
                self.headers['X-Real-IP'] = '127.0.0.1'
                super().do_POST()
        cls.server = Server(('127.0.0.1', 0), cls.broker)
        cls.server.RequestHandlerClass = TLSHandler
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(cls.cert, cls.key)
        cls.server.socket = ctx.wrap_socket(cls.server.socket, server_side=True)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = 'https://127.0.0.1:' + str(cls.server.server_port)
        spec = importlib.util.spec_from_file_location('assist_cli', ROOT/'tools/assist_cli.py')
        module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        cls.api = module.API(cls.url, cls.operator, str(cls.cert))

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.server.server_close();cls.tmp.cleanup()

    def setUp(self):
        # Fresh independent fixture per test; registration limits stay enabled.
        self.broker=Broker(self.operator)
        self.server.broker=self.broker
        self.api.session={}
        type(self).renew_fault=None

    def command(self, action, folder, *extra):
        return subprocess.check_output([str(self.binary), action, str(folder), *extra], text=True).strip()

    def wait_for(self, predicate, timeout=15):
        until=time.monotonic()+timeout
        while time.monotonic()<until:
            value=predicate()
            if value:return value
            time.sleep(.1)
        self.fail('local daemon condition timed out')

    def test_full_daemon_roundtrip(self):
        folder=self.folder/'session';folder.mkdir(mode=0o700)
        self.assertEqual(self.command('start',folder,self.url,str(self.cert)),'STARTED')
        try:
            state=self.wait_for(lambda: (s if s.startswith('PSA1\nconnected\n') else None) if (s:=self.command('status',folder)) else None)
            parts=state.splitlines();self.assertEqual(len(parts[2]),6)
            self.assertEqual(self.command('start',folder,self.url,str(self.cert)),'ALREADY')
            self.api.pair(parts[2])
            result=self.api.execute('printf assist-roundtrip; printf err >&2; exit 7')
            self.assertEqual(bytes.fromhex(result['output_hex']),b'assist-roundtriperr')
            self.assertEqual(result['status'],7)
            # CLI shell commands are bounded and have no inherited input/daemon lock descriptors.
            result=self.api.execute('test ! -t 0; printf no-pty')
            self.assertEqual(bytes.fromhex(result['output_hex']),b'no-pty')
            result=self.api.execute('yes x')
            self.assertEqual(result['status'],124)
            self.assertTrue(result['truncated']);self.assertEqual(len(bytes.fromhex(result['output_hex'])),MAX_OUTPUT)
            with self.broker.lock:
                before=self.broker.sessions[self.api.session['session']]['device']
            self.assertEqual(self.command('renew',folder),'OK')
            self.wait_for(lambda: self.broker.sessions[self.api.session['session']]['device']!=before)
            # App/controller process is already gone; detached daemon survives independently.
            self.assertTrue(self.command('status',folder).startswith('PSA1'))
            for item in folder.iterdir():
                try:
                    mode = item.stat().st_mode
                except FileNotFoundError:
                    # The live daemon atomically renames its private *.new files.
                    self.assertTrue(item.name.endswith('.new'))
                    continue
                self.assertEqual(stat.S_IMODE(mode),0o600)
            pid_text=(folder/'pid').read_text();pid,start=map(int,pid_text.split())
            # Wrong start-time metadata must not signal a live daemon.
            (folder/'pid').write_text(f'{pid} {start+1}\n')
            self.assertEqual(self.command('cancel',folder),'PENDING')
            (folder/'pid').write_text(pid_text)
            self.assertEqual(self.command('cancel',folder),'OK')
            self.wait_for(lambda: self.command('status',folder)=='ENDED')
            self.assertNotIn(self.api.session['session'],self.broker.sessions)
        finally:
            self.command('cancel',folder)

    def test_renewal_lost_reply_recovers_but_undelivered_request_is_not_acknowledged(self):
        for fault in ('lost-reply','not-delivered'):
            folder=self.folder/fault;folder.mkdir(mode=0o700)
            self.assertEqual(self.command('start',folder,self.url,str(self.cert)),'STARTED')
            try:
                state=self.wait_for(lambda: (s if s.startswith('PSA1\nconnected\n') else None) if (s:=self.command('status',folder)) else None)
                d=self.broker.developer('pair',{'code':state.splitlines()[2]},self.operator,'127.0.0.1')
                with self.broker.lock:
                    before=self.broker.sessions[d['session']]['device']
                    seq=self.broker.sessions[d['session']]['seq']
                type(self).renew_fault=fault
                self.assertEqual(self.command('renew',folder),'OK')
                def recovered():
                    with self.broker.lock:return self.broker.sessions[d['session']]['seq']>=seq+3
                self.wait_for(recovered)
                if fault=='lost-reply':
                    self.wait_for(lambda: self.command('renew-status',folder)=='CONFIRMED')
                    with self.broker.lock:self.assertNotEqual(self.broker.sessions[d['session']]['device'],before)
                else:
                    self.assertEqual(self.command('renew-status',folder),'PENDING')
                    with self.broker.lock:self.assertEqual(self.broker.sessions[d['session']]['device'],before)
            finally:
                type(self).renew_fault=None
                self.command('cancel',folder)
                self.wait_for(lambda: self.command('status',folder)=='ENDED')

    def test_lock_without_pid_is_pending_and_cancel_is_idempotent(self):
        folder=self.folder/'cleanup-lock';folder.mkdir(mode=0o700)
        self.assertEqual(self.command('cancel',folder),'ENDED')
        with (folder/'lock').open('w') as lock:
            os.chmod(folder/'lock',0o600)
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            self.assertEqual(self.command('status',folder),'PENDING')
            self.assertEqual(self.command('cancel',folder),'PENDING')
        self.assertEqual(self.command('status',folder),'ENDED')
        self.assertEqual(self.command('cancel',folder),'ENDED')

    def test_missing_shared_guard_never_registers_unprotected(self):
        # 1.1.3 requires a reviewed shared guard before registration. Production
        # on this sandbox has no sidecar/profile and must fail explicitly.
        binary=self.folder/'assist-device-unprotected'
        subprocess.run(['cc','-std=c11','-O2','-Wall','-Wextra','-Werror','-o',str(binary),str(ROOT/'tools/assist_device.c')],check=True,capture_output=True)
        folder=self.folder/'unprotected';folder.mkdir(mode=0o700)
        def command(action,*extra):
            return subprocess.check_output([str(binary),action,str(folder),*extra],text=True).strip()
        with self.broker.lock: before=set(self.broker.sessions)
        self.assertEqual(command('start',self.url,str(self.cert)),'STARTED')
        self.wait_for(lambda: command('status')=='ENDED')
        self.assertEqual((folder/'power.status').read_text(),'not-protected\n')
        with self.broker.lock: self.assertEqual(set(self.broker.sessions),before)
        self.assertEqual(command('cancel'),'ENDED')

    def test_tls_rejects_untrusted_and_insecure_origin(self):
        folder=self.folder/'untrusted';folder.mkdir(mode=0o700)
        self.assertEqual(self.command('start',folder,self.url),'STARTED')
        self.wait_for(lambda: (folder/'state').exists() and 'ended' in (folder/'state').read_text())
        self.assertEqual(self.command('status',folder),'ENDED')
        r=subprocess.run([str(self.binary),'start',str(folder),'http://127.0.0.1'],capture_output=True,text=True)
        self.assertNotEqual(r.returncode,0)

    def test_symlink_private_directory_refused(self):
        target=self.folder/'private';target.mkdir(mode=0o700)
        link=self.folder/'link';link.symlink_to(target)
        r=subprocess.run([str(self.binary),'start',str(link),self.url,str(self.cert)],capture_output=True,text=True)
        self.assertNotEqual(r.returncode,0)


if __name__=='__main__':
    unittest.main(verbosity=2)
