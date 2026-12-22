// sks_test.cjs: the SEP model's keystore: secure keys (cmd 34) and class key wrap (cmds 8, 9, 69), checked against Node's own crypto.
const crypto = require('crypto'), { __sepOS: sepOS } = require('../build/devices.js'); let bad = 0; const ok = (c, t) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + t); };
const mem = new Uint8Array(0x40000), dv = new DataView(mem.buffer), rd = (a, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = v << 8n | BigInt(mem[Number(a) + i]); return v; };
const m = { icount: 0n, readPhys: rd, writePhys: (a, v, n) => { for (let i = 0; i < n; i++) mem[Number(a) + i] = Number(BigInt(v) >> BigInt(8 * i) & 0xFFn); }, dev: { 'dart-sep#0': { regs: new Map([[0x200, 0x80000010n]]) } } };
dv.setBigUint64(0x10000, 0x14001n, true); dv.setBigUint64(0x14000, 0x20001n, true); dv.setBigUint64(0x14008, 0x24001n, true);
const out = [], push = v => out.push(v), mk = () => sepOS({ endpoints: [{ name: 'sks', id: 8, ools: [1, 64, 1, 64] }] }, [], m, {}); let s = mk();
const ctl = (op, d) => s(BigInt(d) << 32n | 8n << 24n | BigInt(op) << 16n | 7n << 8n, 0n, push); ctl(2, 0); ctl(3, 4);
const le = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; }, item = b => Buffer.concat([le(b.length), b, Buffer.alloc(-b.length & 3)]);
const hdr = Buffer.alloc(80); hdr.writeUInt32LE(1, 16);
const call = (cmd, body) => { const b = Buffer.concat([le(0x50), hdr, body]); mem.set(b, 0x20000); out.length = 0; s(BigInt(b.length) << 48n | 1n << 16n | BigInt(cmd) << 8n | 8n, 0n, push); const r = out[out.length - 1], n = Number(r >> 48n & 0xFFFFn); return Buffer.from(mem.slice(0x24000 + 84, 0x24000 + n)); };
const tlv = (t, b) => Buffer.concat([Buffer.from(b.length < 128 ? [t, b.length] : b.length < 256 ? [t, 0x81, b.length] : [t, 0x82, b.length >> 8, b.length & 255]), b]);
const dict = o => tlv(0x31, Buffer.concat(Object.entries(o).map(([k, v]) => tlv(0x30, Buffer.concat([tlv(12, Buffer.from(k)), v]))).sort(Buffer.compare)));
const str = t => tlv(12, Buffer.from(t)), int = n => tlv(2, Buffer.from([n])), oct = b => tlv(4, b), T = tlv(1, Buffer.from([1])), cid = Buffer.alloc(16, 7);
const rk = o => { const r = call(34, Buffer.concat([le(0, 1, 2, 0, 1), item(dict(o))])), st = r.readUInt32LE(0); return { st, b: st ? null : r.subarray(8, 8 + r.readUInt32LE(4)) }; };
const acl = dict({ acl: dict({ ock: T, odel: T, osgn: T }) }), make = (ed, kt = 4) => rk({ acmh: oct(cid), bc: int(10), ...(ed ? { ed } : {}), kt: int(kt), o: str('oc') }).b;
const key = make(acl); ok(key.includes(acl), 'the caller\'s external data comes back as sent');
const pubOf = k => { const i = k.indexOf(Buffer.from('0c03707562', 'hex')); return k.subarray(i + 7, i + 39); };   // key "pub", then 04 20 and x
const p = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, bi = b => BigInt('0x' + b.toString('hex')), pow = (a, e) => { let r = 1n; for (; e; e >>= 1n) { if (e & 1n) r = r * a % p; a = a * a % p; } return r; };
const full = x => { const X = bi(x), y = pow(((X * X + p - 3n) % p * X + 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn) % p, (p + 1n) / 4n), Y = y > p - y ? p - y : y; return Buffer.concat([Buffer.from([4]), x, Buffer.from(Y.toString(16).padStart(64, '0'), 'hex')]); };
const Q = full(pubOf(key)), node = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), Q]), format: 'der', type: 'spki' });
let good = 0; for (let i = 0; i < 6; i++) { const msg = Buffer.from('message ' + i), r = rk({ d: oct(crypto.createHash('sha256').update(msg).digest()), o: str('osgn'), rk: key }); if (!r.st && crypto.verify('sha256', msg, node, r.b)) good++; }
ok(good === 6, 'signatures verify with OpenSSL (' + good + ' of 6)');
const e = crypto.createECDH('prime256v1'); e.generateKeys(); const sh = rk({ o: str('ock'), pub: oct(e.getPublicKey()), rk: key }); ok(!sh.st && sh.b.equals(e.computeSecret(Q)), 'key agreement gives the shared secret OpenSSL gets');
ok(rk({ o: str('oa'), rk: key }).st !== 0, 'attestation is refused'); const dg = { d: oct(Buffer.alloc(32, 1)), o: str('osgn') };
const forged = Buffer.from(key), at = forged.indexOf(Buffer.from('krnl')) + 10; forged[at] ^= 1; ok(rk({ ...dg, rk: forged }).st !== 0, 'a changed key is refused');
ok(rk({ ...dg, rk: make(dict({ acl: dict({ odel: T }) })) }).st !== 0, 'an operation the key\'s rules do not allow is refused'); ok(rk({ o: str('odel'), rk: key }).st === 0, 'delete');
const K = crypto.randomBytes(32), w = call(8, Buffer.concat([le(0, 1, 2, 0, 11), item(K), le(0)])), W = w.subarray(8, 48); ok(w.readUInt32LE(0) === 0 && w.readUInt32LE(4) === 40 && w.readUInt32LE(48) === 11 && !W.includes(K.subarray(0, 8)), 'wrap: 32 bytes in, 40 out');
let u = call(69, Buffer.concat([le(0, 1, 2, 0, 11), item(W), le(0)])); ok(u.subarray(8, 40).equals(K), 'unwrap (cmd 69)'); u = call(9, Buffer.concat([le(1, 1, 2, 0), item(W), le(11, 0, 0)])); ok(u.readUInt32LE(0) === 1 && u.subarray(8, 40).equals(K), 'unwrap (cmd 9, layout 1)');
ok(call(69, Buffer.concat([le(0, 1, 2, 0, 10), item(W), le(0)])).readUInt32LE(0) !== 0, 'the wrong class is refused'); const snap = s.snapshot(); s = mk(); s.restore(snap); ok(rk({ ...dg, rk: key }).st === 0, 'a key made before a snapshot works after it');
console.log(bad ? bad + ' FAILED' : 'all ok'); process.exit(bad ? 1 : 0);
