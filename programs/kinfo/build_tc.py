#!/usr/bin/env python3
"""CDHash + trust-cache module for our own (non-Apple) binaries.

Usage: build_tc.py OUT.tc BINARY|--cdhash=FILE [...]
Prints each binary's CDHash and writes a v1 trust-cache module:
  [u32 version=1][16-byte uuid][u32 count] then count x [20-byte cdhash][u8 hash_type=2][u8 flags=0],
entries sorted by cdhash (the kernel binary-searches each module).
The CDHash is SHA-256 over the CodeDirectory blob, truncated to 20 bytes."""
import hashlib, struct, sys, uuid

LC_CODE_SIGNATURE = 0x1d
CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0
CSMAGIC_CODEDIRECTORY = 0xfade0c02
CS_HASHTYPE_SHA256 = 2

def cdhash(path):
    d = open(path, 'rb').read()
    magic, _cpu, _sub, _ft, ncmds, _sz, _fl, _res = struct.unpack_from('<8I', d, 0)
    if magic != 0xfeedfacf:
        raise SystemExit(f'{path}: not a thin 64-bit Mach-O')
    off = 32
    for _ in range(ncmds):
        cmd, size = struct.unpack_from('<2I', d, off)
        if cmd == LC_CODE_SIGNATURE:
            dataoff, datasize = struct.unpack_from('<2I', d, off + 8)
            sig = d[dataoff:dataoff + datasize]
            m, _len, count = struct.unpack_from('>3I', sig, 0)
            if m != CSMAGIC_EMBEDDED_SIGNATURE:
                raise SystemExit(f'{path}: bad superblob magic {m:#x}')
            for i in range(count):
                typ, boff = struct.unpack_from('>2I', sig, 12 + 8 * i)
                bm, blen = struct.unpack_from('>2I', sig, boff)
                if typ == 0 and bm == CSMAGIC_CODEDIRECTORY:
                    cd = sig[boff:boff + blen]
                    hash_type = cd[37]
                    if hash_type != CS_HASHTYPE_SHA256:
                        raise SystemExit(f'{path}: CodeDirectory hash type {hash_type}, want SHA-256')
                    return hashlib.sha256(cd).digest()[:20]
            raise SystemExit(f'{path}: no CodeDirectory')
        off += size
    raise SystemExit(f'{path}: unsigned (no LC_CODE_SIGNATURE)')

def module(hashes):
    hashes = sorted(set(hashes))
    u = uuid.uuid5(uuid.NAMESPACE_URL, 'krnl11-tc:' + ''.join(h.hex() for h in hashes)).bytes  # deterministic
    out = struct.pack('<I', 1) + u + struct.pack('<I', len(hashes))
    for h in hashes:
        out += h + bytes([CS_HASHTYPE_SHA256, 0])
    return out

if __name__ == '__main__':
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    hs = []
    for b in sys.argv[2:]:
        # '--cdhash=FILE': a cdhash computed elsewhere (tools/author_launchd_cache.cjs writes the job cache's)
        h = bytes.fromhex(open(b[9:]).read().strip()) if b.startswith('--cdhash=') else cdhash(b); hs.append(h); print(f'{h.hex()}  {b}')
    open(sys.argv[1], 'wb').write(module(hs))
    print(f'wrote {sys.argv[1]}: {len(set(hs))} entr{"y" if len(set(hs)) == 1 else "ies"}')
