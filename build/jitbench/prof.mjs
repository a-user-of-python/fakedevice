// Path/JIT counters for one workload (needs the prof build; see build/prof_wasm.cjs header).
//   KRNL_WASM=../../wasm/target-prof/wasm32-unknown-unknown/release/krnl_core.wasm node prof.mjs spread [jit=1]
import { readFileSync } from 'fs';
import { createWasmMachine } from '../wasm_core.mjs';
const n = process.argv[2], jit = process.argv[3] !== '0';
const m = await createWasmMachine(); if (jit) { m.exports.krnl_set_state(15, 1n); m.exports.krnl_set_state(19, BigInt(process.env.CHAIN || 0)); }
m.loadBytes(0x800000000n, new Uint8Array(readFileSync(new URL(`./out/${n}.bin`, import.meta.url)))); m.pc = 0x800000000n;
const t = performance.now(); m.run(1e13); const s = (performance.now() - t) / 1000, e = m.exports;
const path = [0, 1, 2].map(i => Number(e.krnl_prof_path(i))), tot = path.reduce((a, b) => a + b, 0);
const evn = ['block entries', 'block builds', 'read misses', 'write misses', 'fetch misses', 'single steps', 'checked blocks', 'mmio reads', 'tlb walks', 'code-page writes', 'jit calls', 'jit insns', 'region compiles'];
console.log(n, 'icount', m.icount, 'secs', s.toFixed(2), 'MIPS', (m.icount / s / 1e6).toFixed(1), 'interp-path insns', tot);
console.log(evn.map((k, i) => k + ' ' + Number(e.krnl_prof_ev(i))).join(', '));
