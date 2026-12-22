#!/usr/bin/env node
// agx_draw_test.cjs (r138): build/agx_draw.js end to end on a made-up machine: a pipe ring entry the "firmware" consumes, its
// command -> stamp -> 3D record, a GPU context table and GPU page tables, and a background + end-of-tile program built with
// agx_isa.encode (our own instructions, no captured bytes). Checks that every render-target pixel gets the clear colour the
// job's uniforms hold, through the same path the emulator uses (channel poll, context walk, shader core, guest memory).
const path = require('path');
const isa = require(path.join(__dirname, '..', 'build', 'agx_isa.js'));
const { attachGpuDraw } = require(path.join(__dirname, '..', 'build', 'agx_draw.js'));
const { fToHalf } = require(path.join(__dirname, '..', 'build', 'agx_usc.js'));
let fails = 0; const check = (what, ok, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? ' ' + extra : '')); };

// render target: BGRA8 (swizzle 0xc6), or with R8=1 a one-channel image (this file runs itself again that way at the end)
const R8 = !!process.env.R8, FORMAT = R8 ? 0x12n : 0xc6n << 15n | 0x512n;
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
for (const va of [S_ADDR & ~0x3fffn, FWBASE + 0x100000n, FWBASE + 0x104000n]) mapIn(FWROOT, va, fwPa(va));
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
wp(data + 0x48n, (63n << 23n) | (63n << 37n) | FORMAT, 8); wp(data + 0x50n, (0x9n << 60n) | (0x1500088000n >> 4n), 8);
// firmware side: S, frag channel of pipe 0 (pair 1), its ring entry {type, queue, write index}, queue {index block (size +0x50), ring of jobs} -> 3D record (type 1)
const S = FWBASE + 0x100000n, state = FWBASE + 0x101000n, ring = FWBASE + 0x102000n, cmd = FWBASE + 0x103000n, stamp = FWBASE + 0x104000n, rec = FWBASE + 0x105000n;
fw(S_ADDR, S); fw(S + 16n, state); fw(S + 24n, ring); fw(state, 0n, 4);
fw(ring + 4n, cmd & 0xffffffffn, 4); fw(ring + 8n, cmd >> 32n, 4); fw(ring + 12n, 1n, 4); fw(cmd, stamp); fw(cmd + 8n, stamp + 0x100n); fw(stamp + 0x50n, 128n, 4); fw(stamp + 0x100n, rec); fw(rec, 1n, 4);
fw(rec + 0x1b0n, 0x1100000000n); fw(rec + 0x88n, 0x50044n, 4); fw(rec + 0x3c4n, 0x50084n, 4); fw(rec + 0xb0n, 64n, 4); fw(rec + 0xb4n, 64n, 4); fw(rec + 0x4cn, 0x00040004n, 4);
const m = {
  readPhys: (p, n) => rp(BigInt(p), n), writePhys: (p, v, n) => wp(BigInt(p), v, n),
  runCoproc: (_, cb) => cb({ exports: { krnl_get_sysreg: k => k === ((3 << 14) | (2 << 7) | 1) ? FWROOT | 1n : k === ((3 << 14) | (1 << 7)) ? 1n : 0n,
    krnl_debug_va2pa: () => { throw new Error('the debug walk must not be used (it traps the coprocessor on unmapped addresses)'); } } }),
  run: () => 'ready', icount: 0,
};
const g = { running: true }, logs = [];
const st = attachGpuDraw(m, g, { log: s => logs.push(s) });
m.run(1); check('nothing drawn before the firmware takes the entry', st.jobs === 0);
fw(state, 1n, 4); m.run(1);
check("a 3D job with no TA job waits for its geometry", st.pending.size === 1 && st.drawn === 0);
for (let i = 0; i < 51; i++) m.run(1);   // no TA job comes: drawn without triangles after the wait
logs.forEach(s => console.log('  ' + s));
check('one fragment job drawn', st.drawn === 1 && st.failed === 0, JSON.stringify({ jobs: st.jobs, drawn: st.drawn, failed: st.failed }));
if (R8) {                                                  // until r160 every pixel was stored as four BGRA bytes, past the end of the image
  let red = 0, past = 0; for (let i = 0; i < 0x4000; i++) { const v = rp(rt + BigInt(i), 1); if (i < 4096) red += v === 0x40n; else past += v !== 0n; }
  check('R8 target: one byte per pixel, the red channel', red === 4096, String(red)); check('R8 target: nothing written past its 4096 bytes', past === 0, String(past));
} else {
  const counts = st.lastPixels() || new Map(), want = [0.75, 0.5, 0.25, 1].map(f => Math.round(f * 255).toString(16).padStart(2, '0')).join(' ');
  check('all 4096 render-target pixels are the clear colour as BGRA8 (' + want + ')', counts.size === 1 && counts.get(want) === 4096, JSON.stringify([...counts]));
  check('pixels are in guest memory at the render target page', rp(rt, 4) === 0xff4080bfn, '0x' + rp(rt, 4).toString(16));
}
m.run(1); check('the same entry is not drawn twice', st.jobs === 1);
if (!R8) check('the same job with a one-channel target', require('child_process').spawnSync(process.execPath, [__filename], { env: { ...process.env, R8: '1' }, stdio: 'inherit' }).status === 0);
console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
