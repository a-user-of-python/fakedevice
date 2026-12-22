// spmi_test.cjs: the SPMI bus and the power chip's clock (makeSpmi in build/devices.js), driven as the kernel's AppleT8015SPMIController does.
const { __makeSpmi: make } = require('../build/devices.js'), assert = require('assert');
const irq = []; const m = { icount: 0, idleSkip: 0, ticksPerInsn: 1, tickDiv: 64 }, sm = { irq: 239, rspInt: 192, slave: 15, rtc: '0x1102' }, T0 = 1631556000;
const d = make(m, { raise: (n, v) => irq.push([n, v]) }, 0n, 0x100n, sm, T0);
const R = o => Number(d.read(BigInt(o), 4)), W = (o, v) => d.write(BigInt(o), BigInt(v >>> 0), 4);
const EMPTY = 1 << 24, cmd = (op, addr, sl = 15) => (op | sl << 8 | 1 << 15 | addr << 16) >>> 0;
const drain = () => { const a = []; while (!(R(0) & EMPTY)) a.push(R(8)); return a; };
assert.equal(R(0), EMPTY | 1 << 8, 'both queues empty at reset');
W(0x38, 1);                                                                     // unmask the response event (bank 6 bit 0 = 192)
W(4, cmd(0x30, 0x9f01)); assert.ok(R(0) & EMPTY, 'a write waits for its data'); W(4, 0x5a);
assert.deepEqual(irq.at(-1), [239, 1]); assert.equal(R(0x78), 1); W(0x78, 1); assert.deepEqual(irq.at(-1), [239, 0], 'acknowledged with the answer still queued');
assert.deepEqual(drain(), [(cmd(0x30, 0x9f01) & 0xffff | 0x10000) >>> 0]);
W(4, cmd(0x38, 0x9f01)); assert.deepEqual(drain(), [(cmd(0x38, 0) & 0xffff | 0x10000) >>> 0, 0x5a], 'reads back what was written');
const clock = () => { W(4, cmd(0x3d, 0x1102)); const [, lo, hi] = drain(); return (lo + hi * 2 ** 32) / 32768; };
assert.equal(clock(), T0); m.icount = 64 * 24e6 * 10; assert.equal(clock(), T0 + 10, 'runs with the generic timer');
m.idleSkip = 64 * 24e6 * 5; assert.equal(clock(), T0 + 15, 'and through idle time');
W(4, cmd(0x38, 0x9f01, 3)); assert.equal(drain()[0] >>> 16, 0, 'an absent slave acknowledges nothing');
const s = structuredClone(d.snapshot()), e = make(m, { raise() {} }, 0n, 0x100n, sm, 0); e.restore(s); assert.equal(e.chip.get(0x9f01), 0x5a);
console.log('spmi_test: all ok');
