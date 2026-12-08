// Gate: every bundled test program runs to the same final state on emu.js and the WASM core
// (status, icount, PC, X0-X30, SP, NZCV, V0-V31, and the first 1 MiB of RAM).
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');
let fail = 0;
for (const name of ['test.bin', 'test_mul.bin', 'test_simd.bin']) {
  const bin = readFileSync(new URL('./' + name, import.meta.url));
  let jo = '', wo = '';
  const j = createMachine(b => { jo += String.fromCharCode(b); }, () => {});
  j.loadBytes(DRAM_BASE, bin); j.pc = DRAM_BASE; j.sp = DRAM_BASE + 0x100000n; j.run(1000000);
  const w = await createWasmMachine(b => { wo += String.fromCharCode(b); });
  w.loadBytes(DRAM_BASE, bin); w.pc = DRAM_BASE; w.sp = DRAM_BASE + 0x100000n; w.run(1000000);
  const d = [];
  if (j.status !== w.status) d.push(`status ${j.status}/${w.status}`);
  if (j.icount !== w.icount) d.push(`icount ${j.icount}/${w.icount}`);
  if (j.pc !== w.pc) d.push('pc');
  if (j.sp !== w.sp) d.push('sp');
  if (j.nzcv !== w.nzcv) d.push('nzcv');
  if (jo !== wo) d.push('uart');
  for (let i = 0; i < 31; i++) if (j.regs[i] !== w.getX(i)) d.push('x' + i);
  for (let i = 0; i < 32; i++) if (j.vregs[i] !== w.getV(i)) d.push('v' + i);
  for (let a = 0n; a < 0x100000n; a += 8n) if (j.readPhys(DRAM_BASE + a, 8) !== w.readPhys(DRAM_BASE + a, 8)) { d.push('mem+' + a.toString(16)); break; }
  console.log(name.padEnd(14), j.status, 'icount', j.icount, d.length ? 'DIFF: ' + d.join(' ') : 'identical');
  if (d.length) fail++;
}
console.log(fail ? 'WASM PROGRAMS FAIL' : 'WASM PROGRAMS PASS'); process.exit(fail ? 1 : 0);
