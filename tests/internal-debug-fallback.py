#!/usr/bin/env python3
"""Compile real controller paths with a kernel ENOSYS/EINVAL seam, no network."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
if os.geteuid() != 0:
    raise SystemExit('Root is required for credential and lifecycle checks')
cc = shutil.which('cc')
if not cc:
    raise SystemExit('C compiler required')
with tempfile.TemporaryDirectory(prefix='internal-debug-fallback-') as temp:
    binary = Path(temp) / 'fallback-test'
    subprocess.run([cc, '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror',
                    '-o', str(binary), str(root/'tests/internal-debug-fallback.c'),
                    '-ldl'], check=True)
    subprocess.run([str(binary)], check=True, timeout=25,
                   env=dict(os.environ, FALLBACK_TEST_EXEC=str(binary)))
print('PASS fallback lifecycle integration; mTLS correctness belongs to relay tests')
