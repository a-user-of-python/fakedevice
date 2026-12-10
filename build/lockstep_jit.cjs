// Lockstep: WASM core with the JIT (B) vs the same core interpreting (A), on the real kernel boot.
// Both run CHUNK instructions, then icount, pc, sp, flags, X regs, status and UART are compared.
//   node lockstep_jit.cjs <limit>    (CHUNK=1 START=<icount> to find the exact instruction)
process.env.CORE = 'wasm'; delete process.env.KJIT;
const SN = require('./snap.cjs'); const h = v => v.toString(16);
const lim = Number(process.argv[2] || 50e6), CHUNK = Number(process.env.CHUNK || 100000), START = Number(process.env.START || 0);
let ua = '', ub = '';
const A = SN.machine(c => { ua += String.fromCharCode(c); });
const B = SN.machine(c => { ub += String.fromCharCode(c); });
B.exports.krnl_set_state(15, 1n); if (process.env.KCHAIN === '1') B.exports.krnl_set_state(19, 1n);
const state = m => [m.icount, h(m.pc), h(m.sp), m.nzcv, m.status, m.daif, ...[...Array(31).keys()].map(i => h(m.regs[i]))].join(',');
const names = ['icount', 'pc', 'sp', 'nzcv', 'status', 'daif', ...[...Array(31).keys()].map(i => 'x' + i)];
const t0 = Date.now(); let ta = 0, tb = 0, last = 0;
while (A.icount < lim && A.status === 'ready') {
  const step = A.icount < START ? Math.min(START - A.icount, 1e6) : CHUNK;
  let t = Date.now(); A.run(step); ta += Date.now() - t;
  t = Date.now(); while (B.icount < A.icount && B.status === 'ready') B.run(A.icount - B.icount); tb += Date.now() - t;
  if (state(A) !== state(B) || ua !== ub) {
    console.log('DIVERGED in chunk ending', A.icount, 'B', B.icount, 'prev ok', last);
    const sa = state(A).split(','), sb = state(B).split(',');
    names.forEach((n, i) => { if (sa[i] !== sb[i]) console.log('  ' + n, 'interp', sa[i], 'jit', sb[i]); });
    if (ua !== ub) console.log('  uart differs');
    process.exit(1);
  }
  last = A.icount;
  if (A.icount % 20e6 < step) console.log('ok', A.icount, 'uart', ua.length, 'interp s', ta / 1e3, 'jit s', tb / 1e3, JSON.stringify(B.jitStats));
}
console.log('lockstep OK to', A.icount, 'uart', ua.length, 'secs', (Date.now() - t0) / 1000);
