// A machine snapshot must carry the disk writes: a guest resumed over the original image remembers blocks that no longer hold
// what it wrote, and APFS reports checksum failures (r146). Drives the NVMe model through its queues, on made-up media.
//   node tools/disk_snapshot_test.cjs
const assert = require('assert'), v8 = require('v8');
const { makeNvme, makeCowDisk, makeGptDisk } = require('../build/devices.js'), { makeUdifDisk } = require('../build/udif_disk.js');
const BS = 4096, GPT = { firstLba: 6, name: 'C', typeGuid: '00000000-0000-0000-0000-000000000001', partGuid: '00000000-0000-0000-0000-000000000002', diskGuid: '00000000-0000-0000-0000-000000000003' };
function rig() {
  const mem = new Uint8Array(1 << 20);
  const m = { readPhys: (a, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(mem[Number(a) + i]); return v; }, writePhys: (a, v, n) => { for (let i = 0; i < n; i++) mem[Number(a) + i] = Number((BigInt(v) >> BigInt(8 * i)) & 0xFFn); } };
  const disk = makeCowDisk(null); disk.blocks = 100;
  const media = makeGptDisk(disk, GPT);
  const dev = makeNvme(m, { raise() {} }, 0n, 0x40000n, 1, { blocks: media.blocks, media, read: media.read.bind(media), write: media.write.bind(media), nsStore: disk.ov });
  const io = (opc, nsid, lba, byte) => {
    const e = 0x1000, buf = 0x4000; mem.fill(0, e, e + 64); mem.fill(byte || 0, buf, buf + BS);
    m.writePhys(e, opc, 1); m.writePhys(e + 4, nsid, 4); m.writePhys(e + 24, buf, 8); m.writePhys(e + 40, lba, 8);
    dev.st.ioSq[1] = { base: 0x1000n, size: 4, cq: 1, tail: 0, head: 0 }; dev.st.cq[1] = { base: 0x2000n, size: 16, tail: 0, phase: 1 };
    dev.write(0x24910, 0n, 4); return mem[buf];
  };
  return { dev, media, write: (n, l, b) => io(1, n, l, b), read: (n, l) => io(2, n, l) };
}
const a = rig(), spots = [[1, 6 + 10, 0x11], [1, 6 + 99, 0x22], [2, 3, 0x33], [1, a.media.blocks - 1, 0x44]];   // container, its last block, another namespace, the GPT's own block
for (const [n, l, b] of spots) a.write(n, l, b);
const snap = v8.deserialize(v8.serialize(a.dev.snapshot()));
a.write(1, 16, 0x99); a.write(1, 17, 0x99);                                                // later writes must not reach the snapshot
const b = rig(); b.write(1, 18, 0x77); b.dev.restore(snap);
for (const [n, l, v] of spots) assert.strictEqual(b.read(n, l), v, `ns ${n} block ${l} lost its write`);
assert.strictEqual(b.read(1, 17), 0, 'a write made after the snapshot is present');
assert.strictEqual(b.read(1, 18), 0, "the target's own earlier write survived the restore");
b.write(1, 16, 0x55); const c = rig(); c.dev.restore(snap); assert.strictEqual(c.read(1, 16), 0x11, 'restoring shares blocks with the snapshot');
const old = { ...snap }; delete old.disk; assert.throws(() => rig().dev.restore(old), /disk/, 'a snapshot without disk writes must be refused');
assert(typeof makeUdifDisk === 'function');
console.log('disk snapshot: all ok');
