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
    kv = {}; iv, key = os.urandom(16), os.urandom(32)
# Dkey: class-D (NSFileProtectionNone) key, RFC 3394-wrapped under the SEP model's device-bound key-835
# equivalent; EMF!: the Data-volume media key, u32 length + key. Both persist with BAG1 in the key file.
dkey = bytes.fromhex(kv['dkey']) if 'dkey' in kv else os.urandom(32)
emf = bytes.fromhex(kv['emf']) if 'emf' in kv else os.urandom(32)
from hashlib import sha256
from cryptography.hazmat.primitives.keywrap import aes_key_wrap
DEVKEY = sha256(b'krnl11 sepOS model device key v1').digest()
k835 = sha256(DEVKEY + b'key835').digest()
area = (locker(fourcc('BAG1'), struct.pack('<I', fourcc('BAG1')) + iv + key)
        + locker(fourcc('Dkey'), aes_key_wrap(k835, dkey))
        + locker(fourcc('EMF!'), struct.pack('<I', len(emf)) + emf)
        + locker(fourcc('DONE'), b''))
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
if keyout:
    open(keyout, 'w').write(f'iv {iv.hex()}\nkey {key.hex()}\ndkey {dkey.hex()}\nemf {emf.hex()}\n')
print('effaceable ns6 written to', out, '(gen 1, lockers: BAG1, Dkey, EMF!, DONE)')
