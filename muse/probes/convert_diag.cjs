// convert_diag.cjs: restore m13.js.snap in JS machine, run 2e7, show what breaks.
delete process.env.CORE;
const S = require('../build/snap.cjs');
let u = '';
const m = S.machine(c => { u += String.fromCharCode(c); });
const s = S.load(__dirname + '/ckpt/m13.js.snap');
m.restore(s.snap); const u0 = s.uart.length; u = s.uart;
console.log('restored ic', m.icount, 'pc 0x' + m.pc.toString(16), 'curEl', m.curEl, 'daif 0x' + m.daif.toString(16));
m.queueUartRx('echo jsalive\n');
for (let i = 0; i < 10; i++) {
  m.run(2e6);
  console.log('ic', m.icount, 'status', m.status, 'pc 0x' + m.pc.toString(16), 'exc', m.exceptions,
    'lastExc', JSON.stringify(m.lastException, (k, v) => typeof v === 'bigint' ? '0x' + v.toString(16) : v),
    'uart+', u.length - u0);
  if (/panic\(/.test(u.slice(u0))) break;
}
console.log('--- new UART ---\n' + u.slice(u0).slice(0, 3000));
