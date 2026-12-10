#!/usr/bin/env python3
"""sign_ents.py IN OUT ENTITLEMENTS.plist: re-sign the ad-hoc binary written by ld64.lld with an embedded
entitlements blob. Drops the linker-signed flag, adds special slot 5 (entitlements), recomputes every page hash.
The result is still ad-hoc: it only runs because its CDHash is in our trust-cache module (shell/build_tc.py)."""
import hashlib, struct, sys
src, dst, ents = sys.argv[1:4]
d = bytearray(open(src, 'rb').read()); ent = open(ents, 'rb').read()
ncmds = struct.unpack_from('<I', d, 16)[0]; o = 32; cs = le = None
for _ in range(ncmds):
    cmd, sz = struct.unpack_from('<II', d, o)
    if cmd == 0x1d: cs = o
    if cmd == 0x19 and bytes(d[o+8:o+19]) == b'__LINKEDIT\0': le = o
    o += sz
dataoff, datasize = struct.unpack_from('<II', d, cs + 8)
sig = bytes(d[dataoff:dataoff + datasize]); assert dataoff + datasize == len(d)
cdo = struct.unpack_from('>I', sig, 16)[0]; cd = sig[cdo:]
f = struct.unpack_from('>IIIIIIIIIBBBBIIIIQQQQ', cd, 0)
(magic, length, ver, flags, hoff, ioff, nspec, ncode, climit, hsize, htype, plat, psz, _s2, scat, team, _s3, climit64, esb, esl, esf) = f
assert magic == 0xfade0c02 and htype == 2 and nspec == 0, (hex(magic), htype, nspec)
ident = cd[ioff:cd.index(b'\0', ioff) + 1]
entblob = struct.pack('>II', 0xfade7171, 8 + len(ent)) + ent
# new layout: [header 88][ident][special slots: 5 hashes][code hashes]
hdr_len = 88; nspec = 5; ioff2 = hdr_len; hoff2 = ioff2 + len(ident) + nspec * 32
def cdblob(codehashes, climit_):
    specials = [hashlib.sha256(entblob).digest(), b'\0' * 32, b'\0' * 32, b'\0' * 32, b'\0' * 32]  # slot 5 first (most negative), then 4,3,2,1
    hdr = struct.pack('>IIIIIIIIIBBBBIIIIQQQQ', 0xfade0c02, 0, ver, (flags & ~0x20000) & 0xffffffff, hoff2, ioff2, nspec, len(codehashes), climit_, 32, 2, plat, psz, 0, 0, 0, 0,
                      climit_, esb, esl, esf)
    b = hdr + ident + b''.join(specials) + b''.join(codehashes)
    return struct.pack('>II', 0xfade0c02, len(b)) + b[8:]
# strip old signature, size the new one, patch load commands, hash pages
body = bytes(d[:dataoff])
cdlen = len(cdblob([b'\0' * 32] * (-(-dataoff // 4096)), dataoff))
newsig_len = 12 + 16 + cdlen + len(entblob)
newsig_len_al = (newsig_len + 15) & ~15
lefo = struct.unpack_from('<Q', d, le + 40)[0]
struct.pack_into('<II', d, cs + 8, dataoff, newsig_len_al)
struct.pack_into('<Q', d, le + 48, dataoff + newsig_len_al - lefo)                 # filesize
struct.pack_into('<Q', d, le + 32, (dataoff + newsig_len_al - lefo + 0x3fff) & ~0x3fff)  # vmsize
head = bytes(d[:dataoff])
hashes = [hashlib.sha256(head[i:i + 4096]).digest() for i in range(0, len(head), 4096)]
cdb = cdblob(hashes, dataoff)
sb_hdr = struct.pack('>III', 0xfade0cc0, 0, 2) + struct.pack('>II', 0, 12 + 16) + struct.pack('>II', 5, 12 + 16 + len(cdb))
sb = sb_hdr + cdb + entblob
sb = struct.pack('>II', 0xfade0cc0, len(sb)) + sb[8:]
out = head + sb + b'\0' * (newsig_len_al - len(sb))
open(dst, 'wb').write(out)
print('signed', dst, len(out), 'bytes; sig', len(sb), 'cd', len(cdb), 'ents', len(entblob))
