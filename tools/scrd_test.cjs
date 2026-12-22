// scrd_test.cjs: the SEP model's credential manager endpoint ("scrd"), driven with the messages and buffers iOS uses.
const { __sepOS: sepOS } = require('../build/devices.js');
const eps = require('../build/translator-pack-iphone11.json'), find = o => { for (const k in o) { const v = o[k]; if (Array.isArray(v) && v.some(e => e && e.name === 'scrd')) return v; if (v && typeof v === 'object') { const r = find(v); if (r) return r; } } };
let bad = 0; const ok = (c, t) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + t); };
const list = find(eps); ok(list && list.find(e => e.name === 'scrd').id === 10, 'the pack has scrd at id 10 (the kernel asserts it)');
ok(new Set(list.map(e => e.id)).size === list.length, 'endpoint ids are unique');
const mem = new Uint8Array(0x40000), dv = new DataView(mem.buffer), rd = (a, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = v << 8n | BigInt(mem[Number(a) + i]); return v; };
const m = { icount: 0n, readPhys: rd, writePhys: (a, v, n) => { for (let i = 0; i < n; i++) mem[Number(a) + i] = Number(BigInt(v) >> BigInt(8 * i) & 0xFFn); }, dev: { 'dart-sep#0': { regs: new Map([[0x200, 0x80000010n]]) } } };
dv.setBigUint64(0x10000, 0x14000n | 1n, true); dv.setBigUint64(0x14000, 0x20000n | 1n, true); dv.setBigUint64(0x14008, 0x24000n | 1n, true);   // iova 0 -> 0x20000, 0x4000 -> 0x24000
const mk = () => sepOS({ endpoints: list }, [], m, {}), out = []; let s = mk(); const push = v => out.push(v);
const ctl = (op, d) => s(BigInt(d) << 32n | 10n << 24n | BigInt(op) << 16n | 7n << 8n, 0n, push); ctl(2, 0); ctl(3, 4);
const cmd = (c, data = [], req = 4) => {
  const b = Buffer.concat([Buffer.from([0x44, 0x52, 0x43, 0x53, c, 0, 0, 0]), Buffer.from(data)]); mem.set(b, 0x20000); out.length = 0;
  s(BigInt(b.length) << 16n | BigInt(req) << 8n | 10n, 0n, push); const r = out[0], n = Number(r >> 16n & 0xFFFFn), body = Buffer.from(mem.slice(0x24000, 0x24000 + n));
  return { ep: Number(r & 0xFFn), req: Number(r >> 8n & 0xFFn), n, err: Number(BigInt.asIntN(32, r >> 32n)), head: body.subarray(0, 8).toString('hex'), body: body.subarray(8) }; };
let r = cmd(10, [], 1); ok(r.ep === 10 && r.req === 1 && r.n === 0 && r.err === 0, 'log level (request 1): answered, no data');
r = cmd(0x24, [255, 255, 255, 255]); ok(r.err === 0 && r.head === '0100080000000000' && r.body.length === 21, 'create: 8-byte header and 21 bytes'); const h = r.body.subarray(0, 16);
const h2 = cmd(0x24, [255, 255, 255, 255]).body.subarray(0, 16); ok(!h.equals(h2), 'two contexts have different handles');
ok(cmd(0x13, h).err === 0, 'export'); r = cmd(0x25, h); ok(r.body.length === 9 && r.body.readUInt32LE(0) === 1, 'the exported handle is valid');
const rule = v => Buffer.concat([h, Buffer.from([3, 0, 0, 0, 1, 1, v, 3, 0, 0, 0, 0x6f, 0x63, 0x6b, 1, 0, 0, 0, 0, 0, 0, 0, 0])]);
ok(cmd(0x20, rule(1)).body.readUInt32LE(0) === 1, 'rule TRUE allows'); ok(cmd(0x20, rule(0)).body.readUInt32LE(0) === 0, 'rule FALSE refuses');
const other = Buffer.from(rule(1)); other[20] = 0x31; ok(cmd(0x20, other).err === -3, 'any other rule is an error, never allowed');
cmd(0x28, Buffer.concat([h, Buffer.from([5, 0, 0, 0, 3, 0, 0, 0, 7, 8, 9])])); r = cmd(0x29, Buffer.concat([h, Buffer.from([5, 0, 0, 0, 0])])); ok(r.body.equals(Buffer.from([7, 8, 9])), 'data set is data got');
const snap = s.snapshot(); s = mk(); s.restore(snap); ok(cmd(0x25, h).body.readUInt32LE(0) === 1, 'contexts survive a snapshot');
ok(cmd(2, h).err === 0 && cmd(0x25, h).body.readUInt32LE(0) === 0 && cmd(2, h).err === -3, 'a deleted handle is no longer valid'); ok(cmd(0x7F).err === -3, 'an unknown command is refused');
console.log(bad ? bad + ' FAILED' : 'all ok'); process.exit(bad ? 1 : 0);
