"""Offline-provisioned TLS client CA. Never exports or generates private keys."""
import hmac
import os
import re
import secrets
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from internal_cert import root_file
from internal_debug import Error, need, public_key as parse_public_key

OPENSSL = '/usr/bin/openssl'


def run_openssl(arguments, *, pass_fds=()):
    try:
        return subprocess.run([OPENSSL] + arguments, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              check=True, timeout=5, pass_fds=pass_fds).stdout
    except (OSError, subprocess.SubprocessError):
        raise Error(503, 'certificate unavailable') from None


class Issuer:
    """Fixed owner CSR -> session-bound client certificate with <=60s lifetime.

    All provisioned files must be root-owned 0600 under protected directories.
    CSR/key/CA selection is never accepted from a request. The SSH owner key is
    the directory authorization identity; its separately provisioned TLS CSR
    binds the TLS key. Only certificates leave this callback.
    """
    def __init__(self, ca_private_path, ca_cert_path, owner_csr_path, *, owner_public_key):
        self.fds = []
        self.owner_public_key = parse_public_key(owner_public_key)
        try:
            for path in (ca_private_path, ca_cert_path, owner_csr_path):
                self.fds.append(root_file(path, 32768))
            key, ca, csr = self.paths
            run_openssl(['req', '-in', csr, '-verify', '-noout'], pass_fds=self.fds)
            derived = run_openssl(['pkey', '-in', key, '-passin', 'pass:', '-pubout'],
                                  pass_fds=self.fds)
            expected = run_openssl(['x509', '-in', ca, '-pubkey', '-noout'],
                                   pass_fds=self.fds)
            need(hmac.compare_digest(derived, expected), 503, 'TLS CA key mismatch')
            self.ca_certificate = run_openssl(['x509', '-in', ca, '-outform', 'PEM'],
                                              pass_fds=self.fds).decode('ascii')
        except BaseException:
            self.close()
            raise

    @property
    def paths(self):
        need(len(self.fds) == 3, 503, 'certificate unavailable')
        return tuple('/proc/self/fd/' + str(fd) for fd in self.fds)

    def close(self):
        for fd in self.fds:
            os.close(fd)
        self.fds = []

    def __call__(self, *, public_key, principal, identifier, ttl):
        need(isinstance(public_key, str) and public_key.isascii() and
             hmac.compare_digest(public_key, self.owner_public_key), 403,
             'owner key mismatch')
        need(isinstance(principal, str) and
             re.fullmatch(r'psdebug-[A-Za-z0-9_-]{43,128}', principal) and
             identifier == principal and type(ttl) is int and 1 <= ttl <= 60,
             400, 'invalid certificate request')
        key, ca, csr = self.paths
        # Separate disposable CA database for each issuance; no shared serial or
        # CSR extensions, and no user-controlled config/options/filenames.
        with tempfile.TemporaryDirectory(prefix='psdebug-tls-') as directory:
            base = Path(directory)
            config = base / 'ca.cnf'
            database = base / 'index'
            serial = base / 'serial'
            certificate = base / 'client.pem'
            database.touch(mode=0o600)
            serial.write_text(secrets.token_hex(16) + '\n', encoding='ascii')
            serial.chmod(0o600)
            config.write_text(
                '[ca]\ndefault_ca=issuer\n[issuer]\n'
                'database=' + str(database) + '\nserial=' + str(serial) + '\n'
                'new_certs_dir=' + directory + '\n'
                'default_md=sha256\npolicy=subject\nunique_subject=no\n'
                'copy_extensions=none\nx509_extensions=client\n'
                '[subject]\ncommonName=supplied\n[client]\n'
                'basicConstraints=critical,CA:false\n'
                'keyUsage=critical,digitalSignature\n'
                'extendedKeyUsage=clientAuth\n', encoding='ascii')
            config.chmod(0o600)
            now = datetime.now(timezone.utc)
            # OpenSSL's UTC seconds avoid the one-day minimum of req/x509 -days.
            start = (now - timedelta(seconds=5)).strftime('%Y%m%d%H%M%SZ')
            end = (now + timedelta(seconds=ttl)).strftime('%Y%m%d%H%M%SZ')
            run_openssl(['ca', '-batch', '-notext', '-config', str(config),
                         '-keyfile', key, '-passin', 'pass:', '-cert', ca,
                         '-in', csr, '-subj', '/CN=' + principal,
                         '-startdate', start, '-enddate', end,
                         '-out', str(certificate)], pass_fds=self.fds)
            result = certificate.read_text(encoding='ascii')
        need(result.startswith('-----BEGIN CERTIFICATE-----\n') and
             result.rstrip().endswith('-----END CERTIFICATE-----') and
             len(result) <= 32768 and 'PRIVATE' not in result,
             503, 'certificate unavailable')
        return {'certificate': result, 'ca_certificate': self.ca_certificate}
