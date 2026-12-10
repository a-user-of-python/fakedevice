// simdx_wasm.cjs: run build/simdx_cases.json on the Wasm core (the JS core is covered by build/test_simdx.mjs). Env KRNL_WASM selects the .wasm.
process.env.CORE = 'wasm';
const fs = require('fs'), path = require('path');
const { createMachine } = require('../build/wasm_machine.cjs');
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '../build/simdx_cases.json')));
let pass = 0, fail = 0;
for (const c of cases) {
  const m = createMachine(() => {}, () => {}); const e = m.exports;
  const b = Buffer.alloc(8); b.writeUInt32LE(c.word, 0); b.writeUInt32LE(0xd4400000, 4);
  m.loadBytes(0x800000000n, new Uint8Array(b));
  for (const [k, val] of Object.entries(c.setup)) {
    if (k === 'mem') m.loadBytes(0x800001000n, new Uint8Array([Number(BigInt(val))]));
    else if (k[0] === 'v') { const x = BigInt(val); e.krnl_set_v(+k.slice(1), BigInt.asIntN(64, x & ((1n << 64n) - 1n)), BigInt.asIntN(64, x >> 64n)); }
    else m.regs[+k.slice(1)] = BigInt(val);
  }
  m.pc = 0x800000000n; m.run(1);
  let ok = m.icount === 1; const got = {};
  for (const [k, val] of Object.entries(c.expect)) { const g = k[0] === 'v' ? m.getV(+k.slice(1)) : m.regs[+k.slice(1)]; got[k] = '0x' + g.toString(16); if (g !== BigInt(val)) ok = false; }
  if (ok) pass++; else { fail++; console.log('FAIL', c.asm, JSON.stringify(got), 'want', JSON.stringify(c.expect)); }
}
console.log(`SIMDX wasm test: ${pass} passed, ${fail} failed`);
