// eff_vals.cjs <snap>: resume at the geometry publisher; print x0 after each geometry getter call.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2] || 'runs/eff.snap').snap);
const after = { 'fffffff0091c93a4': 'unitSize (provider+8)', 'fffffff0091c955c': 'copySize (provider+16)' };
for (const a of Object.keys(after)) m.addBreakpoint(BigInt('0x' + a));
for (let hits = 0; hits < 6 && m.icount < 9e8; ) {
  m.run(1e6);
  if (m.status === 'breakpoint') { const k = m.pc.toString(16); console.log(after[k] || k, '=', m.regs[0].toString(16)); hits++; }
}
