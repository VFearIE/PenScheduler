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
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--out', required=True, type=Path)
    p.add_argument('--ca', type=Path, default=Path('/etc/ssl/certs/ca-certificates.crt'))
    p.add_argument('--cc', help='Native/cross musl C compiler producing aarch64 static ELF')
    p.add_argument('--zig', default=os.environ.get('ZIG_EXE') or shutil.which('zig'))
    p.add_argument('--curl-include', type=Path, help='Directory containing curl/curl.h (headers only, no target libraries needed)')
    p.add_argument('--no-reuse', action='store_true', help='Explicit legacy static curl-only build')
    args = p.parse_args()
    if args.curl_include is None:
        candidates = [Path('/usr/include'), *sorted(Path('/usr/include').glob('*-linux-gnu'))]
        args.curl_include = next((path for path in candidates if (path/'curl/curl.h').is_file()), Path('/usr/include'))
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
    if not args.no_reuse:
        if not args.zig or not (args.curl_include/'curl/curl.h').is_file():
            raise SystemExit('Reuse build needs Zig and curl development headers; install curl-dev/libcurl4-openssl-dev or pass --no-reuse explicitly')
        # Copy only architecture-neutral curl API headers. Never mix host libc
        # headers into Zig's glibc 2.17 target sysroot or link host libcurl.
        with tempfile.TemporaryDirectory(prefix='assist-worker-') as temp:
            include = Path(temp)/'include'
            include.mkdir()
            shutil.copytree(args.curl_include/'curl', include/'curl')
            worker = Path(temp)/'transport'
            subprocess.run([args.zig, 'cc', '-target', 'aarch64-linux-gnu.2.17', '-std=c11', '-Os', '-g0', '-s', '-Wall', '-Wextra', '-Werror', '-Wno-deprecated-declarations', '-I', str(include), '-o', str(worker), str(ROOT/'tools/assist_transport.c'), '-ldl'], check=True)
            transport = worker.read_bytes()
            if transport[:5] != b'\x7fELF\x02' or struct.unpack_from('<HH', transport, 16) != (2, 183):
                raise SystemExit('Expected glibc ELF64 aarch64 worker')
            binary.write_bytes(body + transport + b'PSATRN12' + struct.pack('<Q', len(transport)))
    shutil.copyfile(args.ca, args.out/'assist-ca.pem')
    binary.chmod(0o700)
    (args.out/'assist-ca.pem').chmod(0o600)
    manifest = {name: dict(size=(args.out/name).stat().st_size, sha256=hashlib.sha256((args.out/name).read_bytes()).hexdigest()) for name in ('assist-device', 'assist-ca.pem')}
    manifest['sources'] = {str(path.relative_to(ROOT)): dict(size=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest()) for path in (ROOT/'tools/assist_device.c', ROOT/'tools/assist_transport.c', ROOT/'tools/assist_transport_parent.h', ROOT/'tools/assist_power.h', ROOT/'native/power/awake.c',ROOT/'native/power/input_config_match.h', ROOT/'native/power/profiles.h', ROOT/'native/power/profiles.c', ROOT/'tools/power_build.py', ROOT/'tools/assist_build.py')}
    manifest['build'] = dict(target='aarch64-linux-musl', static=True, power_guard=True, shared_power_helper='awake-helper', transport_test=False, connection_reuse=not args.no_reuse, worker_target=None if args.no_reuse else 'aarch64-linux-gnu.2.17', fallback='curl-shortpoll')
    (args.out/'manifest.json').write_text(json.dumps(manifest, indent=2)+'\n')
    print(json.dumps(manifest, indent=2))


if __name__ == '__main__':
    main()
