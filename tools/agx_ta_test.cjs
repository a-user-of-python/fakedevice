#!/usr/bin/env node
// agx_ta_test.cjs (r139): build/agx_draw.js with a vertex (TA) job on a made-up machine (the agx_draw_test.cjs machine plus a
// vertex channel). The VDM stream, PPP blocks, pipelines and the vertex / fragment programs are our own, built with
// agx_isa.encode in the layout capture 5 showed (no captured bytes): a vertex shader that picks each output from uniforms by
// vertex id (r5l) and writes it with st_var, and a fragment shader that iterates cf1..cf4 with cf0 and stores the colour to
// the tile buffer. Checks the triangle's coverage, its interpolated colours and the clear colour outside it.
const path = require('path');
const isa = require(path.join(__dirname, '..', 'build', 'agx_isa.js'));
const { attachGpuDraw } = require(path.join(__dirname, '..', 'build', 'agx_draw.js'));
const { fToHalf } = require(path.join(__dirname, '..', 'build', 'agx_usc.js'));
let fails = 0; const check = (what, ok, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? ' ' + extra : '')); };

const PG = 0x4000n, phys = new Map();
const pg = p => { const b = p & ~(PG - 1n); if (!phys.has(b)) phys.set(b, new Uint8Array(Number(PG))); return phys.get(b); };
const wp = (p, v, n) => { for (let i = 0; i < n; i++) { const a = p + BigInt(i); pg(a)[Number(a & (PG - 1n))] = Number((BigInt(v) >> BigInt(8 * i)) & 0xffn); } };
const rp = (p, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) { const a = p + BigInt(i); v = (v << 8n) | BigInt(pg(a)[Number(a & (PG - 1n))]); } return v; };
const wbytes = (p, buf) => { for (let i = 0; i < buf.length; i++) wp(p + BigInt(i), buf[i], 1); };
// firmware VAs: the 0xffffffa0_00000000 window at PA 0x8_10000000, the fw global at 0xffffff80000b2660
const FWBASE = 0xffffffa000000000n, FWPA = 0x810000000n, S_ADDR = 0xffffff80000b2660n, S_PAGE_PA = 0x80f000000n;
const fwPa = va => (va & ~0x3fffn) === (S_ADDR & ~0x3fffn) ? S_PAGE_PA + (va & 0x3fffn) : (va >= FWBASE && va < FWBASE + 0x1000000n ? FWPA + (va - FWBASE) : null);
const fw = (va, v, n = 8) => wp(fwPa(va), v, n);
// GPU page tables (16 KB, 3 levels), root at 0x8_20000000, tables allocated after it
let nextTable = 0x820008000n; const ROOT = 0x820000000n, FWROOT = 0x820004000n;
const mapIn = (root, va, pa) => {
  let t = root;
  for (const [sh, mask] of [[36n, 7n], [25n, 0x7ffn]]) {
    const e = t + ((va >> sh) & mask) * 8n; let d = rp(e, 8);
    if (!(d & 1n)) { d = nextTable | 3n; nextTable += PG; wp(e, d, 8); }
    t = d & 0x0000ffffffffc000n;
  }
  wp(t + ((va >> 14n) & 0x7ffn) * 8n, pa | 0x403n, 8);
};
const mapGpu = (va, pa) => mapIn(ROOT, va, pa);
// the firmware's own tables (TTBR1, same format): the pages this test uses
for (const va of [S_ADDR & ~0x3fffn, FWBASE + 0x100000n, FWBASE + 0x104000n, FWBASE + 0x108000n]) mapIn(FWROOT, va, fwPa(va));
let gpuPa = 0x860000000n; const gpuPage = va => { mapGpu(va, gpuPa); const p = gpuPa; gpuPa += PG; return p; };
wp(0x913000000n + 16n, 0x0001000000000000n | ROOT | 1n, 8);          // context 1 {TTBR0, TTBR1}; context 0 empty
wp(0x913000000n + 24n, 0x0001000912004001n, 8);
const code = gpuPage(0x1100000000n), pipes = gpuPage(0x1100050000n), data = gpuPage(0x15000a8000n), rt = gpuPage(0x1500088000n);
const enc = (name, f) => isa.encode(name, f);
const bg = Buffer.concat([
  enc('mov', { dests: [{ kind: 'reg', value: 0, cache: 0, size32: 1 }], srcs: [{ kind: 'uniform', value: 4, size32: 1 }] }),
  enc('mov', { dests: [{ kind: 'reg', value: 2, cache: 0, size32: 1 }], srcs: [{ kind: 'uniform', value: 6, size32: 1 }] }),
  enc('st_tile', { srcs: [{ kind: 'reg', value: 0, size32: 0, count: 4, mask: 15 }, { kind: 'reg', value: 0, count: 2 }, { kind: 'imm', value: 255 }], imms: { offset: 0 }, mods: { explicit_coords: 0, format: 'u8norm', mask: 'xyzw' } }),
  Buffer.from('0801', 'hex')]);
const eot = Buffer.concat([
  enc('mov', { dests: [{ kind: 'reg', value: 0, cache: 0, size32: 0 }], srcs: [{ kind: 'uniform', value: 4, size32: 0 }] }),
  enc('imgwblk', { srcs: [{ kind: 'reg', value: 0 }, { kind: 'none' }, { kind: 'ts', value: 0 }, { kind: 'reg', value: 0, lu: 0, size32: 1 }, { kind: 'imm', value: 0 }], mods: { explicit_coords: 0, dim: '2d', format: 'u8norm', rtz: 0 } }),
  Buffer.from('0801', 'hex')]);
console.log('background: ' + String(isa.disasm(bg, 0, bg.length)).trim().replace(/\n */g, ' | ') + '\nend of tile: ' + String(isa.disasm(eot, 0, eot.length)).trim().replace(/\n */g, ' | '));
wbytes(code + 0x240n, bg); wbytes(code + 0x3c0n, eot);
const colour = [0.25, 0.5, 0.75, 1];
colour.forEach((f, i) => wp(data + 0x38n + BigInt(2 * i), fToHalf(f), 2));
const usc = (tag, start, size, addr) => ((addr >> 2n) << 26n) | (BigInt(size) << 20n) | (BigInt(start) << 8n) | BigInt(tag);
wp(pipes + 0x40n, usc(0x03, 4, 4, 0x15000a8038n), 8); wp(pipes + 0x48n, (0x241n << 32n) | 0x1fn, 8); wp(pipes + 0x50n, 0x01080000n, 8);
wp(pipes + 0x80n, usc(0x17, 0, 1, 0x15000a8048n), 8); wp(pipes + 0x88n, usc(0x03, 4, 4, 0x15000a8060n), 8);
wp(pipes + 0x90n, (0x3c1n << 32n) | 0x1fn, 8); wp(pipes + 0x98n, 0x01080000n, 8);
wp(data + 0x48n, (63n << 23n) | (63n << 37n) | (0xc6n << 15n) | 0x512n, 8); wp(data + 0x50n, (0x9n << 60n) | (0x1500088000n >> 4n), 8);

// ---- the triangle: vertex shader picks output k of vertex id from uniforms 3k..3k+2 (halves), as capture 5's compiled one ----
const r = (value, size32 = 0) => ({ kind: 'reg', value, size32 }), u = (value) => ({ kind: 'uniform', value, size32: 0 });
const VERTS = [[-0.5, -0.5, 0, 1, 1, 0, 0, 1], [0.5, -0.5, 0, 1, 0, 1, 0, 1], [0, 0.5, 0, 1, 0, 0, 1, 1]];   // gputest tri
const uniPage = gpuPage(0x1500070000n), vsParts = [];
for (let k = 0; k < 8; k++) {
  for (let v = 0; v < 3; v++) wp(uniPage + BigInt(2 * (3 * k + v)), fToHalf(VERTS[v][k]), 2);
  vsParts.push(enc('icsel', { dests: [{ kind: 'reg', value: 2, cache: 0, size32: 0 }], srcs: [{ ...r(10), hint: 0 }, { kind: 'imm', value: 1 }, u(3 * k + 1), u(3 * k + 2)], mods: { condition: 'seq' } }));
  vsParts.push(enc('icsel', { dests: [{ kind: 'reg', value: 2, cache: 0, size32: 0 }], srcs: [{ ...r(10), hint: 0 }, { kind: 'imm', value: 0 }, u(3 * k), { ...r(2), hint: 0 }], mods: { condition: 'seq' } }));
  vsParts.push(enc('fadd', { dests: [{ kind: 'reg', value: 4, cache: 0, size32: 1 }], srcs: [{ ...r(2), abs: 0, neg: 0, hint: 0 }, { kind: 'fimm', value: 128, abs: 0, neg: 0 }], mods: { saturate: 0 } }));
  vsParts.push(enc('st_var', { srcs: [r(4, 1), { kind: 'imm', value: k }], mods: { last: k === 7 ? 1 : 0 } }));
}
const vs = Buffer.concat([...vsParts, Buffer.from('0801', 'hex')]);
const fs = Buffer.concat([
  enc('iterproj', { dests: [{ kind: 'reg', value: 0, size32: 0, count: 4 }], srcs: [{ kind: 'cf', value: 1 }, { kind: 'cf', value: 0 }, { kind: 'none' }], mods: { fwd: 0, elide: 1, interpolation: 'center', kill: 1 } }),
  enc('st_tile', { srcs: [{ kind: 'reg', value: 0, size32: 0, count: 4, mask: 15 }, { kind: 'imm', value: 0 }, { kind: 'imm', value: 255 }], imms: { offset: 0 }, mods: { explicit_coords: 0, format: 'u8norm', mask: 'xyzw' } }),
  Buffer.from('0801', 'hex')]);
console.log('vertex: ' + String(isa.disasm(vs, 0, vs.length)).trim().split('\n').slice(0, 4).join(' |') + ' | ...\nfragment: ' + String(isa.disasm(fs, 0, fs.length)).trim().replace(/\n */g, ' | '));
const heap2 = gpuPage(0x1100028000n); wbytes(heap2 + 0x340n, vs); wbytes(heap2 + 0x240n, fs);
[0x0501n, 0xcn, 0x0001011fn].forEach((w, i) => wp(heap2 + 0x2c0n + BigInt(4 * i), w, 4));                    // varying table: 4 components, perspective, slot 1 -> cf1
const vpipe = gpuPage(0x1100040000n);
wp(vpipe, usc(0x03, 0, 24, 0x1500070000n), 8); wp(vpipe + 8n, (0x28340n << 32n) | 0x2fn, 8); wp(vpipe + 16n, 0x01080002n, 8);
wp(pipes + 0xc0n, (0x28251n << 32n) | 0x1fn, 8); wp(pipes + 0xc8n, 0x01080000n, 8);                 // fragment pipeline, flags in the low bits
// VDM stream and PPP blocks
const vdm = gpuPage(0x15000b8000n), ppp = gpuPage(0x1500098000n), f2w = f => { const b = Buffer.alloc(4); b.writeFloatLE(f); return BigInt(b.readUInt32LE()); };
[0x00800000n, 0x00020002n, 0x500c4n, 0x282c0n, 0n].forEach((w, i) => wp(ppp + BigInt(4 * i), w, 4));
const CLIP = process.env.CLIP === '1';                                 // region clip: the whole picture, or only its first 32 px tile
[0x00000c00n, CLIP ? 0x80000000n : 0x80000001n, CLIP ? 0n : 1n, 0n, f2w(32), f2w(32), f2w(32), f2w(-32), 0n, f2w(1)].forEach((w, i) => wp(ppp + 0x20n + BigInt(4 * i), w, 4));
[0x4000000en, 2n, 0x40004n, 0x8008n, 0n, 0x00000515n, 0x00098000n, 0x00000a15n, 0x00098020n, 0x90000015n, 0x000b8100n, 0xc0000000n].forEach((w, i) => wp(vdm + BigInt(4 * i), w, 4));
// the draw sits in a second buffer: stream link with the return bit, draw, barrier with Returns, then the first stream terminates
[0x61c00600n, 3n, 1n, 0n, 0x28000000n].forEach((w, i) => wp(vdm + 0x100n + BigInt(4 * i), w, 4));
// firmware side: S, vertex channel (pair 0) and frag channel (pair 1) of pipe 0, queues {index block (size +0x50), ring of jobs} -> TA / 3D records (types 0 / 1)
const S = FWBASE + 0x100000n, vstate = FWBASE + 0x101000n, vring = FWBASE + 0x101800n, state = FWBASE + 0x102000n, ring = FWBASE + 0x102800n;
const vcmd = FWBASE + 0x103000n, cmd = FWBASE + 0x103800n, vstamp = FWBASE + 0x104000n, stamp = FWBASE + 0x104800n, ta = FWBASE + 0x105000n, rec = FWBASE + 0x108000n;
fw(S_ADDR, S); fw(S, vstate); fw(S + 8n, vring); fw(S + 16n, state); fw(S + 24n, ring); fw(vstate, 0n, 4); fw(state, 0n, 4);
fw(vring + 4n, vcmd & 0xffffffffn, 4); fw(vring + 8n, vcmd >> 32n, 4); fw(vring + 12n, 1n, 4); fw(vcmd, vstamp); fw(vcmd + 8n, vstamp + 0x100n); fw(vstamp + 0x50n, 128n, 4); fw(vstamp + 0x100n, ta); fw(ta, 0n, 4);
fw(ring + 4n, cmd & 0xffffffffn, 4); fw(ring + 8n, cmd >> 32n, 4); fw(ring + 12n, 1n, 4); fw(cmd, stamp); fw(cmd + 8n, stamp + 0x100n); fw(stamp + 0x50n, 128n, 4); fw(stamp + 0x100n, rec); fw(rec, 1n, 4);
fw(ta + 4n, 1n, 4); fw(ta + 0x40n, 0x1500298000n); fw(ta + 0x88n, 0x15000b8000n); fw(ta + 0xc8n, 0x1100000000n);
fw(rec + 4n, 1n, 4); fw(rec + 0x38n, 0x1500298000n);
fw(rec + 0x1b0n, 0x1100000000n); fw(rec + 0x88n, 0x50044n, 4); fw(rec + 0x3c4n, 0x50084n, 4); fw(rec + 0xb0n, 64n, 4); fw(rec + 0xb4n, 64n, 4); fw(rec + 0x4cn, 0x00040004n, 4);
const m = {
  readPhys: (p, n) => rp(BigInt(p), n), writePhys: (p, v, n) => wp(BigInt(p), v, n),
  runCoproc: (_, cb) => cb({ exports: { krnl_get_sysreg: k => k === ((3 << 14) | (2 << 7) | 1) ? FWROOT | 1n : k === ((3 << 14) | (1 << 7)) ? 1n : 0n,
    krnl_debug_va2pa: () => { throw new Error('the debug walk must not be used'); } } }),
  run: () => 'ready', icount: 0,
};
const g = { running: true }, logs = [];
const st = attachGpuDraw(m, g, { log: s => logs.push(s) });
m.run(1);
fw(vstate, 1n, 4); fw(state, 1n, 4); m.run(1);                         // the firmware takes both in the same slice
logs.forEach(s => console.log('  ' + s));
check('one TA job ran, one triangle', st.taJobs === 1 && st.taFailed === 0 && st.triangles === 1, JSON.stringify({ taJobs: st.taJobs, taFailed: st.taFailed, triangles: st.triangles }));
check('one fragment job drawn with the triangle', st.drawn === 1 && st.failed === 0 && st.last && st.last.triangles === 1);
// read the render target back (Morton within 64x64, BGRA8) and look at pixels
const at = (x, y) => { let o = 0; for (let i = 0; i < 6; i++) o |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); const v = rp(rt + BigInt(o * 4), 4); return [Number((v >> 16n) & 0xffn), Number((v >> 8n) & 0xffn), Number(v & 0xffn), Number(v >> 24n)]; };
const clearPx = [64, 128, 191, 255], same = (a, b, tol = 0) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
let inside = 0; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (!same(at(x, y), clearPx)) inside++;
if (CLIP) {
  let out = 0; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if ((x > 31 || y > 31) && !same(at(x, y), clearPx)) out++;
  check('region clip: drawn in the first tile only', inside === 64 && out === 0, `${inside} pixels, ${out} outside`); process.exit(fails ? 1 : 0);
}
check('512 pixels covered (base 32, height 32)', inside === 512, String(inside));
check('corner pixel near the red vertex is mostly red', (p => p[0] > 200 && p[1] < 40 && p[2] < 40)(at(16, 47)), JSON.stringify(at(16, 47)));
check('corner pixel near the green vertex is mostly green', (p => p[1] > 200 && p[0] < 40 && p[2] < 40)(at(47, 47)), JSON.stringify(at(47, 47)));
check('pixel near the blue vertex is mostly blue', (p => p[2] > 200 && p[0] < 40 && p[1] < 40)(at(32, 17)), JSON.stringify(at(32, 17)));
const cen = at(32, 37), want = [0.333, 0.333, 0.333].map(f => f * 255);
check('pixel near the centroid is about a third of each', cen.slice(0, 3).every((v, i) => Math.abs(v - want[i]) < 30), JSON.stringify(cen));
check('outside the triangle stays the clear colour', same(at(2, 2), clearPx) && same(at(60, 60), clearPx) && same(at(10, 30), clearPx));
m.run(1); check('nothing runs twice', st.taJobs === 1 && st.jobs === 1);
{ const c = require('child_process').spawnSync(process.execPath, [__filename], { env: { ...process.env, CLIP: '1' } }); console.log(String(c.stdout).split('\n').filter(l => /region clip/.test(l)).join('')); if (c.status !== 0) fails++; }
{ // varying table: entries in any order; both layouts are from iOS (1/w first in SpringBoard's jobs, last in backboardd's at 5.15e10)
  const { parseBindings } = require('../build/agx_ta.js'), tab = ws => { const b = Buffer.alloc(64); ws.forEach((w, i) => b.writeUInt32LE(w, 4 * i)); return { bytes: (va, n) => b.subarray(Number(va), Number(va) + n), u32: va => b.readUInt32LE(Number(va)) }; };
  const a = parseBindings(tab([0x303, 0xc, 0x1011d]), 0n), z = parseBindings(tab([0x303, 0x1011d, 0xc]), 0n);
  check('varying table in either order', JSON.stringify(a) === JSON.stringify(z) && a.length === 1 && a[0].cf === 1 && a[0].comps === 2, JSON.stringify(z));
}
console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
