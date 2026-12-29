"""Root-provisioned OpenSSH CA; all signing uses the system ssh-keygen only."""
import os
import re
import stat
import subprocess
import tempfile
from pathlib import Path

from internal_debug import Error, need, public_key as parse_public_key

SSH_KEYGEN = '/usr/bin/ssh-keygen'


def root_file(path, limit):
    """Open a pinned root-only file under a root-controlled absolute path."""
    need(isinstance(path, str) and path.startswith('/'), 503, 'invalid CA path')
    parts = path.split('/')[1:]
    need(all(p and p not in ('.', '..') for p in parts) and
         re.fullmatch(r'[A-Za-z0-9_.-]{1,128}', parts[-1]), 503, 'invalid CA path')
    directory = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for part in parts[:-1]:
            nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW |
                          os.O_CLOEXEC, dir_fd=directory)
            os.close(directory)
            directory = nxt
            info = os.fstat(directory)
            need(info.st_uid == 0 and not info.st_mode & 0o022, 503, 'unsafe CA directory')
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC,
                     dir_fd=directory)
        try:
            info = os.fstat(fd)
            need(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and
                 stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1 and
                 0 < info.st_size <= limit, 503, 'unsafe CA file')
            return fd
        except BaseException:
            os.close(fd)
            raise
    finally:
        os.close(directory)


def run_keygen(arguments, **kwargs):
    try:
        return subprocess.run([SSH_KEYGEN] + arguments, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              check=True, timeout=5, **kwargs).stdout
    except (OSError, subprocess.SubprocessError):
        raise Error(503, 'certificate unavailable') from None


class Issuer:
    """Callback(public_key=, principal=, identifier=, ttl=) -> public certificate.

    Keeps the validated CA descriptor pinned; request input can never select a
    signing filename, options or a CA. No private key is returned or logged.
    """
    def __init__(self, public_path, private_path):
        self.fd = None
        public_fd = root_file(public_path, 1024)
        with os.fdopen(public_fd, 'rb') as stream:
            text = stream.read(1025).decode('ascii').strip()
        need('\n' not in text and '\r' not in text, 503, 'invalid CA public key')
        self.public_key = parse_public_key(' '.join(text.split(' ')[:2]))
        self.fd = root_file(private_path, 16384)
        try:
            derived = run_keygen(['-y', '-P', '', '-f', self.key_path],
                                 pass_fds=(self.fd,)).decode('ascii').strip()
            need(parse_public_key(' '.join(derived.split(' ')[:2])) == self.public_key,
                 503, 'CA key mismatch')
        except BaseException:
            self.close()
            raise

    @property
    def key_path(self):
        need(self.fd is not None, 503, 'certificate unavailable')
        return '/proc/self/fd/' + str(self.fd)

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def __call__(self, *, public_key, principal, identifier, ttl):
        key = parse_public_key(public_key)
        need(isinstance(principal, str) and
             re.fullmatch(r'psdebug-[A-Za-z0-9_-]{43,128}', principal) and
             identifier == principal and type(ttl) is int and 1 <= ttl <= 60,
             400, 'invalid certificate request')
        with tempfile.TemporaryDirectory(prefix='psdebug-cert-') as directory:
            path = Path(directory) / 'owner.pub'
            path.write_text(key + '\n', encoding='ascii')
            run_keygen(['-q', '-s', self.key_path, '-I', identifier,
                        '-n', principal, '-V', '-5s:+' + str(ttl) + 's',
                        '-O', 'clear', '-O', 'permit-pty', str(path)],
                       pass_fds=(self.fd,))
            certificate = path.with_name('owner-cert.pub').read_text(encoding='ascii').strip()
        need(certificate.startswith('ssh-ed25519-cert-v01@openssh.com ') and
             len(certificate) <= 8192 and '\n' not in certificate and '\r' not in certificate,
             503, 'certificate unavailable')
        return certificate
