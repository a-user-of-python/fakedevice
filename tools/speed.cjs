// speed.cjs [icount]: boot fresh and report MIPS per 300M segment, overall MIPS, and a hash of the UART text
// (digits removed) so two cores or builds can be compared for identical behaviour. Uses snap.cjs env (CORE, KJIT, ...).
const S = require('../build/snap.cjs'); const lim = Number(process.argv[2] || 1.2e9);
let u = ''; const m = S.machine(c => { u += String.fromCharCode(c); });
const t = Date.now(); let last = t, li = 0, segs = [];
while (m.icount < lim && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(2e6);
  if (m.icount - li >= 3e8) { const n = Date.now(); segs.push(((m.icount - li) / ((n - last) / 1e3) / 1e6).toFixed(1)); last = n; li = m.icount; }
}
console.log((process.env.KJIT === '1' ? 'jit' : 'interp'), 'MIPS', (m.icount / ((Date.now() - t) / 1e3) / 1e6).toFixed(1), 'segs', segs.join(' '),
  'uart', u.length, require('crypto').createHash('md5').update(u.replace(/\d+/g, '')).digest('hex').slice(0, 12), m.jitStats ? JSON.stringify(m.jitStats) : '');
