#!/usr/bin/env python3
"""author_sepimg4.py <sep-firmware.im4p> <out.img4>: the personalized SEP image restore writes to
<Preboot>/<boot-manifest-hash>/usr/standalone/firmware/sep-firmware.img4 = IMG4 { IM4P (Apple's payload, unchanged),
[0] IM4M }. The IM4M is issued by this machine's model of the signing service (the model's own root key — the
behavioural SEPROM verifies against the same model key; nothing here is Apple's signature): MANB { MANP { BNCH, CHIP,
ECID, BORD, CPRO, CSEC, SDOM }, sepi { DGST = SHA-384 of the IM4P } }. Values come from the pack (ECID = /chosen
unique-chip-id, chip-id, boot-manifest-hash as BNCH). Output contains Apple's payload: local only, never commit."""
import sys, json, os, hashlib, hmac, struct
src, out = sys.argv[1], sys.argv[2]
pack = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'translator-pack-iphone11.json')))
env = {e['name']: e for e in pack['chosenEnv']}
ECID = int.from_bytes(bytes.fromhex(env['unique-chip-id']['hex']), 'little')
CHIP = env['chip-id']['value']
BNCH = bytes.fromhex(pack['deviceTree']['bootManifestHashHex'])
def L(n): return bytes([n]) if n < 128 else (lambda b: bytes([0x80 | len(b)]) + b)(n.to_bytes((n.bit_length() + 7) // 8, 'big'))
def tlv(tag, body): return tag + L(len(body)) + body
SEQ = lambda *x: tlv(b'\x30', b''.join(x)); SET = lambda *x: tlv(b'\x31', b''.join(x))
IA5 = lambda s: tlv(b'\x16', s.encode()); OCT = lambda b: tlv(b'\x04', b); BOOL = lambda v: tlv(b'\x01', b'\xff' if v else b'\x00')
def INT(v): b = v.to_bytes(max(1, (v.bit_length() + 8) // 8), 'big'); return tlv(b'\x02', b)
def priv(fourcc, body):   # [PRIVATE n] constructed, n = fourcc as a high-tag number
    n = int.from_bytes(fourcc.encode(), 'big'); t = []
    while True:
        t.insert(0, n & 0x7f); n >>= 7
        if n == 0: break
    t = [x | 0x80 for x in t[:-1]] + [t[-1]]
    return tlv(bytes([0xff]) + bytes(t), body)
def prop(name, val): return priv(name, SEQ(IA5(name), val))
im4p = open(src, 'rb').read()
assert im4p[:2] == b'\x30\x83' or im4p[0] == 0x30
manp = prop('MANP', SET(prop('BNCH', OCT(BNCH)), prop('BORD', INT(4)), prop('CHIP', INT(CHIP)), prop('CPRO', BOOL(True)),
                        prop('CSEC', BOOL(True)), prop('ECID', INT(ECID)), prop('SDOM', INT(1))))
sepi = prop('sepi', SET(prop('DGST', OCT(hashlib.sha384(im4p).digest())), prop('EKEY', BOOL(True)), prop('EPRO', BOOL(True)), prop('ESEC', BOOL(True))))
manb_body = SET(prop('MANB', SET(manp, sepi)))
MODEL_ROOT = hashlib.sha384(b'krnl11 model signing root: ' + ECID.to_bytes(8, 'big')).digest()   # the model's own key, consistent per device
sig = hmac.new(MODEL_ROOT, manb_body, hashlib.sha384).digest()
im4m = SEQ(IA5('IM4M'), INT(0), manb_body, OCT(sig), SEQ())
img4 = SEQ(IA5('IMG4'), im4p, tlv(b'\xa0', im4m))
open(out, 'wb').write(img4)
print('img4', len(img4), 'bytes; ECID %#x CHIP %#x; sepi DGST %s' % (ECID, CHIP, hashlib.sha384(im4p).hexdigest()[:16]))
