#!/usr/bin/env python3
"""make_overlay_patch.py <pristine.img> <volumes.overlay> <sep.im4p> <sep.img4> <out.fdop>
Turns the authored-volume overlay into a patch that holds only our own bytes, so the website can rebuild the
overlay from the user's own IPSW: each block is either byte ranges that differ from the pristine System image
block (type 0), or a block of the personalized SEP img4 (type 1), which the page rebuilds as
prefix + IM4P (from the IPSW) + suffix (our IM4M). No Apple bytes are written to the output."""
import sys, struct
img, ovp, im4p_p, img4_p, out = sys.argv[1:6]
BS = 4096
im4p = open(im4p_p, 'rb').read(); img4 = open(img4_p, 'rb').read()
at = img4.find(im4p); assert at >= 0
prefix, suffix = img4[:at], img4[at + len(im4p):]
nb4 = (len(img4) + BS - 1) // BS
img4blk = {}
for k in range(nb4):
    b = img4[k*BS:(k+1)*BS]; img4blk.setdefault(b.ljust(BS, b'\0'), k)
f = open(img, 'rb'); ov = open(ovp, 'rb').read()
recs = []; t1 = 0
for o in range(0, len(ov) - 8 - BS + 1, 8 + BS):
    lba = struct.unpack_from('<Q', ov, o)[0]; blk = ov[o+8:o+8+BS]
    if blk in img4blk: recs.append(struct.pack('<QBI', lba, 1, img4blk[blk])); t1 += 1; continue
    if lba >= 2**44: base = bytes(BS)   # other NVMe namespaces: no image base
    else: f.seek(lba * BS); base = f.read(BS).ljust(BS, b'\0')
    rngs = []; i = 0
    while i < BS:
        if blk[i] == base[i]: i += 1; continue
        j = i
        while j < BS:
            if blk[j] != base[j]: j += 1; continue
            k = j
            while k < BS and k - j < 8 and blk[k] == base[k]: k += 1
            if k < BS and k - j < 8: j = k; continue
            break
        rngs.append((i, blk[i:j])); i = j
    recs.append(struct.pack('<QBH', lba, 0, len(rngs)) + b''.join(struct.pack('<HH', a, len(d)) + d for a, d in rngs))
hdr = b'FDOP' + struct.pack('<IIIII', 1, len(recs), len(prefix), len(suffix), len(im4p))
open(out, 'wb').write(hdr + prefix + suffix + b''.join(recs))
print('records', len(recs), 'img4 blocks', t1, 'bytes', len(hdr) + len(prefix) + len(suffix) + sum(map(len, recs)))
