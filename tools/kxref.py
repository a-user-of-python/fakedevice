#!/usr/bin/env python3
"""kxref.py <kernelcache.raw> <needle> [...]: find string(s) in the kernelcache and the ADRP/ADD xrefs to them (virtual addresses), plus the
containing function start (nearest preceding STP x29,x30 prologue / PACIBSP). Static helper for placing kernel-side probes (kernel is stripped)."""
import sys, struct
d = open(sys.argv[1], 'rb').read()
segs = []
n = struct.unpack_from('<I', d, 16)[0]; off = 32
for i in range(n):
    c, s = struct.unpack_from('<II', d, off)
    if c == 0x19:
        name = d[off+8:off+24].rstrip(b'\0').decode(); vm, vs, fo, fs = struct.unpack_from('<QQQQ', d, off+24)
        if fs: segs.append((name, vm, vs, fo, fs))
    off += s
def f2v(fo):
    for _, vm, vs, o, fs in segs:
        if o <= fo < o+fs: return vm + fo - o
def v2f(v):
    for _, vm, vs, o, fs in segs:
        if vm <= v < vm+fs: return o + v - vm
text = [(vm, o, fs) for nm, vm, vs, o, fs in segs if 'TEXT_EXEC' in nm or nm == '__TEXT']
words = {}
for needle in sys.argv[2:]:
    nb = needle.encode(); p = 0
    while True:
        p = d.find(nb, p)
        if p < 0: break
        # start of the C string
        s = p
        while s > 0 and d[s-1] != 0: s -= 1
        va = f2v(s); print(f'string {needle!r} at file {s:#x} va {va:#x}: {d[s:d.index(b"\0", s)][:90]!r}')
        for vm, o, fs in text:
            for i in range(0, fs, 4):
                w = struct.unpack_from('<I', d, o+i)[0]
                if (w & 0x9f000000) == 0x90000000:   # ADRP
                    rd = w & 31; imm = ((w >> 5) & 0x7ffff) << 2 | ((w >> 29) & 3); imm = (imm ^ 0x100000) - 0x100000
                    page = ((vm + i) & ~0xfff) + (imm << 12)
                    if page == (va & ~0xfff):
                        for j in range(1, 4):
                            w2 = struct.unpack_from('<I', d, o+i+4*j)[0]
                            if (w2 & 0xffc00000) == 0x91000000 and ((w2 >> 5) & 31) == rd and ((w2 >> 10) & 0xfff) == (va & 0xfff):
                                pc = vm + i; k = i
                                while k > 0:
                                    x = struct.unpack_from('<I', d, o+k)[0]
                                    if x == 0xd503237f or (x & 0xffc07fff) == 0xa9807bfd: break
                                    k -= 4
                                print(f'   xref at {pc:#x}  func ~{vm+k:#x}'); break
        p += 1
