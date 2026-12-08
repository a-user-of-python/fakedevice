// Differential fuzzer: random instruction words, random register/flag/RAM state,
// one step on emu.js and on the WASM core, compare every architectural result.
// Usage: node wasm_diff.mjs [cases=200000] [seed=1]
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');

const N = +(process.argv[2] || 200000);
let seed = BigInt(process.argv[3] || 1);
const rnd64 = () => { seed ^= seed << 13n; seed &= (1n<<64n)-1n; seed ^= seed >> 7n; seed ^= seed << 17n; seed &= (1n<<64n)-1n; return seed; };
const rnd = n => Number(rnd64() % BigInt(n));

// Integer-ISA encoding classes (top bits) so the fuzzer spends its time on ported code.
const CLASSES = [
  [0x1F000000, 0x10000000], [0x1C000000, 0x10000000], // ADR/ADRP + DP imm
  [0x7C000000, 0x14000000], [0xFF000010, 0x54000000], [0x7E000000, 0x34000000], [0x7E000000, 0x36000000],
  [0xFE000000, 0xD6000000],                              // branch reg
  [0x3A000000, 0x28000000],                              // ld/st pair
  [0x3B000000, 0x38000000], [0x3B000000, 0x39000000],    // ld/st single
  [0x3F000000, 0x08000000], [0x3F000000, 0x18000000], [0x3F000000, 0x19000000],
  [0x1F000000, 0x0A000000], [0x1F000000, 0x0B000000], [0x1F000000, 0x1A000000], [0x1F000000, 0x1B000000],
  [0x5FE00000, 0x5AC00000], [0xFFFF0000, 0xDAC10000],
];
// AdvSIMD / FP classes (enabled with SIMD=1)
const SIMD = [
  [0x0E000000, 0x0E000000], [0x9F000000, 0x0E000000], [0x9F000000, 0x0F000000], [0x9F200400, 0x0E200400],
  [0x9F200C00, 0x0E200000], [0x7F000000, 0x1E000000], [0x7F000000, 0x1F000000], [0xFF000000, 0x5E000000],
  [0xDF000000, 0x5E000000], [0xFF000000, 0x4E000000], [0xFF000000, 0x6E000000], [0xBF000000, 0x2E000000],
  [0x3F000000, 0x1C000000], [0x3F000000, 0x3C000000], [0x3F000000, 0x3D000000], [0x3E000000, 0x2C000000],
  [0xBF000000, 0x0C000000], [0xBF000000, 0x0D000000], [0x7F000000, 0x1E200000], [0xFFFF0000, 0x9E670000],
];
if (process.env.SIMD === '1') CLASSES.splice(0, CLASSES.length, ...SIMD);
else if (process.env.SIMD === 'all') CLASSES.push(...SIMD);
// words on which emu.js never terminates (imm5 = 0 in DUP/INS/UMOV): excluded
const hangs = w => ((w & 0xBFE0FC00) >>> 0) === 0x0E000400 && ((w >> 16) & 31) === 0 ||
  [0x0E000C00, 0x0E001C00, 0x0E003C00].includes((w & 0x9F00FC00) >>> 0) && ((w >> 16) & 31) === 0;
const rnd128 = () => rnd64() | (rnd64() << 64n);
const fpish = () => { const k = rnd(6); if (k === 0) return rnd128(); // float-shaped lanes: normals, zeros, inf, NaN, small ints
  const pick = [0x3FF0000000000000n, 0x4000000000000000n, 0xBFF8000000000000n, 0x7FF0000000000000n, 0x7FF8000000000000n, 0n, 0x8000000000000000n, 0x41DFFFFFFFC00000n, 0x43F0000000000000n];
  const pick32 = [0x3F800000n, 0x40490FDBn, 0xBF000000n, 0x7F800000n, 0x7FC00000n, 0n, 0x80000000n, 0x4F000000n, 0x3EFFFFFFn, 0x3F000000n];
  let r = 0n; for (let i = 0; i < 4; i++) r |= (k < 3 ? pick32[rnd(pick32.length)] : (rnd64() & 0xFFFFFFFFn)) << BigInt(32 * i);
  if (k === 3) { r = pick[rnd(pick.length)] | (pick[rnd(pick.length)] << 64n); }
  return r; };
const PAGE = DRAM_BASE + 0x10000n;   // instruction page
const DATA = DRAM_BASE + 0x40000n;   // 64 KiB data window shared by both
const DATA_LEN = 0x10000;

const j = createMachine(() => {}, () => {});
const w = await createWasmMachine(() => {});
const data = new Uint8Array(DATA_LEN);
for (let i = 0; i < DATA_LEN; i++) data[i] = rnd(256);
j.loadBytes(DATA, data); w.loadBytes(DATA, data);
const base = j.snapshot();

let ran = 0, gaps = 0, wasmOnly = 0, mism = 0;
const gapTop = new Map();
for (let k = 0; k < N; k++) {
  const [mask, val] = CLASSES[rnd(CLASSES.length)];
  const insn = ((Number(rnd64() & 0xFFFFFFFFn) & ~mask) | val) >>> 0;
  if (hangs(insn)) { k--; continue; }
  // state: half the registers point into the data window (so loads/stores hit RAM)
  const regs = [];
  for (let i = 0; i < 31; i++) regs.push(rnd(2) ? DATA + 0x8000n + BigInt(rnd(0x400) - 0x200) : rnd64());
  const sp = DATA + 0x8000n + BigInt(rnd(0x100) * 16), nz = rnd(16);
  const vregs = []; for (let i = 0; i < 32; i++) vregs.push(fpish());
  const s = { ...base, v: vregs, x: regs, sp, pc: PAGE, N: (nz >> 3) & 1, Z: (nz >> 2) & 1, C: (nz >> 1) & 1, V: nz & 1, status: 'ready', icount: 0 };
  j.restore(s);
  const ib = new Uint8Array(new Uint32Array([insn]).buffer);
  w.clearRam();
  j.loadBytes(PAGE, ib); w.loadBytes(PAGE, ib);
  for (let i = 0; i < 31; i++) w.setX(i, regs[i]);
  for (let i = 0; i < 32; i++) w.setV(i, vregs[i]);
  w.sp = sp; w.pc = PAGE; w.nzcv = nz; w.setStatus('ready');
  // restore the data window on the wasm side (JS side restored from snapshot)
  w.loadBytes(DATA, data);
  let jt; try { j.step(); jt = j.status; } catch (e) { jt = 'throw'; }
  w.run(1);
  const ju = jt === 'undefined' || jt === 'throw' || jt === 'trap', wu = w.status === 'undefined';
  if (ju && wu) continue;
  if (wu && !ju) { gaps++; const t = (insn >>> 21).toString(16); gapTop.set(t, (gapTop.get(t) || 0) + 1); continue; }
  if (ju && !wu) { wasmOnly++; if (wasmOnly <= 5) console.log('wasm executed, js did not:', insn.toString(16), jt, j.trapInfo); continue; }
  ran++;
  const diffs = [];
  for (let i = 0; i < 31; i++) if (j.regs[i] !== w.getX(i)) diffs.push(`x${i} js=${j.regs[i].toString(16)} wasm=${w.getX(i).toString(16)}`);
  for (let i = 0; i < 32; i++) if (j.vregs[i] !== w.getV(i)) diffs.push(`v${i} js=${j.vregs[i].toString(16)} wasm=${w.getV(i).toString(16)}`);
  if (j.sp !== w.sp) diffs.push(`sp js=${j.sp.toString(16)} wasm=${w.sp.toString(16)}`);
  if (j.pc !== w.pc) diffs.push(`pc js=${j.pc.toString(16)} wasm=${w.pc.toString(16)}`);
  if (j.nzcv !== w.nzcv) diffs.push(`nzcv js=${j.nzcv} wasm=${w.nzcv}`);
  if (j.status !== w.status) diffs.push(`status js=${j.status} wasm=${w.status}`);
  for (let a = 0; a < DATA_LEN && diffs.length < 8; a += 8) {
    const jv = j.readPhys(DATA + BigInt(a), 8), wv = w.readPhys(DATA + BigInt(a), 8);
    if (jv !== wv) diffs.push(`mem+${a.toString(16)} js=${jv.toString(16)} wasm=${wv.toString(16)}`);
  }
  if (diffs.length) { mism++; if (mism <= 20) console.log('MISMATCH insn', insn.toString(16).padStart(8, '0'), diffs.join('; '), process.env.SIMD ? `| in: rd=${vregs[insn & 31].toString(16)} rn=${vregs[(insn >> 5) & 31].toString(16)} rm=${vregs[(insn >> 16) & 31].toString(16)} ra=${vregs[(insn >> 10) & 31].toString(16)}` : ''); }
}
console.log(`cases ${N}: compared ${ran}, mismatches ${mism}, js-only (not yet ported) ${gaps}, wasm-only ${wasmOnly}`);
if (gaps) console.log('js-only by insn[31:21]:', [...gapTop].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => k + ':' + v).join(' '));
process.exit(mism || wasmOnly ? 1 : 0);
