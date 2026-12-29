#!/usr/bin/env python3
"""Read-only ELF admission: real local firmware plus adversarial mutations."""
import os
from pathlib import Path
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
FIRMWARE = [ROOT.parent / 'transparency-research/libfalcon.so', ROOT.parent / 'touch-explore/x7-libfalcon.so']
EXPECTED = [(0x44b8f0, 0x5605b8, 0x330740, 0x44c8b0), (0x47c960, 0xa0f520, 0x33ae00, 0x47d920)]
DRIVER = r'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "touch_layout.h"
int main(int argc,char **argv){
 if(argc!=2)return 2;
 struct touch_layout a;memset(&a,0x55,sizeof a);
 int ok=touch_layout_read_file(argv[1],&a);
 if(!ok&&(a.distance||a.slot||a.nav||a.engine||a.name))return 3;
 printf("%d %lx %lx %lx %lx\n",ok,(unsigned long)a.distance,(unsigned long)a.slot,(unsigned long)a.nav,(unsigned long)a.engine);
 return 0;
}
'''

class ELF:
    def __init__(self, data):
        self.b = bytearray(data)
        self.shoff = struct.unpack_from('<Q', data, 40)[0]
        count = struct.unpack_from('<H', data, 60)[0]
        self.sh = [struct.unpack_from('<IIQQQQIIQQ', data, self.shoff + i * 64) for i in range(count)]
        self.sy = next(s for s in self.sh if s[1] == 11)
        self.st = self.sh[self.sy[6]]
        self.names = {}
        for i in range(self.sy[5] // 24):
            off = self.sy[4] + i * 24
            name, info, other, sec, addr, size = struct.unpack_from('<IBBHQQ', data, off)
            end = data.index(0, self.st[4] + name)
            self.names[data[self.st[4] + name:end].decode()] = (i, off, addr, size)
    def offset(self, addr):
        for s in self.sh:
            if s[1] != 8 and s[3] <= addr < s[3] + s[5]:
                return s[4] + addr - s[3]
        raise ValueError(hex(addr))
    def rel(self, name):
        idx = self.names[name][0]
        for s in self.sh:
            if s[1] == 4:
                for o in range(s[4], s[4] + s[5], 24):
                    if struct.unpack_from('<Q', self.b, o + 8)[0] >> 32 == idx:
                        return o
        raise ValueError(name)

DIST = '_ZN7greenui31scroller_getSplineFlingDistanceEf'
NAV = '_ZN6falcon14getJSNavigatorEP9JSContext'
APP = '_ZNK6falcon9FalconApp10getAppNameB5cxx11Ev'
ENGINE = '_ZN7greenui8Scroller22getSplineFlingDistanceEf'


def run():
    with tempfile.TemporaryDirectory(prefix='touch-layout117-') as td:
        td = Path(td)
        source, binary, fixture = td/'driver.c', td/'driver', td/'fixture.so'
        source.write_text(DRIVER)
        subprocess.run([os.environ.get('CC', 'gcc'), '-std=c11', '-Wall', '-Wextra', '-Werror', '-O2', '-I'+str(ROOT/'native'), str(source), '-o', str(binary)], check=True)
        checks = 0
        def check(label, data, expected=None):
            nonlocal checks
            fixture.write_bytes(data)
            r = subprocess.run([str(binary), str(fixture)], text=True, capture_output=True, check=True)
            vals = tuple(int(x, 16) for x in r.stdout.split())
            assert vals == ((1,) + expected if expected else (0, 0, 0, 0, 0)), (label, r.stdout, r.stderr)
            checks += 1
        for path, expected in zip(FIRMWARE, EXPECTED):
            assert path.is_file(), f'Local firmware required: {path}'
            original = path.read_bytes()
            elf = ELF(original)
            check(path.name, original, expected)
            check('padding and arbitrary board metadata', original + b'board=unknown,rk9999\0' + bytes(8192), expected)
            # Section table may move; discovery must follow ELF metadata.
            moved = bytearray(original)
            newoff = (len(moved) + 7) & ~7
            moved.extend(bytes(newoff-len(moved)))
            moved.extend(original[elf.shoff:elf.shoff+len(elf.sh)*64])
            struct.pack_into('<Q', moved, 40, newoff)
            check('moved section table', moved, expected)
            def mutate(label, offset, value):
                b = bytearray(original); b[offset:offset+len(value)] = value; check(label, b)
            mutate('class', 4, b'\1')
            mutate('byte order', 5, b'\2')
            mutate('architecture', 18, b'\x3e\0')
            mutate('program header overflow', 32, struct.pack('<Q', 2**64-8))
            mutate('section header overflow', 40, struct.pack('<Q', 2**64-8))
            mutate('unknown FPU computation', elf.offset(expected[0])+20, bytes(4))
            mutate('unknown navigator semantics', elf.offset(expected[2])+68, bytes(4))
            mutate('unknown getter field', elf.offset(elf.names[APP][2])+28, bytes(4))
            mutate('oversized symbol', elf.names[DIST][1]+16, struct.pack('<Q', 2**64-1))
            rel = elf.rel(DIST)
            mutate('rela address overflow', rel, struct.pack('<Q', 2**64-8))
            mutate('wrong relocation kind', rel+8, struct.pack('<Q', elf.names[DIST][0]<<32 | 1025))
            mutate('nonzero relocation addend', rel+16, struct.pack('<Q', 1))
            # Wrapper branch is exactly one B to an audited ADRP/LDR/ADD/BR.
            w = struct.unpack_from('<I', original, elf.offset(expected[3]))[0]
            imm = w & 0x3ffffff
            if imm & 0x2000000: imm -= 0x4000000
            plt = elf.offset(expected[3] + imm*4)
            mutate('wrong PLT slot load', plt+4, struct.pack('<I', struct.unpack_from('<I', original, plt+4)[0] ^ (1<<10)))
            mutate('wrong PLT ADD', plt+8, struct.pack('<I', struct.unpack_from('<I', original, plt+8)[0] ^ (1<<10)))
            mutate('wrong PLT branch register', plt+12, bytes(4))
            mutate('wrapper BL instead of B', elf.offset(expected[3]), struct.pack('<I', w | 0x80000000))
            # Duplicate distance symbol under another symbol's name.
            other = elf.names[ENGINE][1]
            mutate('duplicate symbol', other, original[elf.names[DIST][1]:elf.names[DIST][1]+4])
            # Duplicate target relocation under a different PLT entry.
            otherrel = rel+24
            mutate('duplicate relocation', otherrel, original[rel:rel+24])
            for n in (0, 4, 63, len(original)-1): check('truncated', original[:n])
        print(f'PASS touch-layout117: {checks} cases, strict C11 GCC/musl; P5 + X7')

if __name__ == '__main__':
    run()
