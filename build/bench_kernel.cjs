// Real-kernel throughput: boot fresh N times, run to <icount>, report the best and median
// wall-clock MIPS (the host is noisy).   node bench_kernel.cjs [icount] [runs]   (CORE=wasm|emu)
process.env.CORE = process.env.CORE || 'wasm';
const SN = require('./snap.cjs');
const lim = Number(process.argv[2] || 100e6), runs = Number(process.argv[3] || 5);
const r = [];
for (let i = 0; i < runs; i++) {
  const m = SN.machine(() => {});
  const t0 = process.hrtime.bigint(); SN.runTo(m, lim); const s = Number(process.hrtime.bigint() - t0) / 1e9;
  r.push(m.icount / s / 1e6);
}
r.sort((a, b) => a - b);
console.log(process.env.CORE, 'kernel', lim / 1e6 + 'M insns: best', r[r.length - 1].toFixed(1), 'median', r[r.length >> 1].toFixed(1), 'MIPS');
