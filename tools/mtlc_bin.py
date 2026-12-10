#!/usr/bin/env python3
"""mtlc_bin.py <macho> <substr> [ctx]: for a small standalone arm64 Mach-O (e.g. MTLCompilerService), print the disassembly around
every adrp+add reference to a C string containing <substr> (VA = vmaddr + (fileoff delta) per segment)."""
import struct, sys, re
from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
d = open(sys.argv[1], 'rb').read(); pat = sys.argv[2].encode(); ctx = int(sys.argv[3]) if len(sys.argv) > 3 else 30
ncmds = struct.unpack_from('<I', d, 16)[0]; o = 32; segs = []
for _ in range(ncmds):
    c, s = struct.unpack_from('<II', d, o)
    if c == 0x19:
        name = d[o+8:o+24].rstrip(b'\0').decode(); vm, vs, fo, fs = struct.unpack_from('<QQQQ', d, o+24); segs.append((name, vm, vs, fo, fs))
    o += s
def va2off(va):
    for n, vm, vs, fo, fs in segs:
        if vm <= va < vm + vs: return fo + va - vm
def off2va(of):
    for n, vm, vs, fo, fs in segs:
        if fo <= of < fo + fs: return vm + of - fo
cs = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
text = [s for s in segs if s[0] == '__TEXT'][0]; t0, tsz = text[3], text[4]
words = struct.unpack_from('<%dI' % (tsz // 4), d, t0)
i = d.find(pat)
while i >= 0:
    s = d.rfind(b'\0', 0, i) + 1; e = d.find(b'\0', i); va = off2va(s)
    print('STRING', hex(va or 0), d[s:e][:100])
    if va:
        for k, w in enumerate(words):
            if (w & 0x9f000000) == 0x90000000:
                pc = off2va(t0) + k * 4; imm = ((w >> 5) & 0x7ffff) << 2 | ((w >> 29) & 3)
                if imm & (1 << 20): imm -= 1 << 21
                pg = (pc & ~0xfff) + (imm << 12)
                if pg == (va & ~0xfff):
                    for dd in range(1, 4):
                        w2 = words[k + dd]
                        if (w2 & 0xffc00000) == 0x91000000 and ((w2 >> 5) & 31) == (w & 31) and ((w2 >> 10) & 0xfff) == (va & 0xfff):
                            print('XREF', hex(pc + dd * 4))
                            lo = max(0, k - ctx); code = struct.pack('<%dI' % (k + dd + ctx - lo), *words[lo:k + dd + ctx])
                            for ins in cs.disasm(code, off2va(t0) + lo * 4): print('  %x: %s %s' % (ins.address, ins.mnemonic, ins.op_str))
    i = d.find(pat, i + 1)
