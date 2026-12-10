#!/usr/bin/env python3
"""dsc_sym.py <image-path-substring> <symbol>...: unslid VA of exported symbols of one image in rootfs/dsc/dsc (export trie walk). Add the boot's slide yourself."""
import struct, sys, mmap
f = open('/home/user/fakedevice/rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc, io, ic = struct.unpack_from('<IIII', b, 0x10)
maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
def off(va):
    for a, s, fo, mp, ip in maps:
        if a <= va < a + s: return fo + va - a
want = sys.argv[1]; img = None
for i in range(ic):
    addr, mt, ino, po, pad = struct.unpack_from('<QQQII', b, io + i * 32)
    p = b[po:b.find(b'\0', po)].decode()
    if want in p: img = (addr, p); break
if not img: sys.exit('no image')
base = img[0]; h = off(base); ncmds = struct.unpack_from('<I', b, h + 16)[0]; p = h + 32; trie = None; text = None
for _ in range(ncmds):
    c, s = struct.unpack_from('<II', b, p)
    if c == 0x19 and b[p+8:p+24].rstrip(b'\0') == b'__TEXT': text = struct.unpack_from('<Q', b, p + 24)[0]
    if c in (0x22, 0x80000022): trie = struct.unpack_from('<II', b, p + 40)[0:2] if c == 0x22 else None
    if c == 0x80000033: trie = struct.unpack_from('<II', b, p + 8)
    p += s
def uleb(o):
    r = sh = 0
    while True:
        x = b[o]; o += 1; r |= (x & 0x7f) << sh; sh += 7
        if not x & 0x80: return r, o
# the trie offset is a file offset in the (single) cache file for LINKEDIT
def find(sym):
    o = trie[0]; i = 0
    while True:
        tl, q = uleb(o)
        if i == len(sym):
            if tl:
                fl, q2 = uleb(q); val, q3 = uleb(q2); return base + val
            return None
        q = q + tl; n = b[q]; q += 1; nxt = None
        for _ in range(n):
            e = b.find(b'\0', q); lab = b[q:e].decode(); q = e + 1; ch, q = uleb(q)
            if sym[i:].startswith(lab): nxt = (ch, len(lab))
        if not nxt: return None
        o = trie[0] + nxt[0]; i += nxt[1]
for s_ in sys.argv[2:]:
    a = find(s_); print(s_, hex(a) if a else None, img[1])
