#!/usr/bin/env python3
"""Staging-only build; runtime OpenSSL/cJSON are loaded on the target."""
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
    p.add_argument('--native', action='store_true', help='host test build (root Linux)')
    p.add_argument('--zig', default=os.environ.get('ZIG_EXE') or shutil.which('zig'))
    a = p.parse_args()
    a.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    source = ROOT / 'tools/internal_lan_relay.c'
    binary = a.out / 'internal-lan-relay'
    if a.native:
        compiler = [os.environ.get('CC', 'cc')]
    else:
        if not a.zig:
            p.error('Zig required for aarch64-linux-gnu.2.17')
        compiler = [a.zig, 'cc', '-target', 'aarch64-linux-gnu.2.17']
    subprocess.run(compiler + ['-std=c11', '-Os', '-g0', '-s', '-Wall', '-Wextra',
                   '-Werror', '-o', str(binary), str(source), '-ldl'], check=True)
    data = binary.read_bytes()
    if not a.native and (data[:5] != b'\x7fELF\x02' or struct.unpack_from('<H', data, 18)[0] != 183):
        raise SystemExit('Expected ELF64 aarch64')
    binary.chmod(0o700)
    manifest = dict(component_only=True, integrated=True, manual_start_only=True,
                    target='native' if a.native else 'aarch64-linux-gnu.2.17',
                    runtime=['libssl.so.3 or libssl.so.1.1 (OpenSSL >=1.1.1)',
                             'libcjson.so.1 or libcjson.so', 'Linux seccomp-filter or ptrace EXITKILL'],
                    pid_namespace_required=False, credentials_included=False,
                    ca_included=False, cloud_traffic=False, manual_session=True,
                    controller_death_cleanup=True,
                    sha256=hashlib.sha256(data).hexdigest(), size=len(data))
    path = a.out / 'manifest.json'
    path.write_text(json.dumps(manifest, indent=2) + '\n')
    path.chmod(0o600)
    print(json.dumps(manifest, indent=2))

if __name__ == '__main__':
    main()
