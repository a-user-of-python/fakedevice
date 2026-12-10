// long_run.cjs <prefix> <maxIc> <every>: cold boot (env as usual) and keep running past the shell prompt; every <every> insns save <prefix>.<ic>.snap
// and print the framebuffer lit-pixel count. Stops on panic. For display work that needs backboardd/SpringBoard (tens of billions of insns).
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs'), fs = require('fs'), B = require('../build/boot.js');
const [prefix, max, every] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4] || 5e9)];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); if (process.env.RESTORE) m.restore(S.load(process.env.RESTORE).snap); let next = (process.env.RESTORE ? Math.ceil(m.icount / every) * every + every : every); const FB = B.FRAMEBUFFER_N104, N = FB.width * FB.height * 4;
const lit = () => { const b = m.readBlock(BigInt(FB.base), N); let n = 0; for (let i = 0; i < N; i += 4) if (b[i] | b[i+1] | b[i+2]) n++; return n; };
while (m.icount < max && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(Number(process.env.SLICE||5e6));
  if (m.icount >= next) { S.save(m, prefix + '.' + next + '.snap', u); console.log('saved', next, 'uart', u.length, 'lit', lit()); next += every; }
  if (/panic\(/.test(u)) { console.log('PANIC at', m.icount, u.slice(u.lastIndexOf('panic(')).slice(0, 300)); break; }
}
fs.writeFileSync(prefix + '.uart.txt', u); console.log('end', m.status, m.icount, 'lit', lit());
