#!/usr/bin/env python3
"""dsc_dis.py <unslid_va_hex> <count>: capstone-disassemble count instructions of rootfs/dsc/dsc at that (unslid) VA."""
import struct, sys, mmap
from capstone import *
f = open('/home/user/fakedevice/rootfs/dsc/dsc', 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
mo, mc = struct.unpack_from('<II', b, 0x10); maps = [struct.unpack_from('<QQQII', b, mo + i * 32) for i in range(mc)]
va = int(sys.argv[1], 16); n = int(sys.argv[2])
for a, s, fo, _, _ in maps:
    if a <= va < a + s: d = b[fo + va - a: fo + va - a + 4 * n]; break
for i in Cs(CS_ARCH_ARM64, CS_MODE_ARM).disasm(d, va): print('%x: %s %s' % (i.address, i.mnemonic, i.op_str))
