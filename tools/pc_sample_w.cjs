// pc_sample_w.cjs <startIc> <nSamples> <every>: fresh boot to startIc, then sample (el, pc page) every `every` insns.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const start = Number(process.argv[2]), N = Number(process.argv[3]), E = Number(process.argv[4]);
while (m.icount < start && m.status === 'ready') m.run(Math.min(5e6, start - m.icount));
const h = new Map(); let el0 = 0;
for (let i = 0; i < N; i++) { m.run(E); const k = m.curEl + ' ' + (m.pc & ~0xFFn).toString(16); h.set(k, (h.get(k) || 0) + 1); if (m.curEl === 0) { el0++; if (process.env.EL0) console.log('el0', m.icount, m.pc.toString(16), 'sp', m.sp.toString(16), 'lr', m.regs[30].toString(16)); } }
console.log('el0 samples', el0, 'of', N, 'ic', m.icount, 'idleLoopSkips', m.idleLoopSkips);
for (const [k, v] of [...h].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(v, k);
