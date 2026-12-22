// touch_test.cjs: the touch screen controller behind the SPI controller (build/devices.js), driven as AppleGenericMultitouchHIDSPI does.
const { __touch: { makeTouch, makeSpi } } = require('../build/devices.js'), assert = require('assert');
const mem = new Uint8Array(0x10000), m = { icount: 0, idleSkip: 0, ticksPerInsn: 1, tickDiv: 64, readPhys: (a, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = v << 8n | BigInt(mem[Number(a) + i]); return v; },
  writePhys: (a, v, n) => { for (let i = 0; i < n; i++) mem[Number(a) + i] = Number(BigInt(v) >> BigInt(8 * i) & 255n); } };
let irq = false; const t = makeTouch(m, v => { irq = v; }, () => {}), done = [], spi = makeSpi(m, { raise() {} }, 0n, 0x4000n, 445);
spi.peer = t; spi.link = { pa: a => a, done: (q, n) => done.push([q.rx, n]) };
const crc = b => { let c = 0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xA001 : c >>> 1; } return c; }, put = (b, o, v) => { b[o] = v & 255; b[o + 1] = v >> 8; };
const packet = (type, body = []) => { const p = new Uint8Array(524); p.set([0xef, 0xbe, 0xad, 0xde, type]); put(p, 10, body.length); p.set(body, 12); put(p, 514, crc(p.subarray(4, 514))); p.set([0xef, 0xbe, 0xad, 0xde, 0xac, 0x27, 0x68, 0xd5], 516); return p; };
const W = (o, v) => spi.write(BigInt(o), BigInt(v), 4);
function xfer(p) {                                                    // one DMA transfer with the chip selected
  mem.set(p, 0x1000); t.select(true); done.length = 0; W(0, 1); W(0x4c, p.length); W(0x34, p.length); W(4, 2 << 5 | 3 << 17);
  spi.dma({ rx: true, iova: 0x3000n, size: p.length }); assert.equal(done.length, 0, 'waits for both directions'); spi.dma({ rx: false, iova: 0x1000n, size: p.length });
  assert.deepEqual(done, [[false, p.length], [true, p.length]]); W(0, 0); W(4, 0); t.select(false); return mem.slice(0x3000, 0x3000 + p.length);
}
const body = r => { assert.deepEqual([...r.subarray(0, 4)], [0xef, 0xbe, 0xad, 0xde]); assert.equal(crc(r.subarray(4, 514)), r[514] | r[515] << 8, 'packet checksum'); const b = r.slice(12, 12 + (r[10] | r[11] << 8)); assert.equal(crc(b.subarray(0, -2)), b.at(-2) | b.at(-1) << 8, 'message checksum'); return b; };
assert.equal(t.down(0, .5, .5), false, 'no touch before the controller is started');
t.reset();
const ask = [0x32, 0xda, 0, 1, 5, 0, 0, 0], req = packet(0x40, [...ask, crc(ask) & 255, crc(ask) >> 8]);
assert.deepEqual([...xfer(req).subarray(516)], [0xef, 0xbe, 0xad, 0xde, 0xac, 0x27, 0x68, 0xd5], 'a request is acknowledged'); assert.ok(irq);
assert.deepEqual([...body(xfer(packet(0x80))).subarray(8, -2)], [0xda, 0x1a, 0x80, 0x2f, 1], 'and answered on the next read'); assert.ok(!irq);
const bad = req.slice(); bad[20] ^= 1; xfer(bad); assert.ok(!irq, 'a damaged request is not answered');
const frame = () => { m.icount += 64 * 24e6 / 50; assert.ok(t.pending()); t.tick(); assert.ok(irq && !t.pending()); const b = body(xfer(packet(0x80))); assert.equal(b[0], 0x10); assert.equal(b[1], 0x75); const d = b.slice(8, -2), v = new DataView(d.buffer); assert.equal(d.length, 32 + 30 * d[22]);
  return { ms: v.getUint32(4, true), f: Array.from({ length: d[22] }, (_, i) => [d[32 + 30 * i], d[33 + 30 * i], v.getInt16(36 + 30 * i, true), v.getInt16(38 + 30 * i, true)]) }; };
assert.ok(t.down('a', 0, 0)); const f0 = frame(); assert.deepEqual(f0.f, [[1, 3, -224, 13613]]);
t.move('a', 1, 1); t.down('b', .5, .5); const f1 = frame(); assert.equal(f1.ms - f0.ms, 20); assert.deepEqual(f1.f, [[1, 4, 6225, -354], [2, 3, 3001, 6630]], 'two fingers');
const snap = structuredClone(spi.snapshot()), t2 = makeTouch(m, () => {}, () => {}); t2.restore(snap.peer); assert.deepEqual(t2.snapshot(), t.snapshot());
t.up('a'); assert.deepEqual(frame().f.map(x => x[1]), [4, 4]); t.up('b'); assert.deepEqual(frame().f.map(x => x[1]), [5, 4]); assert.deepEqual(frame().f.map(x => x[1]), [7, 5]);
assert.deepEqual(frame().f.map(x => x[1]), [7]); assert.deepEqual(frame().f, [], 'one empty report at the end'); m.icount += 64 * 24e6; assert.ok(!t.pending());
t.down('a', .5, .5); t.up('a'); assert.deepEqual([frame(), frame(), frame()].map(x => x.f[0][1]), [3, 5, 7], 'a quick tap is not lost');
frame();
t.down('s', .5, .9, 1000); for (let i = 1; i <= 10; i++) t.move('s', .5, .9 - .05 * i, 1000 + 10 * i); t.up('s', 1100);   // a swipe that the host made in 0.1 s before the guest ran at all
const ys = []; for (let i = 0; i < 8; i++) ys.push(frame().f[0]); assert.deepEqual(ys.map(f => f && f[1]), [3, 4, 4, 4, 4, 5, 7, undefined]); assert.ok(ys.slice(0, 5).every((f, i) => !i || f[3] - ys[i - 1][3] > 1300), 'plays at the guest\'s pace');
console.log('touch_test: all ok');
