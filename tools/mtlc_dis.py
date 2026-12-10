#!/usr/bin/env python3
"""mtlc_dis.py <unslid_va_hex> <ninsn> [callers]: disassemble the dyld cache (rootfs/dsc/dsc) at an unslid VA; with 'callers',
list BL sites in the same image that target the VA instead."""
import struct, sys, mmap, numpy as np
from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
f = open('rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc, io, ic = struct.unpack_from('<IIII', b, 0x10)
maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
imgs = sorted((struct.unpack_from('<Q', b, io + i * 32)[0], (lambda o: b[o:b.find(b'\0', o)].decode())(struct.unpack_from('<I', b, io + i * 32 + 24)[0])) for i in range(ic))
def off(va):
    for a, s, fo, mp, ip in maps:
        if a <= va < a + s: return fo + va - a
va = int(sys.argv[1], 16); n = int(sys.argv[2]); cs = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
if len(sys.argv) > 3 and sys.argv[3] == 'callers':
    ia = max(a for a, p in imgs if a <= va); nxt = min(a for a, p in imgs if a > ia)
    code = np.frombuffer(b, dtype='<u4', count=(nxt - ia) // 4, offset=off(ia)); idx = np.nonzero((code & 0xfc000000) == 0x94000000)[0]
    w = code[idx].astype(np.int64); imm = w & 0x3ffffff; imm = np.where(imm & (1 << 25), imm - (1 << 26), imm)
    for k in idx[(ia + idx.astype(np.int64) * 4 + imm[...] * 0) >= 0]:
        pass
    tgt = ia + idx.astype(np.int64) * 4 + imm * 4
    for k in idx[tgt == va]: print('call from %x' % (ia + int(k) * 4))
else:
    o = off(va)
    import re
    pg = {}
    def cstr(t):
        ot = off(t)
        if ot is None: return ''
        e = b.find(b'\0', ot, ot + 200); x = b[ot:e if e > 0 else ot + 100]
        return repr(x.decode('latin1')) if len(x) >= 4 and all(32 <= c < 127 or c in (9, 10) for c in x) else ''
    for ins in cs.disasm(bytes(b[o:o + n * 4]), va):
        note = ''
        mm = re.match(r'(x\d+), #(0x[0-9a-f]+)$', ins.op_str)
        if ins.mnemonic == 'adrp' and mm: pg[mm.group(1)] = int(mm.group(2), 16)
        mm = re.match(r'(x\d+), (x\d+), #(0x[0-9a-f]+)$', ins.op_str)
        if ins.mnemonic == 'add' and mm and mm.group(2) in pg: note = '   ; ' + cstr(pg[mm.group(2)] + int(mm.group(3), 16))
        print('%x: %s %s%s' % (ins.address, ins.mnemonic, ins.op_str, note))
