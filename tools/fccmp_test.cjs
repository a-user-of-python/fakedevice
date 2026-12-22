// fccmp_test.cjs: FCCMP on both cores (r168). Bit 3 of the instruction means "compare with zero" in FCMP, but is part of the immediate
// flags in FCCMP. Reading it as FCMP does made every `fccmp a, b, #8..#15, cond` compare with 0. Env KRNL_WASM selects the .wasm.
const P = 0x800000000n;
let bad = 0, n = 0;
for (const [core, mk] of [['js', () => require('../build/emu.js').createMachine(() => {}, () => {})], ['wasm', () => require('../build/wasm_machine.cjs').createMachine(() => {}, () => {})]]) {
  const m = mk();
  // ldr s0,[x0] ; ldr s1,[x0,#4] ; fcmp s0,#0.0 or fcmp s0,s1 ; fccmp s0,s1,#nzcv,cond ; mrs x3,nzcv
  const run = (dbl, a, b, first, nzcv, cond) => {
    const ty = dbl ? 1 << 22 : 0, c = Buffer.alloc(20), d = Buffer.alloc(16);
    [dbl ? 0xfd400000 : 0xbd400000, dbl ? 0xfd400401 : 0xbd400401, (first | ty) >>> 0, (0x1e200400 | ty | 1 << 16 | cond << 12 | nzcv) >>> 0, 0xd53b4203].forEach((w, i) => c.writeUInt32LE(w, i * 4));
    if (dbl) { d.writeDoubleLE(a, 0); d.writeDoubleLE(b, 8); } else { d.writeFloatLE(a, 0); d.writeFloatLE(b, 4); }
    m.loadBytes(P, new Uint8Array(c)); m.loadBytes(P + 0x1000n, new Uint8Array(d)); m.regs[0] = P + 0x1000n; m.pc = P;
    for (let i = 0; i < 5; i++) m.run(1);
    return Number(m.regs[3] >> 28n);
  };
  const flags = (a, b) => a !== a || b !== b ? 3 : a === b ? 6 : a < b ? 8 : 2;
  const PL = 5, MI = 4, ZERO = 0x1e202008, REG = 0x1e212000;     // fcmp s0,#0.0 / fcmp s0,s1
  for (const dbl of [false, true]) for (const a of [-2, 0, 1.5, 3, NaN]) for (const b of [-1, 0, 2, NaN]) for (const nzcv of [0, 7, 8, 15]) for (const cond of [PL, MI]) for (const first of [ZERO, REG]) {
    const f = flags(a, first === ZERO ? 0 : b), hold = cond === MI ? f >> 3 === 1 : f >> 3 === 0, want = hold ? flags(a, b) : nzcv, got = run(dbl, a, b, first, nzcv, cond); n++;
    if (got !== want) { if (!bad++) console.log(`FAIL ${core}: fccmp ${a}, ${b}, #${nzcv}: flags ${got}, want ${want}`); }
  }
}
// MSR / MRS NZCV: msr nzcv, x4 ; mrs x3, nzcv
for (const [core, mk] of [['js', () => require('../build/emu.js').createMachine(() => {}, () => {})], ['wasm', () => require('../build/wasm_machine.cjs').createMachine(() => {}, () => {})]]) for (let f = 0; f < 16; f++) {
  const m = mk(), c = Buffer.alloc(8); c.writeUInt32LE(0xd51b4204, 0); c.writeUInt32LE(0xd53b4203, 4); m.loadBytes(P, new Uint8Array(c)); m.regs[4] = BigInt(f) << 28n; m.pc = P; m.run(1); m.run(1); n++;
  if (m.regs[3] !== BigInt(f) << 28n) { if (!bad++) console.log(`FAIL ${core}: nzcv ${f} read back as ${m.regs[3].toString(16)}`); }
}
console.log(bad ? `${bad} of ${n} failed` : `fccmp: all ${n} ok (js, wasm)`); process.exit(bad ? 1 : 0);
