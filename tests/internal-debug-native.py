#!/usr/bin/env python3
"""Compile and run real C safety primitives. No device/network/deployment."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
if os.geteuid() != 0:
    raise SystemExit('Root is required for root-owned credential tests')
cc = shutil.which('cc')
if not cc:
    raise SystemExit('C compiler required')
with tempfile.TemporaryDirectory(prefix='internal-debug-tests-') as temp:
    binary = Path(temp) / 'native-test'
    subprocess.run([cc, '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror',
                    '-o', str(binary), str(root/'tests/internal-debug-native.c'),
                    '-ldl'], check=True)
    subprocess.run([str(binary)], check=True, timeout=15)
    # Production compile must stay warning-free separately from included tests.
    subprocess.run([cc, '-std=c11', '-Os', '-Wall', '-Wextra', '-Werror',
                    '-o', str(Path(temp)/'device'),
                    str(root/'tools/internal_debug_device.c'), '-ldl'], check=True)
print('PASS strict production compile')
