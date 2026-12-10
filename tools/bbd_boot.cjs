// bbd_boot.cjs [icount]: boot (kb overlay, GFX_MBOX=1) well past the shell prompt and save the full UART log for
// userland analysis (backboardd/SpringBoard respawns). Needs OVERLAY and EXTRA_TC. Writes runs/bbd/uart.log and a snapshot.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1';
const S = require('../build/snap.cjs'), fs = require('fs');
const lim = Number(process.argv[2] || 9e9); let u = '';
const m = S.machine(c => u += String.fromCharCode(c));
let next = 1e9;
while (m.icount < lim && (m.status === 'ready' || m.status === 'wfi')) { m.run(5e6); if (m.icount > next) { next += 1e9; console.log('ic', m.icount, 'uart', u.length); }
  if (/panic\(/.test(u)) { console.log('PANIC at', m.icount); break; } }
fs.writeFileSync(__dirname + '/../runs/bbd/uart.log', u); S.save(m, __dirname + '/../runs/bbd/end.snap', u);
console.log('end', m.icount, m.status, 'uart', u.length);
