// tbi_test.cjs: top byte ignore on both cores. iOS sets TCR_EL1.TBI0 + TBID0: a user data address keeps a tag in bits 63:56
// (Swift's bridged objects do), an instruction address may not. Env KRNL_WASM selects the .wasm.
const BASE = 0x800000000n, TT = 0x800010000n, TT2 = 0x800014000n, DATA = 0x800020000n, VEC = 0x800030000n, TAG = 0x60n << 56n;
// msr ttbr0 / vbar / tcr / isb / msr sctlr / isb / ldr x3,[x4] / str x5,[x4,#8] / ldr x6,[x12,#8] / autda x8 / autia x13 / xpacd x14 / ldraa x15,[x16] / ldr x3,[x4] / br x10
const CODE = [0xd5182000,0xd518c00b,0xd5182041,0xd5033fdf,0xd5181002,0xd5033fdf,0xf9400083,0xf9000485,0xf9400586,0xdac11928,0xdac1112d,0xdac147ee,0xf820060f,0xf9400083,0xd61f0140];
const TCR = 25n | 25n << 16n | 2n << 14n | 1n << 30n, TBI0 = 1n << 37n, TBID0 = 1n << 51n;
let bad = 0;
for (const [core, mk] of [['js', () => require('../build/emu.js').createMachine(() => {}, () => {})], ['wasm', () => require('../build/wasm_machine.cjs').createMachine(() => {}, () => {})]]) {
  const run = (tcr, steps) => {
    const m = mk(), q = (at, ...v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeBigUInt64LE(x, i * 8)); m.loadBytes(at, new Uint8Array(b)); };
    const c = Buffer.alloc(4 * CODE.length); CODE.forEach((x, i) => c.writeUInt32LE(x, i * 4)); m.loadBytes(BASE, new Uint8Array(c));
    q(TT, TT2 | 3n); q(TT2 + 0x400n * 8n, BASE | 1n << 10n | 1n); q(DATA, 0x6012345678n | TAG, 0n);     // one 32 MiB block, VA = PA
    const X = { 0: TT, 1: tcr, 2: 1n, 4: DATA | TAG, 5: 0x55n, 8: DATA | TAG | 0x5n << 40n, 10: BASE | TAG, 11: VEC, 12: DATA, 13: DATA | TAG, 14: DATA | TAG, 16: DATA | TAG };
    for (const [k, v] of Object.entries(X)) m.regs[+k] = v;
    m.pc = BASE; for (let i = 0; i < steps; i++) m.run(1); return m;
  };
  const eq = (what, got, want) => { if (got !== want) { bad++; console.log(`FAIL ${core}: ${what}: ${got.toString(16)}, want ${want.toString(16)}`); } };
  let m = run(TCR | TBI0 | TBID0, 14); const V = 0x6012345678n | TAG;
  eq('load', m.regs[3], V); eq('store', m.regs[6], 0x55n); eq('autda keeps the tag', m.regs[8], DATA | TAG); eq('autia clears it', m.regs[13], DATA); eq('xpacd keeps it', m.regs[14], DATA | TAG); eq('ldraa', m.regs[15], V);
  m = run(TCR | TBI0 | TBID0, 16); eq('tagged branch faults', m.pc & ~0xfffn, VEC); eq('its FAR', m.sysregs.get('3,0,6,0,0') || 0n, BASE | TAG);
  m = run(TCR, 7); eq('no TBI: load faults', m.pc & ~0xfffn, VEC); eq('its FAR', m.sysregs.get('3,0,6,0,0') || 0n, DATA | TAG);
}
console.log(bad ? bad + ' failed' : 'top byte ignore: all ok (js, wasm)'); process.exit(bad ? 1 : 0);
