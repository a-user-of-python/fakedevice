// resume_to_shell.cjs <inSnap> <outPrefix> [max]: restore a checkpoint and run to the krnl11# prompt,
// saving <outPrefix>.<ic>.snap every 2.5e8 insns and <outPrefix>.shell.snap at the prompt.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const [inSnap, prefix, max] = [process.argv[2], process.argv[3], Number(process.argv[4] || 6e9)];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(inSnap); m.restore(s.snap); u = s.uart;
console.log('resumed at ic', m.icount, 'uart', u.length);
let next = Math.floor(m.icount / 2.5e8) * 2.5e8 + 2.5e8;
while (m.icount < max && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(5e6);
  if (m.icount >= next) { S.save(m, prefix + '.' + next + '.snap', u); console.log('saved', next, 'uart', u.length); next += 2.5e8; }
  if (u.includes('krnl11#')) { S.save(m, prefix + '.shell.snap', u); console.log('shell at', m.icount); break; }
  if (/panic\(/.test(u.slice(-3000))) { console.log('PANIC at', m.icount, u.slice(u.lastIndexOf('panic(')).slice(0, 300)); break; }
}
fs.writeFileSync(prefix + '.uart.txt', u);
console.log('end', m.status, m.icount);
