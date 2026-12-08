// dart_regs_w.cjs <toIc> <devKey>: fresh boot to toIc, print the written registers of a logged MMIO window (e.g. dart-sep#0).
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const to = Number(process.argv[2]), key = process.argv[3] || 'dart-sep#0';
while (m.icount < to && m.status === 'ready' && !uart.includes('sks timeout strike 1')) m.run(2e6);
const d = m.dev[key]; console.log('ic', m.icount, m.status, key, d && d.base.toString(16));
for (const [k, v] of [...(d.regs || new Map())].sort((a, b) => a[0] - b[0])) console.log(' ', Number(k).toString(16), BigInt(v).toString(16));
console.log('log'); for (const e of d.log.slice(0, 200)) console.log(' ', e[0], Number(e[1]).toString(16), e[2], BigInt(e[3]).toString(16));
