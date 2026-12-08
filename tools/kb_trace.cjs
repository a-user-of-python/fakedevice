// kb_trace.cjs: boot (JS core, JIT) until the SEP model has answered the load-bag request (sks op 5), save
// runs/kb.snap, then single-step and report the first pc where a register holds an error value (default
// 0xe00002bc), with the last 64 distinct-call pcs before it. usage: kb_trace.cjs [steps] [errhex]
const S = require('../build/snap.cjs'), fs = require('fs');
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const N = Number(process.argv[2] || 3e6), ERR = BigInt('0x' + (process.argv[3] || 'e00002bc'));
if (fs.existsSync('runs/kb.snap')) m.restore(S.load('runs/kb.snap').snap);
else {
  const done = () => m.dev.sep.appLog.some(e => e[0] === 'sks-reply' && e[1] === 5);
  while (!done() && m.icount < 2.6e9 && !/probably lost|tears in rain/.test(uart)) m.run(2e5);
  console.log('stop ic', m.icount, 'pc', m.pc.toString(16), done());
  S.save(m, 'runs/kb.snap', uart);
}
m.setJit && m.setJit(false); m.clearBreakpoints && m.clearBreakpoints();
const hist = [];
for (let i = 0; i < N; i++) {
  const pc = m.pc; m.run(1);
  if (m.pc < pc || m.pc > pc + 4n) { hist.push(pc.toString(16) + '->' + m.pc.toString(16)); if (hist.length > 64) hist.shift(); }
  for (let r = 0; r < 31; r++) if ((m.regs[r] & 0xFFFFFFFFn) === ERR) {
    console.log('step', i, 'pc', m.pc.toString(16), 'x' + r, 'after', pc.toString(16)); console.log(hist.join('\n')); process.exit(0);
  }
}
console.log('not seen in', N, 'steps; pc', m.pc.toString(16));
