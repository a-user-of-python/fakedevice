#!/usr/bin/env python3
"""blxref.py <target_va_hex>...: find BL/B call sites to each target in executable segments of the kernelcache.
Also reports 8-byte little-endian pointers to the target (vtable / function-pointer entries, PAC bits ignored)."""
import sys, struct
KC = '/home/user/fakedevice/kernelcache/kernelcache.raw'
b = open(KC, 'rb').read()
ncmds = struct.unpack_from('<I', b, 16)[0]; o = 32; segs = []
for _ in range(ncmds):
    cmd, sz = struct.unpack_from('<II', b, o)
    if cmd == 0x19:
        va, vs, fo, fs, mx, ip = struct.unpack_from('<QQQQII', b, o + 24); segs.append((va, fo, fs, ip, b[o+8:o+24].rstrip(b'\0')))
    o += sz
for t in (int(a, 16) for a in sys.argv[1:]):
    print(hex(t))
    for va, fo, fs, ip, name in segs:
        if ip & 4:
            for i in range(0, fs, 4):
                w = struct.unpack_from('<I', b, fo + i)[0]
                if (w & 0x7C000000) == 0x14000000:
                    imm = w & 0x3FFFFFF
                    if imm & 0x2000000: imm -= 0x4000000
                    if va + i + imm * 4 == t: print('  %s %x' % ('bl' if w >> 31 else 'b ', va + i))
        else:
            low = t & 0xFFFFFFFFFF
            for i in range(0, fs - 7, 8):
                v = struct.unpack_from('<Q', b, fo + i)[0]
                if v == t or (v & 0xFFFFFFFFFF) == (t & 0xFFFFFFFFFF) and (v >> 62) == 2: print('  ptr %s %x %x' % (name.decode(), va + i, v))
