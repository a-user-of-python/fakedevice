#!/usr/bin/env python3
"""apfs_cat.py <path-in-System-volume> <out> [offset len]: extract a file (or a range) from the System volume
using rootfs/sysrecs.pkl (System fs records) and the raw container image. Reports inode flags/xattrs and extents."""
import pickle, struct, sys
BS = 4096
recs = pickle.load(open('rootfs/sysrecs.pkl', 'rb'))
J_INODE, J_XATTR, J_EXT, J_DREC = 3, 4, 8, 9
def kids(ino): return {k[12:-1].decode(): struct.unpack_from('<Q', v)[0] for t, k, v in recs.get(ino, []) if t == J_DREC}
ino = 2
for part in sys.argv[1].strip('/').split('/'): ino = kids(ino)[part]
iv = next(v for t, k, v in recs[ino] if t == J_INODE)
private_id = struct.unpack_from('<Q', iv, 8)[0]; iflags = struct.unpack_from('<Q', iv, 48)[0]
print('ino', ino, 'private_id', private_id, 'internal_flags', hex(iflags))
for t, k, v in recs[ino]:
    if t == J_XATTR: print('xattr', k[12:-1].decode(errors='replace'), len(v))
exts = sorted((struct.unpack_from('<Q', k, 8)[0], struct.unpack_from('<QQ', v)) for t, k, v in recs.get(private_id, []) if t == J_EXT)
size = sum(lf & ((1 << 56) - 1) for la, (lf, pb) in exts)
print('extents', len(exts), 'bytes', size, 'first', [(hex(la), hex(lf & ((1<<56)-1)), pb) for la, (lf, pb) in exts[:4]])
off = int(sys.argv[3], 0) if len(sys.argv) > 3 else 0; ln = int(sys.argv[4], 0) if len(sys.argv) > 4 else size - off
img = open('rootfs/rootfs-18H17.img', 'rb'); out = bytearray()
for la, (lf, pb) in exts:
    n = lf & ((1 << 56) - 1); a, b = max(off, la), min(off + ln, la + n)
    if a < b: img.seek(pb * BS + (a - la)); out += img.read(b - a)
def read_obj(obj_id, length):
    data = bytearray()
    for la, (lf, pb) in sorted((struct.unpack_from('<Q', k, 8)[0], struct.unpack_from('<QQ', v)) for t, k, v in recs.get(obj_id, []) if t == J_EXT):
        img.seek(pb * BS); data += img.read(lf & ((1 << 56) - 1))
    return bytes(data[:length])
xat = {k[12:-1]: v for t, k, v in recs[ino] if t == J_XATTR}
if not exts and b'com.apple.decmpfs' in xat or (not exts and any(n.endswith(b'decmpfs') for n in xat)):
    # Transparent compression (decmpfs). Type 3 = inline zlib, 4 = zlib in the resource fork (Apple resource-fork
    # layout: header -> data offset; data = u32 BE length, u32 LE block count, (u32 off, u32 len) LE per 64 KiB block).
    import zlib
    dk = next(n for n in xat if n.endswith(b'decmpfs')); dv = xat[dk]; hdr = dv[4:]
    magic, ctype, usize = struct.unpack_from('<4sIQ', hdr, 0)
    if ctype == 3: out = bytearray(zlib.decompress(hdr[16:]) if hdr[16] != 0xFF else hdr[17:])
    elif ctype == 4:
        rk = next(n for n in xat if n.endswith(b'ResourceFork')); rv = xat[rk]; flags, xlen = struct.unpack_from('<HH', rv)
        obj, rsize = struct.unpack_from('<QQ', rv, 4); rf = read_obj(obj, rsize)
        doff = struct.unpack_from('>I', rf, 0)[0]; base = doff + 4; nblk = struct.unpack_from('<I', rf, base)[0]; out = bytearray()
        for i in range(nblk):
            bo, bl = struct.unpack_from('<II', rf, base + 4 + 8 * i); blk = rf[base + bo: base + bo + bl]
            out += blk[1:] if blk[0] == 0xFF else zlib.decompress(blk)
    elif ctype in (7, 9):   # inline LZVN (7), 9: inline LZVN/raw (0x06 prefix = raw)
        pl = hdr[16:]
        if pl[:1] == b'\x06' or ctype == 9: out = bytearray(pl[1:])
        else:
            import lzfse; out = bytearray(lzfse.decompress(pl))
    else: sys.exit('decmpfs type %d not supported' % ctype)
    out = out[:usize]; print('decmpfs type', ctype, 'size', usize)
open(sys.argv[2], 'wb').write(out); print('wrote', len(out))
