// bbd_cmd.cjs <snap> <cmd>... : restore a snapshot, type each command at the krnl11# prompt, run until the next prompt
// (or 6e8 insns), print the console output of each. Needs OVERLAY, EXTRA_TC, GFX_MBOX as when the snapshot was made.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs');
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
m.restore(S.load(process.argv[2]).snap);
for (const cmd of process.argv.slice(3)) {
  const from = u.length; m.queueUartRx(cmd + '\n'); const lim = m.icount + Number(process.env.CMD_BUDGET || 3e9);
  while (m.icount < lim && m.status !== 'halted') { m.run(2e6); if (/krnl11# $/.test(u.slice(from)) && u.length - from > cmd.length + 2) break; }
  console.log('$ ' + cmd + '\n' + u.slice(from).slice(0, 6000));
}
