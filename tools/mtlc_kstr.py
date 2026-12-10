#!/usr/bin/env python3
"""mtlc_kstr.py <va_hex>...: for each kernel VA, list C strings referenced (adrp+add) within the +-0x300 bytes around it."""
import struct, sys, re
d = open('kernelcache/kernelcache.raw', 'rb').read()
ncmds = struct.unpack_from('<I', d, 16)[0]; o = 32; segs = []
for _ in range(ncmds):
    c, s = struct.unpack_from('<II', d, o)
    if c == 0x19:
        vm, vs, fo, fs = struct.unpack_from('<QQQQ', d, o + 24); segs.append((vm, vs, fo, fs))
    o += s
def off(va):
    for vm, vs, fo, fs in segs:
        if vm <= va < vm + vs and fs: return fo + va - vm
def cstr(va):
    f = off(va)
    if f is None: return None
    e = d.find(b'\0', f, f + 160); x = d[f:e]
    return x.decode('latin1') if len(x) >= 3 and all(32 <= c < 127 for c in x) else None
for a in sys.argv[1:]:
    va = int(a, 16); base = off(va); out = []
    pg = {}
    for k in range(-0xc0, 0xc0):
        w = struct.unpack_from('<I', d, base + k * 4)[0]
        if (w & 0x9f000000) == 0x90000000:
            imm = ((w >> 5) & 0x7ffff) << 2 | ((w >> 29) & 3)
            if imm & (1 << 20): imm -= 1 << 21
            pg[w & 31] = ((va + k * 4) & ~0xfff) + (imm << 12)
        elif (w & 0xffc00000) == 0x91000000 and ((w >> 5) & 31) in pg:
            t = pg[(w >> 5) & 31] + ((w >> 10) & 0xfff); s = cstr(t)
            if s: out.append(s[:90])
    print(a, out[:6])
