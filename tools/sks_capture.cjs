// sks_capture.cjs: fresh boot (CORE=wasm) to the MKB stop; print every sks (EP 8) request record (words of the OOL
// in-buffer as the SEP model logged them) and the console lines around the keystore.
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const lg = m.dev.sep.appLog, cap = Number(process.argv[2] || 2.4e9);
while (m.icount < cap && !/tears in rain|probably lost/.test(uart) && (m.status === 'ready' || m.__hostStopped || m.status === 'wfi')) m.run(2e6);
for (const e of lg.filter(e => e[0] === 'sks-reply')) console.log('REPLY', e.slice(1).join(' '));
for (const e of lg.filter(e => e[0] === 'sks')) console.log('SKS op', e[1], 'param', e[2], 'data', e[3], 'tag', e[4], 'pa', e[5], '\n  ' + e[6]);
console.log(uart.split('\n').filter(l => /SEPKeyStore|MKB|keybag|sks/i.test(l)).join('\n'));
console.log('ic', m.icount, /tears in rain/.test(uart) ? 'MKB stop reached' : 'no MKB stop');
