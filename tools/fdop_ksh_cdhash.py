#!/usr/bin/env python3
"""fdop_ksh_cdhash.py <volumes.fdop> <shell-binary>: compare the CDHash of krnl11-sh inside the volumes patch with the
current shell build. Exit 1 on mismatch. (A stale patch makes the page boot fail in AMFI; the page now trusts the
patch's own binary, but the patch should still be rebuilt with tools/make_overlay_patch.py when the shell changes.)"""
import sys, struct, tempfile, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'shell')); import build_tc
p = open(sys.argv[1], 'rb').read()
n, pl, sl = struct.unpack_from('<III', p, 8); o = 24 + pl + sl; blocks = {}
for _ in range(n):
    lba, t = struct.unpack_from('<QB', p, o); o += 9
    if t == 1: o += 4; continue
    nr, = struct.unpack_from('<H', p, o); o += 2; b = bytearray(4096)
    for _ in range(nr):
        a, l = struct.unpack_from('<HH', p, o); b[a:a + l] = p[o + 4:o + 4 + l]; o += 4 + l
    blocks[lba] = bytes(b)
heads = [l for l, b in blocks.items() if b[:8] == bytes.fromhex('cffaedfe0c000001')]
want = build_tc.cdhash(sys.argv[2]).hex(); bad = 0
for h in heads:
    k = 0
    while h + k in blocks: k += 1
    with tempfile.NamedTemporaryFile(delete=False) as f: f.write(b''.join(blocks[h + i] for i in range(k)))
    try: got = build_tc.cdhash(f.name).hex()
    except SystemExit: continue
    finally: os.unlink(f.name)
    print(f'block {h:#x}: patch ksh cdhash {got}, shell build {want}', 'OK' if got == want else 'STALE'); bad |= got != want
sys.exit(1 if bad or not heads else 0)
