// Gate: the WASM core runs test.bin with the same UART output and icount as emu.js.
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');
const bin = readFileSync(new URL('./test.bin', import.meta.url));
let jo = '', wo = '';
const j = createMachine(b => { jo += String.fromCharCode(b); }, () => {});
j.loadBytes(DRAM_BASE, bin); j.pc = DRAM_BASE; j.sp = DRAM_BASE + 0x100000n; j.run(100000);
const w = await createWasmMachine(b => { wo += String.fromCharCode(b); });
w.loadBytes(DRAM_BASE, bin); w.pc = DRAM_BASE; w.sp = DRAM_BASE + 0x100000n; w.run(100000);
console.log('js  :', j.status, j.icount, JSON.stringify(jo));
console.log('wasm:', w.status, w.icount, JSON.stringify(wo));
const ok = jo === wo && j.icount === w.icount && j.status === w.status && wo === 'test\n55\n';
console.log(ok ? 'WASM TEST PASS' : 'WASM TEST FAIL'); process.exit(ok ? 0 : 1);
