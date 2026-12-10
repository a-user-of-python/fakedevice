// Interpreter vs page-JIT (state 15) on compiled guest workloads: speed + full-state equality.
//   node run.mjs [workload ...]   (build first: ./build.sh)
import { readFileSync, readdirSync } from 'fs';
import { createWasmMachine } from '../wasm_core.mjs';
const BASE = 0x800000000n, RUNS = +(process.env.RUNS || 3), SLICE = +(process.env.SLICE || 100000); // slice: V8 tiers a wasm function up only between calls
const names = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(new URL('./out/', import.meta.url)).filter(f => f.endsWith('.bin')).map(f => f.slice(0, -4));
async function once(bin, mode) {
  const m = await createWasmMachine();
  // mode 0 interpreter, 1 page JIT with register caching (jit_rc, experimental), 2 page JIT with guest registers in memory (the default JIT)
  if (mode) { m.exports.krnl_set_state(15, 1n); m.exports.krnl_set_state(18, mode === 1 ? 1n : 0n); m.exports.krnl_set_state(19, mode === 3 ? 1n : 0n); }  // mode 3: page JIT with page chaining (tail calls)
  m.loadBytes(BASE, bin); m.pc = BASE;
  const t = performance.now(); for (let g = 0; g < 1e6 && m.status === 'ready'; g++) m.run(SLICE); const s = (performance.now() - t) / 1000;
  return { m, s };
}
function snap(m) {
  const regs = []; for (let i = 0; i < 31; i++) regs.push(m.getX(i));
  const v = []; for (let i = 0; i < 32; i++) v.push(m.getV(i));
  let h = 0n; for (let a = 0n; a < 0x200000n; a += 8n) h = (h * 1099511628211n + m.readPhys(BASE + a, 8)) & ((1n << 64n) - 1n);
  return JSON.stringify({ regs: regs.map(String), v: v.map(String), nzcv: m.nzcv, pc: String(m.pc), st: m.status, ic: m.icount, mem: String(h) });
}
let bad = 0;
for (const n of names) {
  const bin = new Uint8Array(readFileSync(new URL(`./out/${n}.bin`, import.meta.url)));
  const rate = {}; let ref = null;
  for (const mode of (process.env.MODES || '0,2').split(',').map(Number)) {
    let best = 0, sn = null, ic = 0;
    for (let r = 0; r < RUNS; r++) { const { m, s } = await once(bin, mode); ic = m.icount; best = Math.max(best, ic / s / 1e6); if (!sn) sn = snap(m); }
    rate[mode] = best; if (ref === null) ref = sn; else if (sn !== ref) { bad++; console.log('MISMATCH', n, 'mode', mode, '\n ', ref.slice(0, 300), '\n ', sn.slice(0, 300)); }
    rate.ic = ic;
  }
  console.log(`${n.padEnd(12)} insns ${(rate.ic / 1e6).toFixed(1).padStart(7)}M  ` + Object.keys(rate).filter(k => k !== 'ic').map(k => `${['interp', 'jit+rc', 'jit', 'jit+chain'][k]} ${rate[k].toFixed(0).padStart(5)}`).join('  ') + '  MIPS');
}
console.log(bad ? `FAIL: ${bad} mismatches` : 'all states identical (interp vs jit)');
process.exit(bad ? 1 : 0);
