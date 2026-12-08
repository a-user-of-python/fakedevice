// sep_log_w.cjs <toIc>: fresh boot to toIc (stops early at a panic), print the full SEP mailbox log + sepOS app log.
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const to = Number(process.argv[2]);
while (m.icount < to && m.status === 'ready' && !uart.includes('panic(')) m.run(2e6);
const d = m.dev.sep;
console.log('ic', m.icount, 'sep log', d.log.length);
for (const e of d.log) console.log(' ', e.map(x => typeof x === 'bigint' ? '0x' + x.toString(16) : x).join(' '));
console.log('appLog'); for (const e of d.appLog || []) console.log(' ', e.join(' '));
