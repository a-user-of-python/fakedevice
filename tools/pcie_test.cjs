// pcie_test.cjs: the PCI Express host with nothing plugged in (makeApcie, makePcieConfig in build/devices.js), driven as Apple's AppleT8030PCIe and AppleT8020DART do,
// and the device tree entries that go with it.
const D = require('../build/devices.js'), assert = require('assert');
const { makeApcie, makePcieConfig } = D.__pcie;
const a = makeApcie(0x610000000n, 0x10000000n), R = o => Number(a.read(BigInt(o), 4)), W = (o, v) => a.write(BigInt(o), BigInt(v >>> 0), 4);
assert.equal(R(0x28) & 16, 0, 'no reference clock before it is asked for'); W(0x24, 1); assert.equal(R(0x28) & 16, 16);
W(0x50, 1); assert.equal(R(0x58) & 1, 1, 'root complex ready');
W(0x8C000, 3); assert.equal(R(0x8C000), 15, 'lane clock requests are acknowledged'); W(0x8C000, 0); assert.equal(R(0x8C000), 0);
const P = 0x4000000;                                                            // port 3
assert.equal(R(P + 0x804) & 1, 0); W(P + 0x800, 1); assert.equal(R(P + 0x804) & 1, 1, 'port ready');
assert.equal(R(P + 0x8000), 0x8C000000, 'DART: 4 KB pages and access region protection, as in dart-options'); assert.equal(R(P + 0x8080), 0x03020100);
W(P + 0x8020, 0x100004); assert.equal(R(P + 0x8020) & 4, 0, 'a TLB flush is over at once');
const s = structuredClone(a.snapshot()), b = makeApcie(0x610000000n, 0x10000000n); b.restore(s); assert.equal(Number(b.read(BigInt(P + 0x800), 4)), 1);
const c = makePcieConfig(0x600000000n, 0x10000000n, [3]), C = (o, n = 4) => Number(c.read(BigInt(o), n)) >>> 0, B = 3 << 15;
assert.equal(C(B) & 0xFFFF, 0x106B, 'the bridge is there'); assert.equal(C(B + 0xA, 2), 0x0604, 'a PCI bridge');
const caps = []; for (let p = C(B + 0x34, 1); p; p = C(B + p + 1, 1)) { caps.push(C(B + p, 1)); assert.ok(caps.length < 9); } assert.deepEqual(caps, [1, 5, 16], 'power management, MSI, PCI Express');
assert.equal(C(0), 0xFFFFFFFF, 'no other bridge'); assert.equal(C(1 << 20), 0xFFFFFFFF, 'nothing behind it');
const K = require('../build/boot.js').BUILTIN_PACK, has = (l, n) => l.some(x => x.name === n);
for (const n of ['spmi1', 'apcie', 'dart-apcie3']) assert.ok(has(K.armIoMirror, n), n); for (const n of ['baseband', 'sacm']) assert.ok(has(K.rootMirror, n), n);
console.log('pcie_test: all ok');
