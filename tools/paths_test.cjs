// paths_test.cjs [rounds] [seed]: the core has several ways to run a word: the decoder (exec), page records (pages.rs, with vec.rs for vector
// words) and compiled pages (jit.rs). This runs random words of every form the last two handle themselves, from the same random state, through
// exec and through run, and compares registers, vectors, flags, PC and memory. Env KRNL_WASM selects the .wasm. JIT against run: build/jit_diff.mjs.
const M = require('../build/wasm_machine.cjs'), rounds = Number(process.argv[2] || 400);
let seed = Number(process.argv[3] || 1) >>> 0;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>>= 0; }, bit = n => rnd() >>> 7 & (2 ** n - 1);
const r64 = () => { const k = bit(3), v = BigInt(rnd()) << 32n | BigInt(rnd()); return k === 0 ? 0n : k === 1 ? v & 0xFFn : k === 2 ? v | 0xFFFFFFFF00000000n : k === 3 ? 1n << BigInt(bit(6)) : v; };
const f32 = () => { const b = Buffer.alloc(8); b.writeFloatLE((bit(12) - 2000) / 8, 0); b.writeFloatLE(bit(8), 4); return b.readBigUInt64LE(); }, f64 = () => { const b = Buffer.alloc(8); b.writeDoubleLE((bit(16) - 30000) / 16); return b.readBigUInt64LE(); };
const RD = () => bit(5), sf = () => (bit(1) << 31) >>> 0, any = (base, ...f) => () => (f.reduce((w, [at, n]) => w | bit(n) << at, base) >>> 0);
const regs = [[0, 5], [5, 5], [16, 5]];
const forms = {
  addsub_imm: any(0x11000000, [0, 5], [5, 5], [10, 13], [29, 3]), addsub_reg: any(0x0B000000, ...regs, [10, 6], [22, 2], [29, 3]), addsub_ext: any(0x0B200000, ...regs, [10, 6], [29, 3]),
  logic_imm: any(0x12000000, [0, 5], [5, 5], [10, 13], [29, 3]), logic_reg: any(0x0A000000, ...regs, [10, 6], [21, 3], [29, 3]), movewide: any(0x12800000, [0, 21], [29, 3]),
  bitfield: any(0x13000000, [0, 5], [5, 5], [10, 13], [29, 3]), extr: any(0x13800000, ...regs, [10, 6], [22, 1], [31, 1]), adr: any(0x10000000, [0, 24], [29, 3]),
  csel: any(0x1A800000, ...regs, [10, 1], [12, 4], [30, 2]), ccmp: any(0x3A400000, [0, 4], [5, 5], [11, 1], [12, 9], [30, 2]), madd: any(0x1B000000, ...regs, [10, 6], [31, 1]), mull: any(0x9B200000, ...regs, [10, 6], [22, 2]),
  dp1: any(0x5AC00000, [0, 5], [5, 5], [10, 3], [31, 1]), dp2: any(0x1AC00800, ...regs, [10, 2], [31, 1]), shift: any(0x1AC02000, ...regs, [10, 2], [31, 1]),
  b: any(0x14000000, [0, 26], [31, 1]), bcond: any(0x54000000, [0, 4], [5, 19]), cbz: any(0x34000000, [0, 5], [5, 19], [24, 1], [31, 1]), tbz: any(0x36000000, [0, 5], [5, 14], [19, 5], [24, 1], [31, 1]), br: any(0xD61F0000, [5, 5], [21, 2]),
  ldst_uimm: any(0x39000000, [0, 5], [5, 5], [10, 6], [22, 2], [30, 2]), ldst_imm9: any(0x38000000, [0, 5], [5, 5], [10, 2], [12, 9], [22, 2], [30, 2]), ldst_reg: any(0x38200800, ...regs, [12, 4], [22, 2], [30, 2]),
  pair: any(0x28000000, [0, 5], [5, 5], [10, 5], [15, 7], [22, 1], [23, 2], [31, 1]),
  sha_h: any(0x5E004000, ...regs), sha_h2: any(0x5E005000, ...regs), sha_su1: any(0x5E006000, ...regs), sha_su0: any(0x5E282800, [0, 5], [5, 5]), sha1: any(0x5E000000, ...regs, [12, 2]),
  umaxv: any(0x6E30A800, [0, 5], [5, 5]), uminv: any(0x6E31A800, [0, 5], [5, 5]), rev32: any(0x6E200800, [0, 5], [5, 5]), fp_int: any(0x1E200000, [0, 5], [5, 5], [16, 3], [22, 1], [31, 1]), three_same: any(0x0E200400, ...regs, [11, 5], [22, 2], [29, 2]),
};
const P = 0x800000000n, D = 0x800010000n, a = M.createMachine(() => {}, () => {}), b = M.createMachine(() => {}, () => {});
const u = v => BigInt.asUintN(64, v), s = v => BigInt.asIntN(64, v), page = new Uint8Array(65536);
let bad = 0, n = 0;
for (const [name, f] of Object.entries(forms)) for (let k = 0, fails = 0; k < rounds && fails < 3; k++) {
  const w = f(), off = BigInt(bit(10)) * 4n, x = [...Array(31)].map((_, i) => bit(1) ? r64() : D + BigInt(0x4000 + bit(12))), v = [...Array(32)].map(() => bit(2) ? [r64(), r64()] : bit(1) ? [f32(), f32()] : [f64(), 0n]), fl = bit(4), sp = D + 0x6000n + BigInt(bit(8)) * 16n;
  const mem = /ld|pair/.test(name); if (mem) x[w >>> 5 & 31] = D + BigInt(0x4000 + bit(12)); if (name === 'ldst_reg') x[w >>> 16 & 31] = BigInt(bit(8)) * BigInt(bit(1) ? 1 : 0xFFFFFFFF00000001n & 0xFFFFFFFFn);
  if (mem) for (let i = 0; i < 65536; i += 4) { const q = rnd(); page[i] = q; page[i + 1] = q >> 8; page[i + 2] = q >> 16; page[i + 3] = q >> 24; }
  const res = [a, b].map((m, run) => {
    const e = m.exports; e.krnl_set_status(0); if (mem) m.loadBytes(D, page);
    e.krnl_write_phys(s(P + off), BigInt(w), 4);
    x.forEach((q, i) => e.krnl_set_x(i, s(q))); v.forEach((q, i) => e.krnl_set_v(i, s(q[0]), s(q[1]))); e.krnl_set_sp(s(sp)); e.krnl_set_nzcv(fl); e.krnl_set_pc(s(P + off));
    const ic = m.icount; if (run) e.krnl_run(1n); else e.krnl_exec(w);
    const o = [m.icount - ic, u(e.krnl_get_pc()), e.krnl_get_nzcv() & 15, u(e.krnl_get_sp()), e.krnl_status()]; for (let i = 0; i < 31; i++) o.push(u(e.krnl_get_x(i))); for (let i = 0; i < 32; i++) o.push(u(e.krnl_get_v(i, 0)), u(e.krnl_get_v(i, 1)));
    if (mem) o.push(require('crypto').createHash('md5').update(m.readBlock(D, 65536)).digest('hex'));
    return o.map(String);
  });
  n++; const at = res[0].findIndex((q, i) => q !== res[1][i]);
  if (at >= 0) { bad++; fails++; console.log(`FAIL ${name} ${w.toString(16).padStart(8, '0')}: item ${at} is ${res[1][at]} when run, ${res[0][at]} from the decoder`); }
}
console.log(bad ? `${bad} of ${n} differ` : `paths: all ${n} words agree (${Object.keys(forms).length} forms)`); process.exit(bad ? 1 : 0);
