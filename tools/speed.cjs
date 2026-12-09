// speed.cjs [icount]: boot fresh and report MIPS per 300M segment, overall MIPS (wall clock and per CPU second, which
// host steal time does not distort), and a hash of the UART text (digits removed) so two cores or builds can be compared
// for identical behaviour. Uses snap.cjs env (CORE, KJIT, ...).
const S = require('../build/snap.cjs'); const lim = Number(process.argv[2] || 1.2e9);
let u = ''; const m = S.machine(c => { u += String.fromCharCode(c); });
const cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1e6; };
const t = Date.now(), c0 = cpu(); let last = t, lc = c0, li = 0, segs = [], csegs = [];
while (m.icount < lim && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(2e6);
  if (m.icount - li >= 3e8) { const n = Date.now(), c = cpu(); segs.push(((m.icount - li) / ((n - last) / 1e3) / 1e6).toFixed(1)); csegs.push(((m.icount - li) / (c - lc) / 1e6).toFixed(1)); last = n; lc = c; li = m.icount; }
}
console.log((process.env.KJIT === '1' ? 'jit' : 'interp'), 'MIPS', (m.icount / ((Date.now() - t) / 1e3) / 1e6).toFixed(1), 'segs', segs.join(' '),
  '| cpu MIPS', (m.icount / (cpu() - c0) / 1e6).toFixed(1), 'segs', csegs.join(' '),
  '| uart', u.length, require('crypto').createHash('md5').update(u.replace(/\d+/g, '')).digest('hex').slice(0, 12), m.jitStats ? JSON.stringify(m.jitStats) : '');
