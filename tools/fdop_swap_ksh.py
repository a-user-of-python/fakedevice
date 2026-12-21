#!/usr/bin/env python3
"""fdop_swap_ksh.py <in.fdop> <new-ksh> <out.fdop>: put a new krnl11-sh build into the website's volumes patch
(build/volumes.fdop) without the IPSW's System image. The patch stores, per block, the byte ranges that differ from the
pristine image (type 0) or a SEP img4 block (type 1); see tools/make_overlay_patch.py.

What it changes, and nothing else:
  * every copy of the old shell (a Mach-O whose blocks are all in the patch): its blocks become literal blocks holding the
    new binary, zero-padded. The new binary must fit the file's allocated blocks (alloced_size in its dstream).
  * each inode record of those copies: the j_dstream size (and total_bytes_written when it equals the old size) is set to
    the new size. The B-tree node holding it was edited in place by the authoring tools, so the patch has its changed
    bytes but not the pristine rest; the node's Fletcher-64 checksum is updated from the stored one by the change of the
    words alone (the sums are linear in each word), so the pristine bytes are not needed.
The output holds only our own bytes, as the input did."""
import sys, struct, hashlib, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shell')); import build_tc
BS, M = 4096, 0xffffffff
src, newp, dst = sys.argv[1:4]
p = open(src, 'rb').read(); new = open(newp, 'rb').read()
n, pl, sl = struct.unpack_from('<III', p, 8); hdr = p[:24 + pl + sl]; o = 24 + pl + sl
recs = []                                   # [lba, type, payload]; type 0 payload = list of [offset, bytearray]
for _ in range(n):
    lba, t = struct.unpack_from('<QB', p, o); o += 9
    if t == 1: recs.append([lba, 1, p[o:o + 4]]); o += 4; continue
    nr, = struct.unpack_from('<H', p, o); o += 2; rs = []
    for _ in range(nr):
        a, l = struct.unpack_from('<HH', p, o); rs.append([a, bytearray(p[o + 4:o + 4 + l])]); o += 4 + l
    recs.append([lba, 0, rs])
assert o == len(p), 'trailing bytes in patch'
byl = {r[0]: r for r in recs if r[1] == 0}
def zblk(lba):                              # the block with unknown (pristine) bytes as zero
    b = bytearray(BS)
    for a, d in byl[lba][2]: b[a:a + len(d)] = d
    return b
def covered(lba, a, l): return any(x <= a and a + l <= x + len(d) for x, d in byl[lba][2])
def setbytes(lba, a, data):                 # only inside existing ranges: the rest of the block is Apple's
    for x, d in byl[lba][2]:
        if x <= a and a + len(data) <= x + len(d): d[a - x:a - x + len(data)] = data; return
    raise SystemExit(f'block {lba:#x} +{a}: bytes not in the patch')
def sig_end(b):
    nc, = struct.unpack_from('<I', b, 16); off = 32
    for _ in range(nc):
        c, cs = struct.unpack_from('<II', b, off)
        if c == 0x1d: d, s = struct.unpack_from('<II', b, off + 8); return d + s
        off += cs
def fletcher(b):                            # APFS object checksum over bytes 8..
    s1 = s2 = 0
    for (w,) in struct.iter_unpack('<I', b[8:]): s1 = (s1 + w) % M; s2 = (s2 + s1) % M
    c1 = M - ((s1 + s2) % M); c2 = M - ((s1 + c1) % M); return (c2 << 32) | c1
def ck_update(ck, changes):                 # changes: [(word index from byte 8, old, new)]; N words in total
    N = (BS - 8) // 4; c1, c2 = ck & M, ck >> 32
    s1 = (M - c2 - c1) % M; s2 = (M - c1 - s1) % M
    for i, a, b in changes: d = (b - a) % M; s1 = (s1 + d) % M; s2 = (s2 + (N - i) * d) % M
    c1 = M - ((s1 + s2) % M); c2 = M - ((s1 + c1) % M); return (c2 << 32) | c1
# self-test of the checksum update on blocks whose stored checksum checks out over the patch's bytes (pristine zeros)
ok = 0
for lba in byl:
    b = zblk(lba); ck, = struct.unpack_from('<Q', b, 0)
    if ck == 0 or fletcher(b) != ck: continue
    w = 5; old, = struct.unpack_from('<I', b, 8 + 4 * w); b2 = bytearray(b); struct.pack_into('<I', b2, 8 + 4 * w, old ^ 0x1234)
    assert ck_update(ck, [(w, old, old ^ 0x1234)]) == fletcher(b2), 'checksum update self-test failed'
    ok += 1
    if ok >= 8: break
assert ok, 'no whole block with a valid checksum to test against'
print('checksum update self-test ok on', ok, 'blocks')
# the old shell copies
heads = []
for lba in byl:
    b = zblk(lba)
    if b[:8] != bytes.fromhex('cffaedfe0c000001'): continue
    end = sig_end(b); nb = (end + BS - 1) // BS
    if not end or any(lba + i not in byl for i in range(nb)): continue
    heads.append((lba, end))
assert heads, 'no krnl11-sh copy in the patch'
olds = {e for _, e in heads}; assert len(olds) == 1, f'copies differ in size: {olds}'
old = olds.pop(); print('old shell:', len(heads), 'copies at', ', '.join(f'{h:#x}' for h, _ in heads), old, 'bytes; new', len(new), 'bytes')
# the inode records: j_dstream {size, alloced_size, crypto, total_bytes_written, total_bytes_read}
found = []
for lba in byl:
    b = zblk(lba); i = 0
    while True:
        i = b.find(struct.pack('<Q', old), i)
        if i < 0: break
        al, = struct.unpack_from('<Q', b, i + 8)
        if al and al % BS == 0 and al >= old and covered(lba, i, 8) and covered(lba, 0, 8): found.append((lba, i, al))
        i += 1
assert len(found) == len(heads), f'expected {len(heads)} inode dstreams of size {old}, found {len(found)}: {found}'
for lba, i, al in found:
    assert len(new) <= al, f'new shell {len(new)} bytes does not fit the allocated {al}'
    b = zblk(lba); ck, = struct.unpack_from('<Q', b, 0); ch = []
    fields = [i] + ([i + 24] if struct.unpack_from('<Q', b, i + 24)[0] == old and covered(lba, i + 24, 8) else [])
    for f in fields:
        nb = bytearray(b); struct.pack_into('<Q', nb, f, len(new))
        for w in range((f - 8) // 4, (f - 8 + 8 + 3) // 4):
            if 8 + 4 * w + 4 > BS: break
            a, = struct.unpack_from('<I', b, 8 + 4 * w); c, = struct.unpack_from('<I', nb, 8 + 4 * w)
            if a != c: ch.append((w, a, c))
        b = nb
        # a word may straddle pristine bytes (zero here); its change new - old is the same whatever they are
        setbytes(lba, f, struct.pack('<Q', len(new)))
    nck = ck_update(ck, ch); setbytes(lba, 0, struct.pack('<Q', nck))
    print(f'inode dstream in block {lba:#x} +{i}: size {old} -> {len(new)} ({len(fields)} field(s)), alloced {al}, checksum {ck:#x} -> {nck:#x}')
# the data blocks: literal
pad = new + bytes((-len(new)) % BS)
for h, _ in heads:
    for k in range(len(pad) // BS): byl[h + k][2] = [[0, bytearray(pad[k * BS:(k + 1) * BS])]]
out = bytearray(hdr)
for lba, t, pay in recs:
    out += struct.pack('<QB', lba, t)
    if t == 1: out += pay; continue
    out += struct.pack('<H', len(pay))
    for a, d in pay: out += struct.pack('<HH', a, len(d)) + d
open(dst, 'wb').write(out)
print('wrote', dst, len(out), 'bytes; new shell cdhash', build_tc.cdhash(newp).hex())
