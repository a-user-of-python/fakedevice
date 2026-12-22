// agx_cs_test.cjs: compute jobs (build/agx_cs.js) and what they use, without any Apple bytes: control stream parsing, the surface formats from the
// descriptors iOS wrote (r157), wrap modes, scratch memory, and the start and done registers in the GPU hardware model.
const assert = require('assert'), { parseCdm } = require('../build/agx_cs.js'), { G12Surface } = require('../build/agx_tex.js'), { SimdGroup, fToHalf } = require('../build/agx_usc.js');
const ram = new Uint8Array(1 << 20), mem = { bytes: (va, n) => ram.slice(Number(va), Number(va) + n), write: (va, d) => ram.set(d, Number(va)) };
const w32 = (o, ...v) => v.forEach((x, i) => new DataView(ram.buffer).setUint32(o + 4 * i, x >>> 0, true)), w64 = (o, ...v) => v.forEach((x, i) => new DataView(ram.buffer).setBigUint64(o + 8 * i, x, true));
let n = 0; const ok = (name, f) => { f(); n++; console.log('PASS ' + name); };
ok('stream: launch, barrier, link, end', () => {
  w32(0x100, 0x212, 0x4000c, 128, 256, 1, 16, 16, 1, 0x60000160, 0x20000000, 0x200); w32(0x200, 0x212, 0x80000, 1, 2, 3, 4, 5, 6, 0x40000000);
  const c = parseCdm(mem, 0x100n); assert.deepEqual(c.launches, [{ pipeline: 0x40000, global: [128, 256, 1], local: [16, 16, 1] }, { pipeline: 0x80000, global: [1, 2, 3], local: [4, 5, 6] }]); assert.equal(c.barriers, 1);
  w32(0x300, 1 << 27); assert.throws(() => parseCdm(mem, 0x300n), /indirect/);
});
const at = (d0, d1, d2, kind) => { w64(0x40, d0, d1, d2); return new G12Surface(mem, 0x40n, kind); };
ok('two-plane 4:2:0 descriptor: sizes, planes, swizzle', () => {
  const S = at(0x3fe0ffc210842n, 0x8007c00540022000n, 0x20001f15000c800n, 'tex');
  assert.deepEqual([S.w, S.h, S.stride, S.addr, S.chroma.addr, S.chroma.w, S.chroma.stride], [512, 512, 512, 0x1500088000n, 0x15000c8000n, 256, 512]);
  S.luma.addr = 0x10000n; S.chroma.addr = 0x60000n; ram.fill(100, 0x10000, 0x50000); for (let i = 0; i < 0x20000; i += 2) { ram[0x60000 + i] = 50; ram[0x60001 + i] = 200; }
  const out = [0, 0, 0, 0]; S.sampler(0x00c00780028e0000n)(0.5, 0.5, out); assert.deepEqual(out.map(v => Math.round(v * 255)), [200, 100, 50, 255], 'Cr, Y, Cb, 1');
});
ok('integer images and the flag next to the tiled bit', () => {
  const A = at(0xffe0fff22702n, 0x1ff0015000f000n, 0n, 'pbe'); assert.deepEqual([A.key, A.w, A.h, A.stride], ['1c:2', 512, 2048, 8192]);
  A.addr = 0x80000n; A.writeUint(1, 0, [1, 2, 3, 0xffffffff]); assert.deepEqual([...new Uint32Array(ram.slice(0x80010, 0x80020).buffer)], [1, 2, 3, 0xffffffff]);
  const B = at(0x37a066802422n, 0x3300150109000n, 0n, 'pbe'); assert.deepEqual([B.key, B.w, B.h, B.layout, B.stride], ['10:2', 206, 446, 0, 832]);
  const C = at(0x4132n, 0x150007000n, 0n, 'pbe'); assert.deepEqual([C.key, C.w, C.h, C.layout], ['4:4', 1, 1, 1]);
});
ok('wrap modes: 0 clamp, 1 repeat, 2 mirrored', () => {
  const S = at(0x2702n | 0xe4n << 15n, 0n, 0n, 'pbe'); Object.assign(S, { w: 4, h: 1, key: '0:0', fmt: { bpp: 1, order: [0], dec: v => v, enc: v => v, bits: 8 }, swz: [0, 0, 0, 0], stride: 16, layout: 0, addr: 0x90000n }); ram.set([10, 20, 30, 40], 0x90000);
  const s = (mode, x) => S.sample(1n << 38n | BigInt(mode) << 29n, x, 0)[0]; assert.deepEqual([s(0, -1), s(0, 5), s(1, -1), s(1, 5), s(2, -1), s(2, 5)], [10, 40, 40, 20, 10, 30]); assert.throws(() => s(3, 0), /wrap mode/);
});
ok('scratch: u8norm x4 stored, read back as one i32, separate per lane', () => {   // two instructions of the kind the kernel uses, then the G12 stop word
  const code = Uint8Array.from('4512001500c0f000' .match(/../g).concat('0549001500c01200'.match(/../g), ['08', '01']), h => parseInt(h, 16)), g = new SimdGroup({ code, mem, lanesActive: 3 });
  for (let l = 0; l < 2; l++) for (let k = 0; k < 4; k++) g.regs[l][4 + k] = fToHalf(l ? 1 : k / 3); g.run(10);
  assert.deepEqual([0, 1].map(l => (g.regs[l][18] | g.regs[l][19] << 16) >>> 0), [0xffaa5500, 0xffffffff]);
});
ok('start register +0x10180 and done bit 17', () => {
  const { Sgx } = require('../build/agx_hw.js'), kicks = [], s = new Sgx(0x204000000n); s.hw = { onKick: (k, slot) => kicks.push([k, slot]), irqModel: true, refresh() {} };
  s.wr(0x100f0, 2n); s.wr(0x10180, 1n); assert.deepEqual(kicks, [['cp', 2]]); s.post(17, 4n); assert.equal(s.get(0x10ac8), 4n);
});
console.log(`agx_cs_test: ${n} passed`);
