// WASM-only throughput, best of N runs (the host is noisy). Same loop as bench_wasm.mjs.
import { createWasmMachine } from './wasm_core.mjs';
const ITER = +(process.argv[2] || 2000000), RUNS = +(process.argv[3] || 7);
const DRAM_BASE = 0x800000000n;
const movz = (rd, imm, hw) => (0xD2800000 | (hw << 21) | (imm << 5) | rd) >>> 0;
const prog = [movz(3, ITER & 0xFFFF, 0), (0xF2A00000 | ((ITER >>> 16) << 5) | 3) >>> 0, movz(4, 0, 0),
  0x8B030084, 0xF90007E4, 0xF94007E5, 0xCA050086, 0xF1000463, 0x54FFFF61, 0xD4400000];
const bytes = new Uint8Array(new Uint32Array(prog).buffer);
let best = 0;
for (let r = 0; r < RUNS; r++) {
  const m = await createWasmMachine();
  m.loadBytes(DRAM_BASE, bytes); m.pc = DRAM_BASE; m.sp = DRAM_BASE + 0x100000n;
  const t = performance.now(); m.run(1e12); const s = (performance.now() - t) / 1000;
  best = Math.max(best, Number(m.icount) / s / 1e6);
}
console.log(`wasm best of ${RUNS}: ${best.toFixed(1)} MIPS`);
