// Lockstep: emu.js (A) vs the WASM core (B) on the real kernel boot. Both run CHUNK
// instructions at a time and are compared after each chunk (icount, pc, sp, flags, X regs,
// status, exception counts, UART output). On a divergence it reports the chunk; rerun with
// CHUNK=1 START=<icount> to find the exact instruction.   node lockstep_wasm.cjs <limit>
const SN = require('./snap.cjs'); const h = v => v.toString(16);
const lim = Number(process.argv[2] || 50e6), CHUNK = Number(process.env.CHUNK || 100000), START = Number(process.env.START || 0);
let ua = '', ub = '';
process.env.CORE = ''; const A = SN.machine(c => { ua += String.fromCharCode(c); });
process.env.CORE = 'wasm'; const B = SN.machine(c => { ub += String.fromCharCode(c); });
const state = m => [m.icount, h(m.pc), h(m.sp), m.nzcv, m.status, m.exceptions, m.asyncExceptions, m.daif, m.idleSkip, ...[...Array(31).keys()].map(i => h(m.regs[i]))].join(',');
const t0 = Date.now(); let ta = 0, tb = 0;
while (A.icount < lim && A.status === 'ready') {
  const step = A.icount < START ? Math.min(START - A.icount, 1e6) : CHUNK;
  let t = Date.now(); A.run(step); ta += Date.now() - t;
  t = Date.now(); B.run(step); tb += Date.now() - t;
  if (state(A) !== state(B) || ua !== ub) {
    console.log('DIVERGED by icount', A.icount, B.icount);
    const sa = state(A).split(','), sb = state(B).split(',');
    const names = ['icount', 'pc', 'sp', 'nzcv', 'status', 'exc', 'async', 'daif', 'idleSkip', ...[...Array(31).keys()].map(i => 'x' + i)];
    names.forEach((n, i) => { if (sa[i] !== sb[i]) console.log('  ' + n, 'emu', sa[i], 'wasm', sb[i]); });
    if (ua !== ub) console.log('  uart differs: emu', JSON.stringify(ua.slice(-80)), 'wasm', JSON.stringify(ub.slice(-80)));
    process.exit(1);
  }
  if (A.icount % 5e6 < CHUNK) console.log('ok', A.icount, 'emu', (A.icount / ta / 1e3).toFixed(2), 'MIPS', 'wasm', (B.icount / tb / 1e3).toFixed(1), 'MIPS', 'uart', ua.length);
}
console.log('lockstep OK to', A.icount, 'status', A.status, B.status, 'uart bytes', ua.length, 'secs', (Date.now() - t0) / 1000);
