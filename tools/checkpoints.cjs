// checkpoints.cjs <prefix> <every> <max>: boot (env as usual) and save a snapshot every <every> instructions, plus one
// at the shell prompt (krnl11#). Snapshots: <prefix>.<icount>.snap (+ <prefix>.shell.snap). Progress on stdout.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const [prefix, every, max] = [process.argv[2], Number(process.argv[3] || 5e8), Number(process.argv[4] || 6e9)];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); let next = every;
while (m.icount < max && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(Number(process.env.SLICE || 5e6));
  if (m.icount >= next) { S.save(m, prefix + '.' + next + '.snap', u); console.log('saved', next, 'uart', u.length); next += every; }
  if (u.includes('krnl11#')) { S.save(m, prefix + '.shell.snap', u); console.log('shell at', m.icount); break; }
  if (/panic\(/.test(u)) { console.log('PANIC at', m.icount, u.slice(u.lastIndexOf('panic(')).slice(0, 300)); break; }
}
fs.writeFileSync(prefix + '.uart.txt', u); console.log('end', m.status, m.icount);
