// step_trace_w.cjs <stopIc> <nBack>: fresh boot, run to stopIc - nBack, then single-step logging pc/insn/x0-x12
// for the last nBack instructions executed at EL0 (kernel excursions are summarised).
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const stop = Number(process.argv[2]), back = Number(process.argv[3]);
while (m.icount < stop - back) m.run(Math.min(5e6, stop - back - m.icount));
const u32 = a => { const b = m.peekQuiet(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
const R = n => m.regs[n].toString(16);
while (m.icount < stop) {
  if (m.curEl === 0) console.log(m.icount, m.pc.toString(16), u32(m.pc).toString(16).padStart(8, '0'), 'x0', R(0), 'x8', R(8), 'x9', R(9), 'x10', R(10), 'x11', R(11), 'x19', R(19), 'x20', R(20), 'x21', R(21), 'sp', m.sp.toString(16), 'nzcv', m.nzcv);
  m.run(1);
}
