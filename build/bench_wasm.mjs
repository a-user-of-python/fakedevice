// Throughput: emu.js vs the WASM core on the same integer loop (ALU + load/store + branch).
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');
const ITER = +(process.argv[2] || 200000);
const movz = (rd, imm, hw) => (0xD2800000 | (hw << 21) | (imm << 5) | rd) >>> 0;
const prog = [
  movz(3, ITER & 0xFFFF, 0), (0xF2A00000 | ((ITER >>> 16) << 5) | 3) >>> 0, // movz/movk x3 = ITER
  movz(4, 0, 0),
  0x8B030084,               // loop: add x4, x4, x3
  0xF90007E4,               // str x4, [sp, #8]
  0xF94007E5,               // ldr x5, [sp, #8]
  0xCA050086,               // eor x6, x4, x5
  0xF1000463,               // subs x3, x3, #1
  0x54FFFF61,               // b.ne loop (-5 insns)
  0xD4400000,               // hlt #0
];
const bytes = new Uint8Array(new Uint32Array(prog).buffer);
const time = (name, m) => {
  m.loadBytes(DRAM_BASE, bytes); m.pc = DRAM_BASE; m.sp = DRAM_BASE + 0x100000n;
  const t = performance.now(); m.run(1e12); const s = (performance.now() - t) / 1000;
  console.log(`${name.padEnd(5)} ${m.status} icount=${m.icount} ${(m.icount / s / 1e6).toFixed(1)} MIPS`);
  return m.icount / s;
};
const j = time('js', createMachine(() => {}, () => {}));
const w = time('wasm', await createWasmMachine());
console.log(`speedup ${(w / j).toFixed(1)}x`);
