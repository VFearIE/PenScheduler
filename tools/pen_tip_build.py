#!/usr/bin/env python3
"""Build the self contained pen-tip guard for the device or a requested host."""
from pathlib import Path
import os
import shutil
import struct
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "native" / "pen_tip_guard.c"
OUT_DIR = ROOT / ".build" / "pen-tip-guard"
OUT_DIR.mkdir(parents=True, exist_ok=True)
OUT = OUT_DIR / "pen-tip-guard"

zig = os.environ.get("ZIG_EXE")
cc = os.environ.get("CC")
if zig:
    compiler = [zig, "cc", "-target", os.environ.get("ZIG_TARGET", "aarch64-linux-musl")]
elif cc:
    compiler = [cc]
else:
    compiler = [shutil.which("musl-gcc") or shutil.which("gcc") or "cc"]

cmd = compiler + ["-static", "-std=c11", "-Os", "-s", "-Wall", "-Wextra", "-Werror", "-o", str(OUT), str(SRC)]
print("BUILD", " ".join(cmd))
subprocess.run(cmd, cwd=ROOT, check=True)
data = OUT.read_bytes()
if data[:4] != b"\x7fELF" or data[4] != 2:
    raise SystemExit("not a 64-bit ELF")
machine = struct.unpack_from("<H", data, 18)[0]
if machine != 183:
    raise SystemExit(f"expected AArch64 ELF machine 183, got {machine}")
OUT.chmod(0o700)
print("PASS pen-tip-guard", len(data), "bytes", "aarch64-static")
