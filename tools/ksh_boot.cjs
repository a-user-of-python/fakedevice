// ksh_boot.cjs: the krnl11-sh proof harness (HANDOFF-V5 S1-S3).
// Boots with the shell placed (OVERLAY from tools/author_volumes.py --krnl11-sh) and the 2-module trust cache
// (stock IPSW module byte-identical + shell/out/krnl11.tc), waits for the `krnl11#` prompt on the console,
// then types the acceptance set and keeps the full UART transcript (UARTOUT, default runs/ksh-transcript.txt).
// Until launchd passes MKB_INIT (the keybag frontier, STAGE5-LOG r41) it reports where the boot stopped.
//   CORE=wasm node tools/ksh_boot.cjs [instruction cap]
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
process.env.OVERLAY = process.env.OVERLAY || path.join(root, 'rootfs/volumes-ksh.overlay');
process.env.EXTRA_TC = process.env.EXTRA_TC || path.join(root, 'shell/out/krnl11.tc');
for (const f of [process.env.OVERLAY, process.env.EXTRA_TC]) if (!fs.existsSync(f)) { console.error('missing ' + f + ' (see shell/README.md)'); process.exit(2); }
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const OUT = process.env.UARTOUT || path.join(root, 'runs/ksh-transcript.txt');
const cap = Number(process.argv[2] || 6e9);
const ACCEPT = [
  'type df ps vm_stat mount ls echo',
  '/bin/df', '/bin/ps', '/bin/ps -A', '/usr/bin/vm_stat', '/sbin/mount',
  'ls /nonexistent; echo exit=$?',
  '/bin/ps -Z; echo exit=$?',
  '/bin/ps | cat',
  'echo krnl11 > /private/var/krnl11/persist.txt; cat /private/var/krnl11/persist.txt',
];
if (process.env.KSH_CMDS) ACCEPT.splice(0, ACCEPT.length, ...process.env.KSH_CMDS.split(';;'));   // custom command set
const alive = () => m.status === 'ready' || m.__hostStopped || m.status === 'wfi';
const until = (re, limit) => { while (m.icount < limit && !re.test(uart) && alive()) m.run(2e6); return re.test(uart); };
const save = () => { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, uart); };
if (!until(/krnl11# /, cap)) {
  save();
  const tail = uart.split('\n').slice(-6).join('\n');
  console.log('no prompt by ic ' + m.icount + ' status ' + m.status + ' ' + (m.trapInfo || '') + (/tears in rain/.test(uart) ? ' (boot stopped at MKB_INIT: the keybag frontier)' : '') + '\n--- console tail ---\n' + tail);
  process.exit(1);
}
console.log('PROMPT at ic ' + m.icount);
for (const cmd of ACCEPT) {
  const mark = (uart.match(/krnl11# /g) || []).length;
  m.queueUartRx(cmd + '\r');
  const re = new RegExp('(krnl11# [\\s\\S]*){' + (mark + 1) + '}');
  if (!until(re, m.icount + 5e9)) { console.log('no prompt after: ' + cmd); break; }
}
save(); console.log(uart.slice(uart.indexOf('krnl11# '))); console.log('transcript -> ' + OUT);
