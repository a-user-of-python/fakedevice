// dev_log.cjs <device key> <icount> [stopAtUartRegex]: boot, run to icount (or until the regex appears on the UART),
// then print the device window's access log (last 300) with per-offset summary. Uses snap.cjs env (OVERLAY, EXTRA_TC, CORE).
const S = require('../build/snap.cjs');
const [key, ic, re] = process.argv.slice(2);
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const rx = re ? new RegExp(re) : null;
while (m.icount < Number(ic) && (m.status === 'ready' || m.status === 'wfi') && !(rx && rx.test(uart))) m.run(2e6);
const d = m.dev[key]; if (!d) { console.log('no device', key, Object.keys(m.dev).join(' ')); process.exit(1); }
const h = x => typeof x === 'bigint' ? x.toString(16) : x;
const counts = new Map(); for (const e of d.log) { const k = e[0] + ' +0x' + e[1].toString(16); counts.set(k, (counts.get(k) || 0) + 1); }
console.log('--- uart tail ---\n' + uart.split('\n').slice(-14).join('\n') + '\n---');
if (process.env.UARTOUT) require('fs').writeFileSync(process.env.UARTOUT, uart);
console.log('ic', m.icount, 'log', d.log.length); console.log([...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(e => e.join('×')).join('  '));
console.log(d.log.slice(-300).map(e => e[0] + ' +0x' + e[1].toString(16) + '=' + h(e[3])).join('\n'));
