#!/usr/bin/env python3
"""Build only a private staging artifact; never package credentials or deploy."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess

ROOT = Path(__file__).resolve().parents[1]

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--out', required=True, type=Path)
    p.add_argument('--zig', default=os.environ.get('ZIG_EXE') or shutil.which('zig'))
    args = p.parse_args()
    if not args.zig:
        p.error('Set ZIG_EXE or install Zig (tested 0.13.0)')
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    source = ROOT / 'tools/internal_debug_device.c'
    binary = args.out / 'internal-debug-device'
    subprocess.run([args.zig, 'cc', '-target', 'aarch64-linux-gnu.2.17',
                    '-std=c11', '-Os', '-g0', '-s', '-Wall', '-Wextra', '-Werror',
                    '-o', str(binary), str(source), '-ldl'], check=True)
    body = binary.read_bytes()
    if body[:5] != b'\x7fELF\x02' or struct.unpack_from('<H', body, 18)[0] != 183:
        raise SystemExit('Expected ELF64 aarch64 executable')
    # Check ELF program headers for a dynamic interpreter. No target curl/cJSON
    # or host libc headers are copied; cJSON is resolved by dlsym on the pen.
    phoff = struct.unpack_from('<Q', body, 32)[0]
    entsize, count = struct.unpack_from('<HH', body, 54)
    interpreters = []
    for i in range(count):
        off = phoff + i * entsize
        if struct.unpack_from('<I', body, off)[0] == 3:
            start = struct.unpack_from('<Q', body, off + 8)[0]
            size = struct.unpack_from('<Q', body, off + 32)[0]
            interpreters.append(body[start:start + size].rstrip(b'\0').decode())
    if interpreters != ['/lib/ld-linux-aarch64.so.1']:
        raise SystemExit(f'Unexpected ELF interpreter: {interpreters!r}')
    binary.chmod(0o700)
    manifest = dict(target='aarch64-linux-gnu.2.17', dynamic=True,
                    manual_start_only=True, pid_namespace_required=False,
                    transports=['ssh-pidnamespace','lan-mtls-relay'], fallback_requires=['OpenSSL>=1.1.1','cJSON','seccomp or ptrace'], credentials_included=False, ca_included=False,
                    runtime=['/usr/sbin/sshd', '/usr/bin/curl', 'libcjson.so.1 or libcjson.so'],
                    size=len(body), sha256=hashlib.sha256(body).hexdigest(),
                    source_sha256=hashlib.sha256(source.read_bytes()).hexdigest())
    (args.out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    (args.out / 'manifest.json').chmod(0o600)
    print(json.dumps(manifest, indent=2))

if __name__ == '__main__':
    main()
