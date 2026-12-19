#!/usr/bin/env python3
"""Build device helper + standard CA bundle into a private staging directory.
No package mutation, network access, signing, publication or device deployment.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import ssl
import struct
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--out', required=True, type=Path)
    p.add_argument('--ca', type=Path, default=Path('/etc/ssl/certs/ca-certificates.crt'))
    p.add_argument('--cc', help='Native/cross musl C compiler producing aarch64 static ELF')
    p.add_argument('--zig', default=os.environ.get('ZIG_EXE') or shutil.which('zig'))
    args = p.parse_args()
    if not args.zig and not args.cc:
        raise SystemExit('Set ZIG_EXE or install zig (tested 0.13.0)')
    # Parse trust anchors through established ssl; reject a missing/empty/bad bundle.
    context = ssl.create_default_context(cafile=str(args.ca))
    if not context.get_ca_certs():
        raise SystemExit('CA bundle contains no trust anchors')
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    binary = args.out/'assist-device'
    compiler = [args.cc] if args.cc else [args.zig, 'cc', '-target', 'aarch64-linux-musl']
    subprocess.run(compiler + ['-DASSIST_PRODUCTION_BUILD', '-static', '-std=c11', '-Os', '-g0', '-s', '-Wall', '-Wextra', '-Werror', '-o', str(binary), str(ROOT/'tools/assist_device.c')], check=True)
    body = binary.read_bytes()
    if body[:5] != b'\x7fELF\x02' or struct.unpack_from('<HH', body, 16) != (2, 183):
        raise SystemExit('Expected static ELF64 aarch64 executable')
    shutil.copyfile(args.ca, args.out/'assist-ca.pem')
    binary.chmod(0o700)
    (args.out/'assist-ca.pem').chmod(0o600)
    manifest = {name: dict(size=(args.out/name).stat().st_size, sha256=hashlib.sha256((args.out/name).read_bytes()).hexdigest()) for name in ('assist-device', 'assist-ca.pem')}
    manifest['sources'] = {str(path.relative_to(ROOT)): dict(size=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest()) for path in (ROOT/'tools/assist_device.c', ROOT/'tools/assist_power.h', ROOT/'tools/assist_power_profile.h', ROOT/'tools/assist_build.py')}
    manifest['build'] = dict(target='aarch64-linux-musl', static=True, power_guard=True, transport_test=False)
    (args.out/'manifest.json').write_text(json.dumps(manifest, indent=2)+'\n')
    print(json.dumps(manifest, indent=2))


if __name__ == '__main__':
    main()
