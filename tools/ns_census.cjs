// ns_census.cjs: fresh boot (CORE=wasm) to the MKB stop; per-namespace NVMe command census + EAN/effaceable console lines.
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const cap = Number(process.argv[2] || 2.4e9);
while (m.icount < cap && !/tears in rain/.test(uart) && (m.status === 'ready' || m.__hostStopped || m.status === 'wfi')) m.run(2e6);
const lg = (m.dev.nvme && (m.dev.nvme.log || m.dev.nvme.appLog)) || [];
const c = {}; for (const e of lg) if (e[0] === 'cmd' && e[4] !== 1) { const k = 'sq' + e[1] + ' opc ' + e[2] + ' ns ' + e[4]; c[k] = (c[k] || 0) + 1; if (c[k] < 4) console.log('CMD', e.slice(1).join(' ')); }
console.log(c); console.log('END ic', m.icount, 'status', m.status, 'pc', m.pc.toString(16));
require('fs').writeFileSync('runs/ns-uart.txt', uart); console.log(uart.split('\n').filter(l => /efface|EAN|locker|namespace|nvme.*ns/i.test(l)).join('\n'));
