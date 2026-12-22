// boot_bench.cjs <snap> <insns> [reps]: resume a boot snapshot, run <insns> guest instructions and print MIPS, where the time went and a
// hash of the machine state (CPU, RAM, UART), so two core builds (KRNL_WASM=<file>) can be compared for speed and for identical results.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs'), crypto = require('crypto');
const [file, n, reps] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4] || 1)], SLICE = Number(process.env.SLICE || 8e6);
for (let r = 0; r < reps; r++) {
  let u = ''; const m = S.machine(c => { u += String.fromCharCode(c); }), s = S.load(file); m.restore(s.snap); u = s.uart || '';
  let cp = 0; const rc = m.runCoproc; m.runCoproc = function (...a) { const t = performance.now(); try { return rc.apply(this, a); } finally { cp += performance.now() - t; } };
  const from = m.icount, to = from + n, st0 = m.mmuStats, c0 = process.cpuUsage(), t0 = performance.now(); let k = 0;
  const step = n / 5; let nx = from + step, lt = t0;
  while (m.icount < to && (m.status === 'ready' || m.status === 'wfi') && k++ < 1e6) { m.run(Math.min(SLICE, to - m.icount)); if (n >= 2e9 && m.icount >= nx) { const t = performance.now(); console.log(`  ${((nx - from) / 1e9).toFixed(1)}e9: ${(step / (t - lt) / 1e3).toFixed(1)} MIPS`); lt = t; nx += step; } }
  const ms = performance.now() - t0, c = process.cpuUsage(c0), cpu = (c.user + c.system) / 1e3, st = m.mmuStats, h = crypto.createHash('sha1');
  for (const [o, b] of m.snapshot(true).chunks) { h.update(String(o)); h.update(b); }
  const e = m.exports, al = e.krnl_arch_save(); h.update(new Uint8Array(e.memory.buffer, e.krnl_buf_ptr() >>> 0, al)); h.update(u);
  console.log((m.jitStats.compiled ? JSON.stringify(m.jitStats) + " " : "") + `MIPS ${(n / ms / 1e3).toFixed(1)} (cpu ${(n / cpu / 1e3).toFixed(1)})  wall ${(ms / 1e3).toFixed(1)} s, coprocessor ${(cp / 1e3).toFixed(1)} s  flushes ${st.invalidations - st0.invalidations} walks ${st.walks - st0.walks}  exc ${m.exceptions}  state ${h.digest('hex').slice(0, 16)}`);
}
