#!/usr/bin/env python3
"""dsc_xref.py <image-substring> <string>: find <string> inside the image in rootfs/dsc/dsc, then ADRP+ADD xrefs to it within the image and
disassemble (capstone) 60 instructions before each. Addresses are unslid dsc VAs (add the boot slide, 0x12484000)."""
import struct, sys, mmap
from capstone import *
f = open('/home/user/fakedevice/rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc, io, ic = struct.unpack_from('<IIII', b, 0x10)
maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
imgs = sorted((struct.unpack_from('<Q', b, io + i * 32)[0], (lambda o: b[o:b.find(b'\0', o)].decode())(struct.unpack_from('<I', b, io + i * 32 + 24)[0])) for i in range(ic))
def off(va):
    for a, s, fo, _, _ in maps:
        if a <= va < a + s: return fo + va - a
k = [i for i, (a, p) in enumerate(imgs) if sys.argv[1] in p][0]; a0, a1 = imgs[k][0], imgs[k + 1][0]
data = b[off(a0):off(a0) + (a1 - a0)]
needle = sys.argv[2].encode(); md = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
p = data.find(needle)
while p >= 0:
    s = p
    while s > 0 and data[s-1] != 0: s -= 1
    va = a0 + s; print('string at', hex(va), data[s:data.index(b'\0', s)][:80])
    for i in range(0, len(data) - 8, 4):
        w = struct.unpack_from('<I', data, i)[0]
        if (w & 0x9f000000) == 0x90000000:
            rd = w & 31; imm = ((w >> 5) & 0x7ffff) << 2 | ((w >> 29) & 3); imm = (imm ^ 0x100000) - 0x100000
            page = ((a0 + i) & ~0xfff) + (imm << 12)
            if page == va & ~0xfff:
                w2 = struct.unpack_from('<I', data, i + 4)[0]
                if (w2 & 0xffc00000) == 0x91000000 and ((w2 >> 5) & 31) == rd and ((w2 >> 10) & 0xfff) == (va & 0xfff):
                    print('  xref at', hex(a0 + i))
                    st = max(0, i - 4 * 70)
                    for ins in md.disasm(data[st:i + 64], a0 + st): print('    %x: %s %s' % (ins.address, ins.mnemonic, ins.op_str))
    p = data.find(needle, p + 1)
