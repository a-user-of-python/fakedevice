// mtlc_run.cjs <snap> <cmd> <maxic> [ckptPrefix ckptEvery]: restore a shell snapshot, queue <cmd> at the shell, run in 5e7 slices
// (small slices panic), print new UART text as it appears, optionally save snapshots every <ckptEvery> instructions.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1';
const S = require('../build/snap.cjs');
const [file, cmd, maxic, pre, every] = process.argv.slice(2);
let u = ''; const m = S.machine(c => { u += String.fromCharCode(c); });
const s = S.load(file); m.restore(s.snap); u = s.uart || ''; let shown = u.length;
m.queueUartRx(cmd + '\n'); let next = m.icount + Number(every || 0);
while (m.icount < Number(maxic) && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(5e7);
  if (u.length > shown) { process.stdout.write('[ic ' + m.icount + '] ' + u.slice(shown).replace(/\r/g, '') ); shown = u.length; if (!u.endsWith('\n')) console.log(''); }
  if (every && m.icount >= next) { S.save(m, pre + '.' + m.icount + '.snap', u); console.log('saved', m.icount); next += Number(every); }
  if (/panic\(/.test(u.slice(-2000))) { console.log('PANIC'); break; }
}
console.log('end', m.status, m.icount);
