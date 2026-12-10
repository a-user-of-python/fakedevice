// LD1 multiple registers with the 1D arrangement (Q=0, size=3) is valid; only LD2/LD3/LD4 reserve it. Found in locationd (libsystem_m):
// 0x0cdf2c30 = ld1 {v16.1d, v17.1d, v18.1d, v19.1d}, [x1], #32. Runs on both cores: node build/test_ld1_1d.cjs
const run = (name, mk, getV) => {
  const m = mk(); const base = 0x800010000n, data = 0x800020000n;
  const code = new Uint8Array(12), dv = new DataView(code.buffer);
  dv.setUint32(0, 0x0cdf2c30, true);   // ld1 {v16.1d-v19.1d}, [x1], #32
  dv.setUint32(4, 0x0c9f2030 | 0, true); // st1 {v16.1d-v19.1d}, [x1], #32 (x1 now data+32: stores them back there)
  dv.setUint32(8, 0xd503207f, true);   // wfi
  m.loadBytes(base, code);
  const d = new Uint8Array(32); for (let i = 0; i < 32; i++) d[i] = 0x10 + i; m.loadBytes(data, d);
  m.regs[1] = data; m.pc = base; m.run(10);
  const want = i => { let x = 0n; for (let k = 7; k >= 0; k--) x = (x << 8n) | BigInt(0x10 + i * 8 + k); return x; };
  let ok = m.status === 'wfi' && m.regs[1] === data + 64n;
  for (let i = 0; i < 4; i++) ok = ok && getV(m, 16 + i) === want(i);
  let st = true; for (let i = 0; i < 32; i++) st = st && Number(m.readPhys(data + 32n + BigInt(i), 1)) === 0x10 + i;
  console.log(name, ok && st ? 'PASS' : 'FAIL', m.status, m.trapInfo || '', 'x1', m.regs[1].toString(16));
  return ok && st;
};
let all = true;
const E = require('./emu.js'); all = run('emu.js', () => E.createMachine(() => {}, () => {}), (m, i) => m.vregs[i] & ((1n << 64n) - 1n)) && all;
process.env.CORE = 'wasm'; const W = require('./wasm_machine.cjs'); all = run('wasm', () => W.createMachine(() => {}, () => {}), (m, i) => m.getV(i) & ((1n << 64n) - 1n)) && all;
process.exit(all ? 0 : 1);
