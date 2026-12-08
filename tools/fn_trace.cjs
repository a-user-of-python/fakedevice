// fn_trace.cjs <snap> <entryHex> <maxIc> [nSteps] [fieldsReg:off,off..]: break at a function entry (JIT), then single-step
// with the interpreter for nSteps, printing the PCs executed within the function (+-0x1000) and branch decisions.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(true);
const d = m.dev.sep; if (d && d.q.length && (d.q[0][0] >> 52n) === 1n) { d.q.shift(); d.afterRestore(); }
const entry = BigInt('0x' + process.argv[3]); m.addBreakpoint(entry);
while (m.status === 'ready' && m.icount < Number(process.argv[4])) m.run(5e6);
if (m.status !== 'breakpoint') { console.log('not hit', m.icount); process.exit(); }
const x0 = m.regs[0]; console.log('hit ic', m.icount, 'x0', x0.toString(16), 'x1', m.regs[1].toString(16), 'lr', (m.regs[30] | 0xFFFFFF8000000000n).toString(16));
const fl = (process.argv[6] || '').split(',').filter(Boolean);
if (fl.length) console.log('fields', fl.map(o => `+${o}=${m.readMem(x0 + BigInt(o), 4).toString(16)}`).join(' '));
m.setJit(false); m.removeBreakpoint && m.removeBreakpoint(entry);
const N = Number(process.argv[5] || 3000); const path = []; let last = null;
for (let i = 0; i < N && m.status !== 'halted'; i++) {
  const pc = m.pc; m.run(1); if (m.status === 'breakpoint') m.status = 'ready';
  if (pc >= entry && pc < entry + 0x1000n) { if (last !== null && pc !== last + 4n) path.push('->' + pc.toString(16).slice(-5)); last = pc; }
}
console.log(path.join(' '));
