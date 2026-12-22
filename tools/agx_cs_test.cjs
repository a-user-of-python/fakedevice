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
ok('wrap modes: 0 clamp, 1 repeat, 2 mirrored, 3 border', () => {
  const S = at(0x2702n | 0xe4n << 15n, 0n, 0n, 'pbe'); Object.assign(S, { w: 4, h: 1, key: '0:0', fmt: { bpp: 1, order: [0], dec: v => v, enc: v => v, bits: 8 }, swz: [0, 0, 0, 0], stride: 16, layout: 0, addr: 0x90000n }); ram.set([10, 20, 30, 40], 0x90000);
  const s = (mode, x) => S.sample(1n << 38n | BigInt(mode) << 29n, x, 0)[0]; assert.deepEqual([s(0, -1), s(0, 5), s(1, -1), s(1, 5), s(2, -1), s(2, 5)], [10, 40, 40, 20, 10, 30]); assert.throws(() => s(4, 0), /wrap mode/);
  assert.deepEqual([s(3, -1), s(3, 0), s(3, 3), s(3, 4)], [0, 10, 40, 0], '3: border'); assert.equal(S.sample(1n << 38n | 3n << 29n | 2n << 55n, 9, 0)[0], 1, 'white border');
  const o = [0, 0, 0, 0]; S.sampler(1n << 38n | 3n << 29n | 1n << 23n)(0, 0.5, o); assert.equal(o[0], 5, 'half border, half first texel'); S.swz = [0, 5, 5, 4]; assert.deepEqual(S.border(0n), [0, 0, 0, 1], 'no alpha channel: opaque');
});
ok('images of the first boot at 2.49e11: RG16F, R16 unorm, a 98x12 tiled one, integers through a sampler (r162)', () => {
  const A = at(0x24472n, 0x150009000n, 0n, 'pbe'); assert.deepEqual([A.key, A.w, A.h, A.fmt.bpp], ['11:4', 1, 1, 4]); A.addr = 0xa0000n; A.write(0, 0, [1, -2, 7, 7]); assert.deepEqual([...ram.subarray(0xa0000, 0xa0005)], [0x00, 0x3c, 0x00, 0xc0, 0]);
  const B = at(0x132n, 0x150007000n, 0n, 'pbe'); assert.equal(B.key, '4:0'); B.addr = 0xa0100n; B.write(0, 0, [1, 0, 0, 0]); assert.deepEqual([...ram.subarray(0xa0100, 0xa0103)], [255, 255, 0]); assert.equal(B.read(0, 0)[0], 1);
  const C = at(0x16030804132n, 0x15005e000n, 0n, 'pbe'); assert.deepEqual([C.key, C.w, C.h, C.tw, C.th], ['4:4', 98, 12, 128, 16]); const seen = new Set(); for (let y = 0; y < 12; y++) for (let x = 0; x < 98; x++) seen.add(C.offset(x, y)); assert.equal(seen.size, 98 * 12); assert.ok(Math.max(...seen) < 128 * 16 * 2);
  const D = at(0x2702n | 0xe4n << 15n, 0n, 0n, 'pbe'); Object.assign(D, { w: 2, h: 1, stride: 32, layout: 0, addr: 0xa0200n }); D.writeUint(1, 0, [5, 6, 7, 0xffffffff]); assert.deepEqual(D.sampleUint(0n, 0.9, 0.5), [5, 6, 7, 0xffffffff]); const E = at(0x16a05ae30502n, 0x2002f00150053000n, 0n, 'pbe'); assert.deepEqual([E.w, E.h, E.stride], [182, 182, 768], 'the bit above the row length is a flag');
  assert.throws(() => D.sampleUint(1n << 23n, 0, 0), /filtered/);
});
ok('tile memory in a kernel: stores with a position, one sized block store (r163)', () => {
  // each thread: r5 (32 bits) -> tile memory at its position (r3l, r3h); then thread 0 copies a block of the size in r1h, r2l to the image at (r5, r6)
  const I = require('../build/agx_isa.js'), st = I.decode(Buffer.from('091506021c0480000000000000000000', 'hex'), 0), blk = I.decode(Buffer.from('b1848a80014a00001100000000000000', 'hex'), 0);
  assert.deepEqual([st.name, st.mods.format, st.mods.explicit_coords, blk.name, blk.mods.format, blk.mods.sized, blk.mods.explicit_coords, blk.srcs[2].value], ['st_tile', 'i32', 1, 'imgwblk', 'i32', 1, 1, 1]);
  assert.equal(I.decode(Buffer.from('b1840080014a00000a00000000000000', 'hex'), 0).mods.sized, 0, 'end-of-tile programs keep the other mark');
  const { tileAccess, storeTexel } = require('../build/agx_job.js'), tb = new Uint8Array(32 * 32 * 128), g = { read: (l, o) => o.value === 10 ? 0xabcd0000n + BigInt(l) : BigInt(l % 4 | Math.floor(l / 4) << 16) };
  const t = tileAccess(tb, 32, 128)(0); for (let l = 0; l < 16; l++) t(g, l, Object.assign({}, st, { imms: { offset: 0 } }));
  const S = at(0x2402n | 1n << 23n | 0n, 0n, 0n, 'pbe'); Object.assign(S, { w: 4, h: 4, stride: 16, layout: 0, addr: 0xa0400n, swz: [0, 1, 1, 1], tw: 4, th: 4 }); assert.equal(S.key, '10:2');
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) storeTexel(S, 'i32', tb, (y * 32 + x) * 128, x, y);
  assert.deepEqual([5, 15].map(i => S.readUint(i % 4, i >> 2)[0]), [0xabcd0005, 0xabcd000f]);
  const F = at(0x4402n, 0n, 0n, 'pbe'); Object.assign(F, { w: 2, h: 1, stride: 16, layout: 0, addr: 0xa0500n }); assert.equal(F.key, '10:4'); F.write(1, 0, [0.1, 0, 0, 0]); assert.equal(F.read(1, 0)[0], Math.fround(0.1));
});
ok('ASTC 4x4: void extent, a two-colour block, reserved modes; y is the lowest bit of the tile order (r163)', () => {
  const { decodeBlock, partition } = require('../build/astc.js'), H = h => Uint8Array.from(Buffer.from(h, 'hex'));
  assert.deepEqual([...decodeBlock(H('fcfdffffffffffffffff00000080ffff'), 0, 4, 4).subarray(0, 4)].map(v => +v.toFixed(3)), [1, 0, 0.5, 1]);
  assert.deepEqual([...decodeBlock(new Uint8Array(16), 0, 4, 4).subarray(0, 4)], [1, 0, 1, 1], 'reserved: magenta');
  // block mode 0x53 (4x4 grid, 2 bits a weight), one partition, mode 8 (RGB): v = 10 200 20 210 30 220 (8 bits each); weights 0 1 2 3 in every row
  const b = new Uint8Array(16), put = (p, n, v) => { for (let i = 0; i < n; i++) b[p + i >> 3] |= (v >> i & 1) << (p + i & 7); };
  put(0, 11, 0x42); put(13, 4, 8); [10, 200, 20, 210, 30, 220].forEach((v, i) => put(17 + 8 * i, 8, v)); for (let i = 0; i < 16; i++) for (let k = 0; k < 2; k++) if (i % 4 >> k & 1) b[127 - (2 * i + k) >> 3] |= 1 << (127 - (2 * i + k) & 7);
  const p = decodeBlock(b, 0, 4, 4), px = i => [...p.subarray(4 * i, 4 * i + 4)].map(v => Math.round(v * 255)); assert.deepEqual([px(0), px(3), px(15)], [[10, 20, 30, 255], [200, 210, 220, 255], [200, 210, 220, 255]]); assert.deepEqual(px(1), [72, 82, 92, 255]);
  assert.equal(partition(5, 0, 0, 1, true), 0);
  const S = at(0xffe3ffb440c12n, 0x400000054003a000n, 0n, 'tex'); assert.deepEqual([S.key, S.w, S.h, S.tw, S.th, S.tilesX], ['30:0', 2048, 2048, 32, 32, 16]); assert.deepEqual([[0, 1], [1, 0], [0, 2], [32, 0], [0, 32]].map(([x, y]) => S.blockOffset(x, y) / 16), [1, 2, 4, 1024, 16384]);
});
ok('threadgroup memory: two SIMD groups swap values across a barrier (r165)', () => {
  // lstore i16 x4 r26l.. -> u6l + 8 * r10l; barrier; lload i16 x4 r26l.. <- u6l + 8 * r26l; stop. The second group's slots are only filled if the barrier waits for it.
  const code = Uint8Array.from(Buffer.from('29684c41f184' + '6800' + '69684c41f384' + '0801' + '00'.repeat(16), 'hex')), local = new Uint8Array(65536), uni = new Uint16Array(512); uni[12] = 16;
  const G = [0, 1].map(() => new SimdGroup({ code, mem, uniforms: uni, local }));
  G.forEach((g, i) => { for (let l = 0; l < 32; l++) { const t = i * 32 + l; g.regs[l][20] = t; for (let k = 0; k < 4; k++) g.regs[l][52 + k] = k ? 1000 * k + t : 63 - t; } });
  assert.deepEqual(G.map(g => g.run(10)), ['barrier', 'barrier']); assert.deepEqual(G.map(g => g.run(10)), ['stop', 'stop']);
  for (let t = 0; t < 64; t++) assert.deepEqual([...G[t >> 5].regs[t & 31].subarray(52, 56)], [t, 1063 - t, 2063 - t, 3063 - t]);
  assert.equal(new SimdGroup({ code: code.subarray(6), mem }).exec({ name: 'barrier', dests: [], srcs: [], mods: {}, imms: {}, len: 2 }), undefined, 'no threadgroup memory: nothing to wait for');
  const I = require('../build/agx_isa.js').decode, d = h => I(Buffer.from(h + '00'.repeat(10), 'hex'), 0).name; assert.deepEqual([d('be8905240c00'), d('be8908402c00')], ['s16_to_f', 'f_to_u32'], 'rounding tells the direction');
});
ok('mip levels: descriptors of the blur that fills them, places in memory, reading between levels (r165)', () => {
  const T = at(0x8880d6047b440512n, 0x400000054048e000n, 0n, 'tex'), P = at(0x80d6047f20512n, 0x1000062150123800n, 0n, 'pbe');
  assert.deepEqual([T.first, T.levels, T.w, T.h, T.addr], [1, 1, 72, 54, 0x1501250000n]); assert.deepEqual([P.first, P.w, P.h, P.addr], [2, 36, 27, 0x1501258000n]);
  const all = at(0x8880d6047b440512n & ~(0xffn << 55n) | 6n << 59n, 0x400000054048e000n, 0n, 'tex'); assert.deepEqual([all.levels, all.w], [7, 144]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => { const L = all.level(n); return [L.w, L.h, Number(L.addr - all.addr)]; }), [[72, 54, 0x18000], [36, 27, 0x20000], [18, 13, 0x22000], [9, 6, 0x22800], [4, 3, 0x22a00], [2, 1, 0x22a80]]);
  assert.equal(all.level(9).w, 2, 'beyond the last level');
  all.level = n => ({ sample: () => [n, 0, 0, 1] }); const s = (mip, lod, hi = 1023n) => all.sampleLod(hi << 10n | BigInt(mip) << 27n, 0, 0, lod)[0];
  assert.deepEqual([s(0, 3), s(1, 2.6), s(2, 2.25), s(2, -4), s(2, 5, 64n)], [0, 3, 2.25, 0, 1]);
});
ok('RGBA32F image (r166)', () => {
  const A = at(0x2000f24712n, 0x150210800n, 0n, 'pbe'); assert.deepEqual([A.key, A.w, A.h, A.fmt.bpp], ['1c:4', 2, 2, 16]); A.addr = 0xa0600n; A.write(1, 1, [0.1, -2, 1e10, 0.5]);
  assert.deepEqual(A.read(1, 1), [Math.fround(0.1), -2, 1e10, 0.5]); assert.deepEqual([...A.texels(0, 0).subarray(33 * 4, 33 * 4 + 4)], [Math.fround(0.1), -2, 1e10, 0.5]);
});
ok('uniforms from half 256 up, a size of 0 means 64; varying table; programs end at their end word (r167)', () => {
  const { parsePipeline, loadUniforms, program } = require('../build/agx_job.js'), { parseBindings } = require('../build/agx_ta.js'), b = new Uint8Array(0x60000), dv = new DataView(b.buffer);
  const M = { bytes: (va, n) => { const r = new Uint8Array(n); r.set(b.subarray(Number(va), Number(va) + n)); return r; } };
  [0x0000004000000003n | 0xe8n << 8n, 0x33n | 0x28n << 8n | 0x420n << 24n, 0x200002fn].forEach((w, i) => dv.setBigUint64(0x100 + 8 * i, w, true)); dv.setBigUint64(0x100, 3n | 0xe8n << 8n | 0x400n << 24n, true); dv.setUint16(0x100 + 26, 0x0108, true);
  dv.setBigUint64(0x110, 0x2000n << 32n | 0x2fn, true); dv.setUint32(0x118, 0x01080000, true); for (let i = 0; i < 128; i++) dv.setUint16(0x400 + 2 * i, i + 1, true);
  const p = parsePipeline(M, 0x100n), u = new Uint16Array(512); assert.deepEqual(p.uniforms.map(x => [x.start, x.size, Number(x.addr)]), [[232, 64, 0x400], [296, 64, 0x420]]); loadUniforms(M, p, u); assert.deepEqual([u[231], u[232], u[295], u[296], u[359], u[360]], [0, 1, 64, 17, 80, 0]);
  [0xf09, 0xc, 0x1004d, 0x3011d, 0x5051d, 0x7031d, 0x9071d, 0xb091f].forEach((w, i) => dv.setUint32(0x800 + 4 * i, w, true));
  assert.deepEqual(parseBindings(M, 0x800n).map(x => [x.cf, x.slot, x.comps, x.shade, x.source]), [[1, 0, 2, 3, 2], [3, 1, 2, 7, 0], [5, 5, 2, 7, 0], [7, 3, 2, 7, 0], [9, 7, 2, 7, 0], [11, 9, 4, 7, 0]]);
  for (let o = 0x10000; o < 0x10000 + 0x21c60; o += 4) b.set([0x7e, 0x00, 0x80, 0x0a], o); const W = Uint8Array.from(Buffer.from('7e19840a8000', 'hex')); for (let o = 0x10000, i = 0; i < 23000; i++, o += 6) b.set(W, o); b.set([8, 1], 0x10000 + 6 * 23000);
  const P = program(M, 0x10000n); assert.equal(P.code.length, 6 * 23000 + 32); assert.equal(program(M, 0x10000n), P, 'same bytes, same object'); assert.equal(P.quads, false);
});
ok('dfdx, dfdy in quads; helper lanes store nothing (r167)', () => {
  const g = new SimdGroup({ code: new Uint8Array(32), mem, quad: true, helpers: 0b0100, lanesActive: 0xff }), R = (value, size32 = 1) => ({ kind: 'reg', value, size32 });
  for (let l = 0; l < 8; l++) g.writeF(l, R(2), 10 * (l >> 2) + 3 * (l & 1) + 5 * (l >> 1 & 1) + (l === 3 ? 1 : 0)); const run = n => { g.exec({ name: n, dests: [R(4)], srcs: [R(2)], imms: {}, mods: {} }); return Array.from({ length: 8 }, (_, l) => g.readF(l, R(4))); };
  assert.deepEqual(run('dfdx'), [3, 3, 4, 4, 3, 3, 3, 3]); assert.deepEqual(run('dfdy'), [5, 6, 5, 6, 5, 5, 5, 5]);
  assert.throws(() => new SimdGroup({ code: new Uint8Array(32), mem }).exec({ name: 'dfdx', dests: [R(4)], srcs: [R(2)], imms: {}, mods: {} }), /outside a quad/);
  const seen = [], st = Uint8Array.from(Buffer.from('091506021c048000' + '0801' + '00'.repeat(20), 'hex')), h = new SimdGroup({ code: st, mem, quad: true, helpers: 0b0100, lanesActive: 0xf, tile: (G, l) => seen.push(l) }); h.run(10); assert.deepEqual(seen, [0, 1, 3]); assert.equal(h.execMask, 0xf);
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
