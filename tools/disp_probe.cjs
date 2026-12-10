// disp_probe.cjs <snap> <cmd> <budgetIc> <outPrefix>: restore a snapshot, type <cmd> at the krnl11# prompt, run <budgetIc>
// instructions, and every 5e8 insns report the framebuffer (PA 0x900000000, 828x1792 xRGB): lit pixel count + a PPM dump.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs'), fs = require('fs'), B = require('../build/boot.js');
const [file, cmd, budget, out] = process.argv.slice(2);
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); m.restore(S.load(file).snap);
const FB = B.FRAMEBUFFER_N104, N = FB.width * FB.height * 4;
function fbStat(tag) {
  const b = m.peekQuiet(BigInt(FB.base), N); let lit = 0; const cols = new Map();
  for (let i = 0; i < N; i += 4) { const v = b[i] | b[i+1] << 8 | b[i+2] << 16; if (v) { lit++; if (cols.size < 8) cols.set(v, 1); } }
  console.log('ic', m.icount, tag, 'lit', lit, 'of', FB.width * FB.height, 'colors', [...cols.keys()].map(x => x.toString(16)).join(','));
  if (out && lit) { const p = Buffer.alloc(FB.width * FB.height * 3); for (let i = 0, j = 0; i < N; i += 4) { p[j++] = b[i+2]; p[j++] = b[i+1]; p[j++] = b[i]; }
    fs.writeFileSync(out + '.' + tag + '.ppm', Buffer.concat([Buffer.from(`P6 ${FB.width} ${FB.height} 255\n`), p])); }
}
const from = u.length; if (cmd) m.queueUartRx(cmd + '\n'); const end = m.icount + Number(budget); let next = m.icount;
while (m.icount < end && m.status !== 'halted') { m.run(2e6); if (m.icount >= next) { fbStat(String(Math.round(m.icount / 1e8))); next += 5e8; } }
console.log(u.slice(from).slice(-1500)); if (process.env.SAVE) { S.save(m, process.env.SAVE, u); console.log('saved', process.env.SAVE, m.icount); }
