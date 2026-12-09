#!/usr/bin/env python3
"""Author /private/var/keybags/systembag.kb, the file MobileKeyBag's KBLoadSystemKeyBag reads at MKB_INIT.

Usage: author_keybag.py <bag1.key> (<keybagkeys.bin> | --model) <out systembag.kb>

Format (MobileKeyBag 14.8 strings + validateSecureFile / KBSecureLoadObjectWithCrypto, STAGE5-LOG r48):
  plist { _MKBWIPEID: int  = effaceable locker id holding the wipe key ('BAG1'),
          _MKBIV:     data = the IV stored in that locker (must match: "fileIV to wipeIV mismatch"),
          _MKBPAYLOAD: data = AES-256-CBC(locker key, IV, PKCS7) of a serialized plist
                              { KeyBagKeys: data (the bag the SEP owns), KeyBagVersion: int } }
--model writes the bag in the SEP model's own format (MACed under its device key), so the model accepts
it on load, every boot; any other blob is refused.
"""
import plistlib, sys, hashlib
DEVKEY = hashlib.sha256(b'krnl11 sepOS model device key v1').digest()   # the SEP model's own key (build/devices.js)
def kdf(*parts): return hashlib.sha256(DEVKEY + b''.join(parts)).digest()
def tlv(t, body):
    n = len(body); L = bytes([n]) if n < 0x80 else bytes([0x81, n]) if n < 0x100 else bytes([0x82, n >> 8, n & 255])
    return bytes([t]) + L + body
def der_set(pairs):
    els = sorted(tlv(0x30, tlv(0x0C, k.encode()) + v) for k, v in pairs); return tlv(0x31, b''.join(els))
def model_bag():   # the system bag in the SEP model's format: DER {v 1, uuid, mac = kdf('bag', uuid)[0:16]}
    uuid = kdf(b'system-bag-uuid')[:16]
    return der_set([('v', tlv(0x02, b'\x01')), ('uuid', tlv(0x04, uuid)), ('mac', tlv(0x04, kdf(b'bag', uuid)[:16]))])
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives import padding
kv = dict(l.split() for l in open(sys.argv[1]) if l.strip())
iv, key = bytes.fromhex(kv['iv']), bytes.fromhex(kv['key'])
inner = plistlib.dumps({'KeyBagKeys': (model_bag() if sys.argv[2] == '--model' else open(sys.argv[2], 'rb').read()), 'KeyBagVersion': 1}, fmt=plistlib.FMT_BINARY)
p = padding.PKCS7(128).padder(); pt = p.update(inner) + p.finalize()
e = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor(); ct = e.update(pt) + e.finalize()
out = {'_MKBWIPEID': int.from_bytes(b'BAG1', 'big'), '_MKBIV': iv, '_MKBPAYLOAD': ct}
open(sys.argv[3], 'wb').write(plistlib.dumps(out, fmt=plistlib.FMT_BINARY))
print('systembag.kb', len(ct), 'byte payload ->', sys.argv[3])
