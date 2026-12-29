"""Offline signing/permission tests; creates only disposable test keys."""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import internal_cert
from internal_cert import Issuer
from internal_debug import Error
import test_internal_debug as fixtures

KEY = fixtures.KEY


@unittest.skipUnless(os.geteuid() == 0 and shutil.which('ssh-keygen'),
                     'root and ssh-keygen required for disposable CA integration')
class IssuerTests(unittest.TestCase):
    def setUp(self):
        # /tmp is root-only in the Minis sandbox; common distro /tmp is 1777.
        base = '/tmp' if os.stat('/tmp').st_mode & 0o022 == 0 else '/root'
        self.temp = tempfile.TemporaryDirectory(prefix='psdebug-test-', dir=base)
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.ca = self.directory / 'login_ca'
        self.owner = self.directory / 'owner'
        for path in (self.ca, self.owner):
            subprocess.run(['/usr/bin/ssh-keygen', '-q', '-t', 'ed25519', '-N', '',
                            '-f', str(path)], check=True, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE)
        self.ca.with_suffix('.pub').chmod(0o600)
        self.issuer = Issuer(str(self.ca.with_suffix('.pub')), str(self.ca))
        self.addCleanup(self.issuer.close)
        self.key = ' '.join(self.owner.with_suffix('.pub').read_text().split()[:2])
        self.principal = 'psdebug-' + 'A' * 43

    def sign(self, **kwargs):
        return self.issuer(**dict(dict(public_key=self.key, principal=self.principal,
            identifier=self.principal, ttl=60), **kwargs))

    def test_real_certificate_principal_ttl_and_only_pty_extension(self):
        certificate = self.sign()
        path = self.directory / 'signed.pub'
        path.write_text(certificate + '\n')
        result = subprocess.run(['/usr/bin/ssh-keygen', '-L', '-f', str(path)],
                                check=True, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE).stdout.decode()
        self.assertIn('user certificate', result)
        self.assertIn(self.principal, result)
        self.assertIn('permit-pty', result)
        for forbidden in ('permit-port-forwarding', 'permit-agent-forwarding',
                          'permit-X11-forwarding', 'permit-user-rc', 'source-address'):
            self.assertNotIn(forbidden, result)
        # Assert the exact signing command as well as OpenSSH's parsed output.
        with patch('internal_cert.subprocess.run', wraps=subprocess.run) as run:
            self.sign()
        command = run.call_args.args[0]
        self.assertEqual(command[:2], ['/usr/bin/ssh-keygen', '-q'])
        self.assertEqual(command[command.index('-V') + 1], '-5s:+60s')
        self.assertEqual(command[command.index('-n') + 1], self.principal)
        self.assertEqual(command.count('-O'), 2)
        self.assertIn('clear', command)
        self.assertIn('permit-pty', command)
        self.assertNotIn('PRIVATE KEY', certificate)

    def test_root_permissions_symlink_hardlink_and_filename_rejected(self):
        self.ca.chmod(0o644)
        with self.assertRaises(Error):
            Issuer(str(self.ca.with_suffix('.pub')), str(self.ca))
        self.ca.chmod(0o600)
        link = self.directory / 'alias'
        link.symlink_to(self.ca)
        with self.assertRaises(OSError):
            internal_cert.root_file(str(link), 16384)
        link.unlink()
        os.link(self.ca, link)
        with self.assertRaises(Error):
            internal_cert.root_file(str(self.ca), 16384)
        link.unlink()  # PRoot rmtree can mis-handle an outstanding hardlink alias
        with self.assertRaises(Error):
            internal_cert.root_file(str(self.directory / 'bad;filename'), 16384)

    def test_mismatch_and_invalid_signing_arguments(self):
        self.owner.with_suffix('.pub').chmod(0o600)
        with self.assertRaises(Error):
            Issuer(str(self.owner.with_suffix('.pub')), str(self.ca))
        for kwargs in ({'ttl': 61}, {'ttl': True}, {'ttl': 0},
                       {'principal': '-n root'}, {'identifier': 'other'},
                       {'public_key': KEY + '\n'}):
            with self.assertRaises(Error):
                self.sign(**kwargs)

    def test_root_control_certificate_and_admin_stop(self):
        import internal_control
        fixture = fixtures.CertificateTests()
        fixture.setUp()
        sid, claim = fixture.start()
        fixture.ready(sid, claim)
        service = internal_control.start(fixture.broker, str(self.directory / 'control.sock'))
        self.addCleanup(service.server_close)
        self.addCleanup(service.shutdown)
        def call(action):
            import json
            with socket.socket(socket.AF_UNIX) as channel:
                channel.settimeout(3)
                channel.connect(str(self.directory / 'control.sock'))
                channel.sendall(json.dumps(dict(action=action, session=sid,
                                                public_key=KEY)).encode() + b'\n')
                return json.loads(channel.recv(16384))
        self.assertEqual(call('certificate')['expires_in'], 60)
        call('stop')
        self.assertIn('error', call('certificate'))
        self.assertEqual(len(fixture.issued), 1)


if __name__ == '__main__':
    unittest.main()
