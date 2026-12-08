// pc_stop_w.cjs <pcHex> [skipHits]: fresh boot; once the SEP has seen an sks request, single-step until pc == target; print regs.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const T = BigInt('0x' + process.argv[2]); let skip = Number(process.argv[3] || 0);
const lg = m.dev.sep.appLog;
while (m.status === 'ready' && !lg.some(e => e[0] === 'sks')) m.run(2e5);
for (let i = 0; i < 3e7 && m.status === 'ready'; i++) {
  if (m.pc === T) { if (skip-- <= 0) break; }
  m.run(1);
}
console.log('ic', m.icount, 'pc', m.pc.toString(16));
for (let r = 0; r < 31; r++) console.log('x' + r, m.regs[r].toString(16));
