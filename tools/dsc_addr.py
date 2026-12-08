#!/usr/bin/env python3
"""dsc_addr.py <slide_hex> <va_hex>...: map slid shared-cache addresses to image path + offset, using the local
(git-ignored) rootfs/dsc/dsc extracted with apfs_cat. slide 'find:<va>:<hexbytes>' searches for the slide."""
import struct, sys, mmap
f = open('/home/user/fakedevice/rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc, io, ic = struct.unpack_from('<IIII', b, 0x10, )
maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
imgs = []
for i in range(ic):
    addr, mt, ino, po, pad = struct.unpack_from('<QQQII', b, io + i * 32)
    p = b[po:b.find(b'\0', po)].decode(); imgs.append((addr, p))
imgs.sort()
def off(va):
    for a, s, fo, mp, ip in maps:
        if a <= va < a + s: return fo + va - a
arg = sys.argv[1]
if arg.startswith('find:'):
    _, va, hx = arg.split(':'); pat = bytes.fromhex(hx); i = b.find(pat)
    while i >= 0:
        for a, s, fo, mp, ip in maps:
            if fo <= i < fo + s: print('slide', hex(int(va, 16) - (a + i - fo)))
        i = b.find(pat, i + 1)
    sys.exit()
slide = int(arg, 16)
for v in sys.argv[2:]:
    va = int(v, 16) - slide; best = None
    for a, p in imgs:
        if a <= va: best = (a, p)
    print(v, '->', hex(va), best[1] if best else '?', hex(va - best[0]) if best else '')
