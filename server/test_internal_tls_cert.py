"""Offline relay authorization and disposable X509 integration tests."""
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

from internal_debug import Broker, Error, Adapter, ADMIN_PREFIX
from internal_tls_cert import Issuer, OPENSSL
import test_internal_debug as fixtures

KEY, MAC, BOARD, DEVICE_TOKEN = (fixtures.KEY, fixtures.MAC, fixtures.BOARD,
                                fixtures.DEVICE_TOKEN)
PEM = '-----BEGIN CERTIFICATE-----\nTEST_ONLY\n-----END CERTIFICATE-----\n'


class RelayBrokerTests(unittest.TestCase):
    reject = fixtures.SessionTests.reject
    approve = fixtures.SessionTests.approve
    claim = fixtures.SessionTests.claim
    start = fixtures.SessionTests.start
    request = fixtures.SessionTests.request
    status = fixtures.SessionTests.status

    def setUp(self):
        self.now = 100.0
        self.issued = []
        self.ssh_issued = []
        def tls(**kwargs):
            self.issued.append(kwargs)
            return {'certificate': PEM, 'ca_certificate': PEM}
        def ssh(**kwargs):
            self.ssh_issued.append(kwargs)
            return 'ssh-ed25519-cert-v01@openssh.com TEST_ONLY'
        self.broker = Broker({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()},
            enabled=True, clock=lambda: self.now, developer_public_key=KEY,
            login_ca_public=KEY, certificate_issuer=ssh, relay_issuer=tls)

    def ready(self, sid, claim, **extra):
        return self.broker.device('ready', self.request(sid, claim,
            lan_ip='192.168.8.12', port=42819, host_key=KEY, **extra))

    def certificate(self, sid, key=KEY, **extra):
        return self.broker.admin('certificate', dict(session=sid, public_key=key, **extra))

    def test_default_ssh_and_relay_selected_only_by_ready(self):
        sid, claim = self.start()
        self.assertEqual(self.status(sid)['transport'], 'ssh')
        self.ready(sid, claim)
        # A caller cannot select a different issuer through certificate input.
        self.certificate(sid, transport='relay')
        self.assertEqual(len(self.ssh_issued), 1)
        self.assertEqual(self.issued, [])

    def test_request_claim_relay_ready_certificate_and_stop(self):
        response = self.broker.device('request', dict(mac=MAC, board=BOARD,
            device_token=DEVICE_TOKEN))
        sid = response['session']
        self.reject(403, self.certificate, sid)
        claim = self.claim(sid)
        self.reject(403, self.certificate, sid)
        ready = self.ready(sid, claim, transport='relay')
        self.assertEqual(self.status(sid)['transport'], 'relay')
        row = copy.deepcopy(self.broker.sessions[sid])
        result = self.certificate(sid, transport='ssh')
        self.assertEqual(result, dict(certificate=PEM, ca_certificate=PEM,
            session=sid, transport='relay', expires_in=60))
        self.assertEqual(self.issued, [dict(public_key=KEY, principal='psdebug-' + sid,
            identifier='psdebug-' + sid, ttl=60)])
        self.assertEqual(self.broker.sessions[sid], row)
        self.assertEqual(self.ssh_issued, [])
        self.broker.admin('stop', {'session': sid})
        self.reject(403, self.certificate, sid)
        self.broker.device('stopped', self.request(sid, ready,
            listener_closed=True, children_reaped=True))
        self.reject(403, self.certificate, sid)
        self.assertEqual(len(self.issued), 1)

    def test_invalid_transport_does_not_activate_or_rotate(self):
        sid, claim = self.start()
        original = copy.deepcopy(self.broker.sessions[sid])
        for value in ('', 'tls', 'SSH', None, True, [], {}):
            with self.assertRaises(Error) as error:
                self.ready(sid, claim, transport=value)
            self.assertEqual(error.exception.code, 400)
            self.assertEqual(self.broker.sessions[sid], original)
        self.broker.relay_issuer = None
        with self.assertRaises(Error) as error:
            self.ready(sid, claim, transport='relay')
        self.assertEqual(error.exception.code, 503)
        self.assertEqual(self.broker.sessions[sid], original)

    def test_exact_owner_key_and_admin_origin_required(self):
        sid, claim = self.start()
        self.ready(sid, claim, transport='relay')
        for key in (None, [], KEY + '\n', KEY + ' comment', 'restrict ' + KEY, '中文'):
            self.reject(403, self.certificate, sid, key)
        helper = fixtures.AdapterTests()
        helper.setUp()
        adapter = Adapter(self.broker)
        body = json.dumps(dict(session=sid, public_key=KEY)).encode()
        for field in ('require_admin', 'check_origin'):
            handler = helper.handler(path=ADMIN_PREFIX + 'certificate', body=body)
            def denied(*_):
                raise PermissionError
            if field == 'require_admin':
                handler.require_admin = denied
            else:
                handler.state.shell.check_origin = denied
            with self.assertRaises(PermissionError):
                adapter.route(handler)
        self.assertEqual(self.issued, [])
        handler = helper.handler(path=ADMIN_PREFIX + 'certificate', body=body)
        self.assertEqual(adapter.route(handler)[0], 200)

    def test_relay_only_offline_manual_and_reconcile_stop(self):
        self.broker.login_ca_public = None
        self.broker.certificate_issuer = None
        sid, claim = self.start()
        self.assertTrue(claim['manual_session'])
        self.assertNotIn('login_ca_public', claim)
        self.ready(sid, claim, transport='relay')
        self.now += 100000
        self.assertEqual(self.status(sid)['state'], 'active')
        self.certificate(sid)
        self.broker.device('reconcile', dict(session=sid, mac=MAC, board=BOARD,
            device_token=DEVICE_TOKEN, listener_closed=True, children_reaped=True))
        self.reject(403, self.certificate, sid)

    def test_ready_retry_and_later_poll_cannot_change_transport(self):
        sid, claim = self.start()
        payload = self.request(sid, claim, lan_ip='192.168.8.12', port=42819,
                               host_key=KEY, transport='relay')
        ready = self.broker.device('ready', payload)
        self.assertEqual(self.broker.device('ready', payload), ready)
        self.reject(401, self.broker.device, 'ready', dict(payload, transport='ssh'))
        self.broker.device('poll', self.request(sid, ready, transport='ssh'))
        self.assertEqual(self.status(sid)['transport'], 'relay')

    def test_issuer_failure_or_private_material_is_sanitized(self):
        sid, claim = self.start()
        self.ready(sid, claim, transport='relay')
        for result in ('wrong', {'certificate': PEM},
                       {'certificate': PEM, 'ca_certificate': PEM, 'private_key': 'secret'},
                       {'certificate': PEM + 'PRIVATE KEY', 'ca_certificate': PEM}):
            self.broker.relay_issuer = lambda **_: result
            self.reject(503, self.certificate, sid)
        def fail(**_):
            raise RuntimeError('SECRET_PRIVATE_KEY')
        self.broker.relay_issuer = fail
        with self.assertRaises(Error) as error:
            self.certificate(sid)
        self.assertEqual(str(error.exception), 'certificate unavailable')


@unittest.skipUnless(os.geteuid() == 0 and os.path.isfile(OPENSSL),
                     'root and /usr/bin/openssl required for offline fixtures')
class TLSIssuerTests(unittest.TestCase):
    def setUp(self):
        # Never weaken root_file for a writable /tmp (including PRoot 0777).
        # Use /tmp when protected; otherwise /root remains a protected fixture.
        base = '/tmp' if os.stat('/tmp').st_mode & 0o022 == 0 else '/root'
        self.temp = tempfile.TemporaryDirectory(prefix='psdebug-tls-test-', dir=base)
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.ca_key = self.directory / 'ca.key'
        self.ca_cert = self.directory / 'ca.pem'
        self.owner_key = self.directory / 'owner.key'
        self.owner_csr = self.directory / 'owner.csr'
        self.command('req', '-x509', '-newkey', 'ec', '-pkeyopt',
            'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', str(self.ca_key),
            '-out', str(self.ca_cert), '-subj', '/CN=disposable-test-ca', '-days', '1',
            '-addext', 'basicConstraints=critical,CA:TRUE',
            '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
        self.command('req', '-new', '-newkey', 'ec', '-pkeyopt',
            'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', str(self.owner_key),
            '-out', str(self.owner_csr), '-subj', '/CN=ignored-owner-name',
            '-addext', 'extendedKeyUsage=serverAuth', '-addext', 'subjectAltName=DNS:ignored')
        for path in (self.ca_key, self.ca_cert, self.owner_key, self.owner_csr):
            path.chmod(0o600)
        self.issuer = Issuer(str(self.ca_key), str(self.ca_cert), str(self.owner_csr),
                             owner_public_key=KEY)
        self.addCleanup(self.issuer.close)
        self.principal = 'psdebug-' + 'A' * 43

    def command(self, *args):
        return subprocess.run([OPENSSL, *args], stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=5).stdout

    def sign(self, **extra):
        return self.issuer(**dict(dict(public_key=KEY, principal=self.principal,
            identifier=self.principal, ttl=60), **extra))

    def decode(self, result):
        path = self.directory / 'client.pem'
        path.write_text(result['certificate'], encoding='ascii')
        return path, ssl._ssl._test_decode_cert(str(path))

    def test_real_cn_key_usage_owner_key_chain_and_strict_short_expiry(self):
        before = time.time()
        result = self.sign()
        after = time.time()
        path, decoded = self.decode(result)
        self.assertEqual(decoded['subject'], ((('commonName', self.principal),),))
        start = ssl.cert_time_to_seconds(decoded['notBefore'])
        end = ssl.cert_time_to_seconds(decoded['notAfter'])
        self.assertGreaterEqual(start, before - 6)
        self.assertLessEqual(start, after)
        self.assertGreater(end, before + 58)
        self.assertLessEqual(end, before + 60)
        self.assertLessEqual(end - start, 65)
        self.assertEqual(self.command('x509', '-in', str(path), '-pubkey', '-noout'),
            self.command('req', '-in', str(self.owner_csr), '-pubkey', '-noout'))
        text = self.command('x509', '-in', str(path), '-text', '-noout').decode()
        self.assertIn('TLS Web Client Authentication', text)
        self.assertIn('Digital Signature', text)
        self.assertIn('CA:FALSE', text)
        self.assertNotIn('TLS Web Server Authentication', text)
        self.assertNotIn('DNS:ignored', text)
        self.assertIn('OK', self.command('verify', '-CAfile', str(self.ca_cert),
                                      '-purpose', 'sslclient', str(path)).decode())
        self.assertEqual(result['ca_certificate'], self.ca_cert.read_text())
        self.assertNotIn('PRIVATE', json.dumps(result))
        with self.assertRaises(subprocess.CalledProcessError):
            self.command('verify', '-CAfile', str(self.ca_cert), '-attime',
                         str(int(end) + 1), str(path))

    def test_shorter_ttl_and_fixed_command_without_shell(self):
        before = time.time()
        with patch('internal_tls_cert.subprocess.run', wraps=subprocess.run) as run:
            result = self.sign(ttl=7)
        _, decoded = self.decode(result)
        self.assertLessEqual(ssl.cert_time_to_seconds(decoded['notAfter']), before + 7)
        command = run.call_args.args[0]
        self.assertEqual(command[:3], [OPENSSL, 'ca', '-batch'])
        self.assertNotIn('-days', command)
        self.assertEqual(command[command.index('-subj') + 1], '/CN=' + self.principal)
        self.assertNotIn('shell', run.call_args.kwargs)
        self.assertEqual(run.call_args.kwargs['pass_fds'], self.issuer.fds)

    def test_invalid_owner_principal_and_ttl_rejected(self):
        for extra in ({'ttl': 61}, {'ttl': 0}, {'ttl': True}, {'ttl': 1.5},
                      {'public_key': KEY + '\n'}, {'public_key': None},
                      {'principal': '/CN=root'}, {'identifier': 'other'}):
            with self.assertRaises(Error):
                self.sign(**extra)
        self.issuer.close()
        with self.assertRaises(Error):
            self.sign()

    def test_unsafe_paths_mismatch_and_invalid_csr_rejected(self):
        self.owner_csr.chmod(0o644)
        with self.assertRaises(Error):
            Issuer(str(self.ca_key), str(self.ca_cert), str(self.owner_csr), owner_public_key=KEY)
        self.owner_csr.chmod(0o600)
        with self.assertRaises(Error):
            Issuer(str(self.owner_key), str(self.ca_cert), str(self.owner_csr), owner_public_key=KEY)
        link = self.directory / 'link'
        link.symlink_to(self.owner_csr)
        with self.assertRaises(OSError):
            Issuer(str(self.ca_key), str(self.ca_cert), str(link), owner_public_key=KEY)
        self.owner_csr.write_text('invalid CSR\n')
        with self.assertRaises(Error):
            Issuer(str(self.ca_key), str(self.ca_cert), str(self.owner_csr), owner_public_key=KEY)

    def test_server_startup_wires_offline_tls_paths_and_requires_complete_config(self):
        from server import State
        registry = self.directory / 'devices.json'
        registry.write_text(json.dumps({MAC: hashlib.sha256(DEVICE_TOKEN.encode()).hexdigest()}))
        registry.chmod(0o600)
        owner = self.directory / 'owner.pub'
        owner.write_text(KEY + '\n')
        owner.chmod(0o600)
        env = dict(PENLOG_SECRET='test-secret', PENLOG_ADMIN_PASSWORD='test-admin',
            PENLOG_INTERNAL_DEBUG_REGISTRY=str(registry),
            PENLOG_INTERNAL_DEBUG_OWNER_PUBLIC=str(owner),
            PENLOG_INTERNAL_DEBUG_TLS_CA_PRIVATE=str(self.ca_key),
            PENLOG_INTERNAL_DEBUG_TLS_CA_CERT=str(self.ca_cert),
            PENLOG_INTERNAL_DEBUG_TLS_OWNER_CSR=str(self.owner_csr))
        with patch('internal_control.start') as control:
            state = State(env, self.directory / 'store')
        broker = state.internal_debug.broker
        self.addCleanup(broker.relay_issuer.close)
        self.assertIsInstance(broker.relay_issuer, Issuer)
        self.assertIsNone(broker.certificate_issuer)
        self.assertEqual(broker.developer_public_key, KEY)
        control.assert_called_once_with(broker, str(self.directory / 'control.sock'))
        for missing in ('TLS_CA_PRIVATE', 'TLS_CA_CERT', 'TLS_OWNER_CSR'):
            incomplete = env.copy()
            del incomplete['PENLOG_INTERNAL_DEBUG_' + missing]
            with patch('internal_control.start') as control:
                with self.assertRaises(Error) as error:
                    State(incomplete, self.directory / 'store')
            self.assertEqual(error.exception.code, 503)
            control.assert_not_called()

    def test_root_control_real_relay_certificate_and_stop(self):
        import internal_control
        fixture = RelayBrokerTests()
        fixture.setUp()
        fixture.broker.relay_issuer = self.issuer
        sid, claim = fixture.start()
        fixture.ready(sid, claim, transport='relay')
        control_path = str(self.directory / 'control.sock')
        service = internal_control.start(fixture.broker, control_path)
        self.addCleanup(service.server_close)
        self.addCleanup(service.shutdown)
        self.assertEqual(os.stat(control_path).st_mode & 0o777, 0o600)
        def call(action):
            with socket.socket(socket.AF_UNIX) as channel:
                channel.settimeout(3)
                channel.connect(control_path)
                channel.sendall(json.dumps(dict(action=action, session=sid,
                    public_key=KEY)).encode() + b'\n')
                result = b''
                while not result.endswith(b'\n'):
                    result += channel.recv(32768)
                return json.loads(result)
        result = call('certificate')
        self.assertEqual(result['transport'], 'relay')
        _, decoded = self.decode(result)
        self.assertEqual(decoded['subject'], ((('commonName', 'psdebug-' + sid),),))
        call('stop')
        self.assertIn('error', call('certificate'))


if __name__ == '__main__':
    unittest.main()
