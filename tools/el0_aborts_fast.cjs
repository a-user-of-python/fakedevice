// el0_aborts_fast.cjs: fresh boot; after each small chunk sample ESR_EL1/ELR_EL1/FAR_EL1 and log user-mode aborts
// (EC 0x20 instruction abort, 0x24 data abort from EL0, 0x22 pc alignment, 0x0e illegal state) — cheap enough to run
// across a whole boot. usage: el0_aborts_fast.cjs [cap] [startIc]
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const cap = Number(process.argv[2] || 3.1e9), start = Number(process.argv[3] || 2.2e9);
while (m.icount < start) m.run(2e6);
let last = '';
while (m.icount < cap && !uart.includes('panic(')) {
  m.run(2e4);
  const esr = m.sysregs.get('3,0,5,2,0') || 0n, ec = Number(esr >> 26n) & 0x3f;
  if (ec === 0x20 || ec === 0x24 || ec === 0x22 || ec === 0x0e || ec === 0x00) {
    const elr = m.sysregs.get('3,0,4,0,1') || 0n, far = m.sysregs.get('3,0,6,0,0') || 0n;
    const k = esr + ':' + elr + ':' + far;
    if (k !== last) { last = k; console.log('ic', m.icount, 'EC', ec.toString(16), 'ISS', (esr & 0x1FFFFFFn).toString(16), 'ELR', elr.toString(16), 'FAR', far.toString(16)); }
  }
}
console.log('end ic', m.icount, uart.includes('panic(') ? 'panic' : '');
