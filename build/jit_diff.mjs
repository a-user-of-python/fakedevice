// Random straight-line programs through the page JIT and through the interpreter, from the same random state: every register,
// the flags, the instruction count and memory must come out the same. Covers every instruction the JIT compiles itself.
//   node build/jit_diff.mjs [programs] [seed]
import { createWasmMachine } from './wasm_core.mjs';
const PROGS = +(process.argv[2] || 300), LEN = 60, TRIALS = 12, BASE = 0x800000000n, DATA = 0x800100000n, DLEN = 0x4000;
let s = +(process.argv[3] || 1) >>> 0;
const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return (t ^ t >>> 14) >>> 0; };
const n = k => rnd() % k, pick = a => a[n(a.length)], R64 = () => pick([0n, 1n, ~0n & (1n << 64n) - 1n, 1n << 63n, 0x7fffffffn, 0x80000000n, BigInt(rnd()), BigInt(rnd()) << 32n | BigInt(rnd()), BigInt(rnd()) << 32n | BigInt(rnd())]);
// x0..x15: data (31: zero register); x20..x23 and sp point into DATA, sometimes near the end of a page
const D = () => n(9) ? n(16) : 31, B = () => pick([20, 21, 22, 23, 31]), P = () => n(16);
const at = (v, b) => (v << b) >>> 0, or = (...v) => v.reduce((a, b) => (a | b) >>> 0, 0), sf = () => at(n(2), 31), rr = (rd, a, m) => or(rd, at(a, 5), at(m, 16));
const F = {                                                     // instruction generators, by group
  addsubi: () => or(sf(), at(n(4), 29), 0x11000000, at(n(2), 22), at(n(4096), 10), rr(P(), P(), 0)),
  addsubr: () => or(sf(), at(n(4), 29), 0x0B000000, at(n(3), 22), at(n(32), 10), rr(D(), D(), D())),
  addsubx: () => or(sf(), at(n(4), 29), 0x0B200000, at(n(8), 13), at(n(5), 10), rr(P(), P(), D())),
  base: () => or(0x91000000, at(n(2), 30), at(n(64), 10), rr(pick([20, 21, 22, 23]), B(), 0)),
  logi: () => or(sf() ? 0x80000000 : 0, at(n(4), 29), 0x12000000, at(n(32), 16), at(n(30), 10), rr(P(), D(), 0)),
  logr: () => or(sf(), at(n(4), 29), 0x0A000000, at(n(4), 22), at(n(2), 21), at(n(32), 10), rr(D(), D(), D())),
  mov: () => or(sf(), at(pick([0, 2, 3]), 29), 0x12800000, at(n(2), 21), at(n(65536), 5), P()),
  movr: () => or(sf(), 0x2A0003E0, at(D(), 16), P()),
  bfm: () => { const w = n(2); return or(at(w, 31), at(w, 22), at(n(3), 29), 0x13000000, at(n(w ? 64 : 32), 16), at(n(w ? 64 : 32), 10), rr(P(), D(), 0)); },
  extr: () => { const w = n(2); return or(at(w, 31), at(w, 22), 0x13800000, at(n(w ? 64 : 32), 10), rr(P(), D(), D())); },
  csel: () => or(sf(), at(n(2), 30), 0x1A800000, at(n(16), 12), at(n(2), 10), rr(D(), D(), D())),
  ccmp: () => or(sf(), at(n(2), 30), 0x3A400000, at(n(16), 12), at(n(2), 11), n(16), at(D(), 5), at(D(), 16)),
  adc: () => or(sf(), at(n(4), 29), 0x1A000000, rr(D(), D(), D())),
  mul: () => or(sf(), 0x1B000000, at(n(2), 15), at(D(), 10), rr(P(), D(), D())),
  mull: () => pick([or(0x9B200000, at(n(2), 23), at(n(2), 15), at(D(), 10), rr(P(), D(), D())), or(pick([0x9BC07C00, 0x9B407C00]), rr(P(), D(), D()))]),
  dp2: () => or(sf(), 0x1AC00000, at(pick([2, 3, 8, 9, 10, 11]), 10), rr(P(), D(), D())),
  dp1: () => or(sf(), 0x5AC00000, at(pick([0, 1, 2, 4, 5]), 10), rr(P(), D(), 0)),
  pac: () => or(0xDAC10000, at(pick([4, 6, 12, 14, 16, 17]), 10), rr(P(), 31, 0)) | (n(2) ? 0 : 0),
  adr: () => or(0x10000000, at(n(2), 31), at(n(4), 29), at(n(256), 5), P()),
  ldst: () => or(at(n(4), 30), 0x39000000, at(n(3), 22), at(n(32), 10), rr(D(), B(), 0)),
  ldstu: () => or(at(n(4), 30), 0x38000000, at(n(3), 22), at((n(128) - 64) & 0x1FF, 12), at(pick([0, 1, 3]), 10), rr(D(), B(), 0)),
  ldstr: () => or(at(n(4), 30), 0x38200800, at(n(2), 22), at(6, 13), at(n(2), 12), rr(D(), B(), 24)),
  pair: () => { const l = n(2), t = P(); return or(at(n(2), 31), 0x28000000, at(pick([0, 1, 2, 3]), 23), at(l, 22), at((n(16) - 8) & 127, 15), at((t + 1 + n(14)) % 16, 10), rr(t, B(), 0)); },
  vldst: () => pick([or(at(n(4), 30), 0x3D000000, at(n(2), 22), at(n(16), 10), rr(P(), B(), 0)), or(0x3D800000, at(n(2), 22), at(n(16), 10), rr(P(), B(), 0)),
    or(at(pick([0, 2, 3]), 30), 0x3C000000, at(n(2), 22), at((n(64) - 32) & 0x1FF, 12), at(pick([0, 1, 3]), 10), rr(P(), B(), 0))]),
  vpair: () => { const t = P(); return or(at(n(3), 30), 0x2C000000, at(pick([0, 1, 2, 3]), 23), at(n(2), 22), at((n(8) - 4) & 127, 15), at((t + 1 + n(14)) % 16, 10), rr(t, B(), 0)); },
  sync: () => { const z = at(n(4), 30), t = P(), b = B(); return pick([or(z, 0x08DFFC00, rr(t, b, 0)), or(z, 0x089FFC00, rr(t, b, 0)), or(z, 0x085F7C00, rr(t, b, 0)), or(z, 0x08007C00, rr(t, b, P())),
    or(z, 0x08A07C00, at(n(2), 22), at(n(2), 15), rr(t, b, P())), or(z, 0x38200000, at(n(4), 22), at(n(8), 12), rr(D(), b, D())), or(z, 0x38208000, at(n(4), 22), rr(D(), b, D())), or(0xD50B7420, pick([20, 21, 22, 23]))]); },
  v3same: () => or(at(n(2), 30), at(n(2), 29), 0x0E200400, at(n(4), 22), at(n(32), 11), rr(P(), P(), P())),
  vlogic: () => or(at(n(2), 30), at(n(2), 29), 0x0E201C00, at(n(4), 22), rr(P(), P(), P())),
  vdup: () => or(at(n(2), 30), 0x0E000C00, rr(P(), D(), 1 + n(31))),
  vumov: () => or(at(n(2), 30), pick([0x0E003C00, 0x0E002C00]), rr(P(), P(), 1 + n(31))),
  vimm: () => or(at(n(2), 30), at(n(2), 29), 0x0F000400, at(n(8), 16), at(pick([14, 14, n(16)]), 12), rr(P(), n(32), 0)),
  vmisc: () => or(at(n(2), 30), at(n(2), 29), 0x0E200800, at(n(4), 22), at(n(32), 12), rr(P(), P(), 0)),
  sha: () => pick([or(0x5E000000, at(n(7), 12), rr(P(), P(), P())), or(0x5E280800, at(n(3), 12), rr(P(), P(), 0))]),
  fp: () => or(0x1E200000, at(n(2), 22), pick([0x0800, 0x1800, 0x2800, 0x3800, 0x2000, at(n(16), 12) | 0xC00, at(n(16), 12) | 0x400 | n(16)]), rr(P(), P(), P())),
  fpint: () => or(at(n(2), 31), 0x1E200000, at(n(2), 22), at(pick([2, 3, 6, 7, 24, 25]), 16), rr(D(), D(), 0)),
  br: i => { const k = 1 + n(8); return pick([or(0x54000000, at(k, 5), n(14)), or(sf(), 0x34000000, at(n(2), 24), at(k, 5), D()), or(0x36000000, at(n(2), 24), at(n(32), 19), at(n(2), 31), at(k, 5), D())]); },
  sys: () => pick([0xD503201F, 0xD5033BBF, or(0xD5384020, P()), or(0xD538D080, P()), or(0xD518D080, D()), or(0xD53B4400, P())]),
};
const groups = Object.keys(F), mem = ['ldst', 'ldst', 'ldstu', 'pair', 'pair', 'vldst', 'vpair', 'ldstr', 'base', 'sync'];
const J = await createWasmMachine(), I = await createWasmMachine();
J.exports.krnl_set_state(15, 1n); J.exports.krnl_set_state(18, 1n); J.exports.krnl_set_state(19, 1n);
const bytes = w => new Uint8Array(new Uint32Array(w).buffer.slice(0));
function init(seed) {
  s = seed; const x = [], v = [];
  for (let i = 0; i < 31; i++) x.push(R64()); for (let i = 0; i < 32; i++) v.push(R64() | R64() << 64n);
  const ptr = () => DATA + 0x1000n + BigInt(n(3)) * 0x1000n + BigInt(pick([n(4096) & ~15, n(4096), 4096 - n(40), 64 * n(64)]));
  for (const i of [20, 21, 22, 23]) x[i] = ptr(); x[24] = BigInt(n(64)); const sp = ptr() & ~15n, f = n(16);
  const d = new Uint32Array(DLEN / 4 + 0x800); for (let i = 0; i < d.length; i++) d[i] = rnd();
  for (const m of [I, J]) { x.forEach((q, i) => m.setX(i, q)); v.forEach((q, i) => m.setV(i, q)); m.sp = sp; m.nzcv = f; m.loadBytes(DATA, new Uint8Array(d.buffer)); m.pc = BASE; m.setStatus('ready'); m.setState(12, 0n); m.setSys(m.sysKey('3,0,13,0,4'), 0x1234567n); }
}
const dump = m => { const o = {}; for (let i = 0; i < 31; i++) o['x' + i] = m.getX(i); for (let i = 0; i < 32; i++) o['v' + i] = m.getV(i); o.sp = m.sp; o.nzcv = m.nzcv; o.pc = m.pc; o.st = m.status; o.ic = m.icount;
  for (let a = 0; a < DLEN + 0x2000; a += 8) { const q = m.readPhys(DATA + BigInt(a), 8); o['m' + a.toString(16)] = q; } return o; };
// words the interpreter does not run (undefined encodings) end a program early: leave them out
const known = new Map(); const ok = w => { if (!known.has(w)) { init(7); I.loadBytes(BASE, bytes([w, 0xD4400000])); I.run(1); known.set(w, I.status === 'ready' || I.status === 'wfi'); } return known.get(w); };
let bad = 0, ran = 0, compiled = 0;
const size = () => J.exports.__indirect_function_table.length;
for (let p = 0; p < PROGS && bad < 5; p++) {
  s = (Math.imul(p + 1, 0x9E3779B9) ^ (+(process.argv[3] || 1))) >>> 0; const words = [], names = [];
  const only = n(3) === 0 ? mem : null;                         // every third program is mostly memory accesses, so that they share lookups
  while (words.length < LEN) { const g = only && n(6) ? pick(only) : pick(groups); const keep = s; const w = F[g](words.length); const next = rnd(); if (ok(w)) { words.push(w); names.push(g); } s = next ^ keep; }
  for (let i = 0; i < 12; i++) words.push(0xD4400000);           // HLT
  const code = bytes(words); I.loadBytes(BASE, code); J.loadBytes(BASE, code);
  const before = size(); init(p * 1000 + 5); for (let i = 0; i < 700; i++) { J.pc = BASE; J.setStatus('ready'); J.run(1000); }      // until it is compiled, along every path
  if (size() > before) compiled++;
  for (let t = 0; t < TRIALS; t++) {
    const seed = p * 1000 + 100 + t; init(seed); const budget = t % 3 === 2 ? 1 + n(LEN) : 100000;
    I.run(budget); J.run(budget); ran += I.icount;
    const a = dump(I), b = dump(J), diff = Object.keys(a).filter(k => a[k] !== b[k]);
    if (diff.length) {
      bad++; console.log(`program ${p} trial ${t}: interpreter / JIT differ in ${diff.slice(0, 6).map(k => `${k} ${a[k].toString(16)} / ${b[k].toString(16)}`).join(', ')}`);
      // the shortest prefix that differs names the instruction
      for (let l = 1; l <= LEN; l++) { init(seed); I.run(l); const x = dump(I); init(seed); J.run(l); const y = dump(J); const q = Object.keys(x).filter(k => x[k] !== y[k]); if (q.length) { const i = Number(x.pc - BASE) / 4 - 1; console.log(`  after ${l} instructions, near word ${i}: ${names[i]} ${words[i].toString(16)}: ${q.slice(0, 4).map(k => `${k} ${x[k].toString(16)} / ${y[k].toString(16)}`)}`); break; } }
      break;
    }
  }
}
console.log(bad ? `FAIL: ${bad} programs differ` : `JIT and interpreter agree: ${PROGS} random programs, ${ran} instructions compared`);
if (compiled < PROGS && !bad) { bad++; console.log(`FAIL: only ${compiled} of ${PROGS} programs were compiled`); } else console.log(`${compiled} programs compiled`);
process.exit(bad ? 1 : 0);
