// runA.cjs: scratch Run-A harness (local only). Same boot as tools/ksh_boot.cjs
// (kb overlay + shell trust cache, plain JS interpreter via build/snap.cjs) but
// flushes the UART to runs/runA.uart.txt as it grows and logs icount progress,
// so evidence survives a host restart. After the prompt it types the same
// acceptance set as ksh_boot.cjs.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
process.env.OVERLAY = process.env.OVERLAY || path.join(root, 'rootfs/volumes-kb.overlay');
process.env.EXTRA_TC = process.env.EXTRA_TC || path.join(root, 'shell/out/krnl11.tc');
const S = require('../build/snap.cjs');
let uart = '';
const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const OUT = path.join(root, 'runs/runA.uart.txt');
const save = () => fs.writeFileSync(OUT, uart);
const alive = () => m.status === 'ready' || m.__hostStopped || m.status === 'wfi';
const t0 = Date.now();
function until(re, limit) {
  while (m.icount < limit && !re.test(uart) && alive()) {
    m.run(2e7); save();
    console.log('ic', m.icount, 'uart', uart.length, 'status', m.status,
      ((m.icount / ((Date.now() - t0) / 1000)) / 1e6).toFixed(2) + ' MIPS');
  }
  return re.test(uart);
}
const cap = Number(process.argv[2] || 6e9);
if (!until(/krnl11# /, cap)) {
  save();
  console.log('NO PROMPT by ic ' + m.icount + ' status ' + m.status + ' ' + (m.trapInfo || ''));
  console.log('--- console tail\n' + uart.split('\n').slice(-8).join('\n'));
  process.exit(1);
}
console.log('PROMPT at ic ' + m.icount);
const ACCEPT = [
  'type df ps vm_stat mount ls echo',
  '/bin/df', '/bin/ps', '/bin/ps -A', '/usr/bin/vm_stat', '/sbin/mount',
  'ls /nonexistent; echo exit=$?',
  '/bin/ps -Z; echo exit=$?',
  '/bin/ps | cat',
  'echo krnl11 > /private/var/krnl11/persist.txt; cat /private/var/krnl11/persist.txt',
];
for (const cmd of ACCEPT) {
  const mark = (uart.match(/krnl11# /g) || []).length;
  m.queueUartRx(cmd + '\r');
  const re = new RegExp('(krnl11# [\\s\\S]*){' + (mark + 1) + '}');
  if (!until(re, m.icount + 5e9)) { console.log('no prompt after: ' + cmd); break; }
}
save();
fs.writeFileSync(path.join(root, 'runs/ksh-transcript.txt'), uart);
console.log('DONE ic ' + m.icount + ' status ' + m.status);
console.log('panic present: ' + /panic/.test(uart) + ', microPPL present: ' + /microPPL/.test(uart));
