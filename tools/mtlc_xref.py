#!/usr/bin/env python3
"""mtlc_xref.py <substring> [ctx]: find C strings containing <substring> in rootfs/dsc/dsc, find adrp+add xrefs in the
cache text, print unslid VA, image and a capstone disassembly window (ctx instructions each side, default 40)."""
import struct, sys, mmap, numpy as np
from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
f = open('rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc, io, ic = struct.unpack_from('<IIII', b, 0x10)
maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
imgs = sorted((struct.unpack_from('<Q', b, io + i * 32)[0], (lambda o: b[o:b.find(b'\0', o)].decode())(struct.unpack_from('<I', b, io + i * 32 + 24)[0])) for i in range(ic))
def va_of(off):
    for a, s, fo, mp, ip in maps:
        if fo <= off < fo + s: return a + off - fo
def img_of(va):
    r = None
    for a, p in imgs:
        if a <= va: r = p
    return r
pat = sys.argv[1].encode(); ctx = int(sys.argv[2]) if len(sys.argv) > 2 else 40
cs = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
def scan(va, ctx):
    """xrefs to va inside the image that contains it (images are contiguous in the cache text mapping)."""
    ia = max(a for a, p in imgs if a <= va); nxt = min([a for a, p in imgs if a > ia] + [maps[0][0] + maps[0][1]])
    for a, s_, fo, mp, ip in maps:
        if a <= ia < a + s_: base_fo = fo + ia - a; break
    code = np.frombuffer(b, dtype='<u4', count=(nxt - ia) // 4, offset=base_fo)
    adrp = np.nonzero((code & 0x9f000000) == 0x90000000)[0]
    w = code[adrp].astype(np.int64); imm = (((w >> 5) & 0x7ffff) << 2) | ((w >> 29) & 3)
    imm = np.where(imm & (1 << 20), imm - (1 << 21), imm); pcs = ia + adrp.astype(np.int64) * 4
    page = (pcs & ~0xfff) + (imm << 12); rd = (w & 31)
    for h in np.nonzero(page == (va & ~0xfff))[0]:
        k = int(adrp[h])
        for d in range(1, 4):
            wd = int(code[k + d])
            if (wd & 0xffc00000) == 0x91000000 and ((wd >> 5) & 31) == rd[h] and ((wd >> 10) & 0xfff) == (va & 0xfff):
                pc = ia + (k + d) * 4; print('XREF at', hex(pc), img_of(pc))
                lo = max(0, k - ctx); data = bytes(code[lo:k + d + ctx].tobytes())
                for ins in cs.disasm(data, ia + lo * 4): print('  %x: %s %s' % (ins.address, ins.mnemonic, ins.op_str))
                break
pat = sys.argv[1].encode(); ctx = int(sys.argv[2]) if len(sys.argv) > 2 else 40
i = b.find(pat)
while i >= 0:
    s = b.rfind(b'\0', 0, i) + 1; e = b.find(b'\0', i); va = va_of(s)
    print('STRING', hex(s), hex(va) if va else None, b[s:e][:140])
    if va: scan(va, ctx)
    i = b.find(pat, i + 1)
