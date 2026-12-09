#!/usr/bin/env python3
"""Author a formatted AppleEffaceableStorage area (NVMe ns6, one 4 KiB unit) into an overlay.

Usage: author_effaceable.py <overlay> [--bag1-key-out FILE]

Layout decoded from the 14.8 kext (STAGE5-LOG r47):
  unit = 4 copies x 1024 bytes; copy = 64-byte header + 960-byte locker area.
  header: +0 'ecaF' magic 0x46616365, +4 major 1, +8 minor 1, +56 generation, +60 crc32.
  crc32 = chained over hdr[0:16], hdr[32:60], copy[64:1024] (seed 0).
  whitening: stored[0:16] = real[0:16] XOR stored[16:32] (salt).
  locker: u16 magic 0x4c6b, u16 len, u32 type_id, data; list ends with type 'DONE'.
The BAG1 locker holds the system-keybag wipe key: u32 LE 0x42414731 ('BAG1') + iv(16) + key(32).
Keys are random per authoring and written to --bag1-key-out (git-ignored) so the keybag
authored from them stays consistent across boots.
"""
import os, struct, sys, zlib
BS, NSK = 4096, 2**44
out = sys.argv[1]
keyout = sys.argv[sys.argv.index('--bag1-key-out') + 1] if '--bag1-key-out' in sys.argv else None

def fourcc(s): return int.from_bytes(s.encode(), 'big')
def locker(tid, data): return struct.pack('<HHI', 0x4c6b, len(data), tid) + data

if keyout and os.path.exists(keyout):   # reuse: the keybag authored from this key must keep opening
    kv = dict(l.split() for l in open(keyout) if l.strip()); iv, key = bytes.fromhex(kv['iv']), bytes.fromhex(kv['key'])
else:
    iv, key = os.urandom(16), os.urandom(32)
area = locker(fourcc('BAG1'), struct.pack('<I', fourcc('BAG1')) + iv + key) + locker(fourcc('DONE'), b'')
area = area.ljust(960, b'\0')

def copy(gen):
    h = bytearray(64)
    struct.pack_into('<III', h, 0, 0x46616365, 1, 1)
    struct.pack_into('<I', h, 56, gen)
    crc = zlib.crc32(bytes(h[0:16]))
    crc = zlib.crc32(bytes(h[32:60]), crc)
    crc = zlib.crc32(area, crc)
    struct.pack_into('<I', h, 60, crc)
    salt = os.urandom(16)
    h[0:16] = bytes(a ^ b for a, b in zip(h[0:16], salt)); h[16:32] = salt
    return bytes(h) + area

unit = b''.join(copy(1) for _ in range(4))
assert len(unit) == BS
recs = {}
if os.path.exists(out):
    b = open(out, 'rb').read()
    for o in range(0, len(b) - 8 - BS + 1, 8 + BS):
        recs[struct.unpack_from('<Q', b, o)[0]] = b[o + 8:o + 8 + BS]
recs[6 * NSK + 0] = unit
with open(out, 'wb') as f:
    for k in sorted(recs): f.write(struct.pack('<Q', k) + recs[k])
if keyout and not os.path.exists(keyout):
    open(keyout, 'w').write(f'iv {iv.hex()}\nkey {key.hex()}\n')
print('effaceable ns6 written to', out, '(gen 1, lockers: BAG1, DONE)')
