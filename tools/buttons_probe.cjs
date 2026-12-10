// buttons_probe.cjs: boot with the opt-in hardware buttons (BUTTONS=1), run to the shell, then press each button and
// report what the gpio model and AIC saw. Env as for checkpoints.cjs (OVERLAY, EXTRA_TC, GFX_MBOX=1).
process.env.CORE = 'wasm'; process.env.BUTTONS = process.env.BUTTONS ?? '1';
const S = require('../build/snap.cjs'), fs = require('fs');
if (process.env.GFX_IDLECAP) require('../build/boot.js').BUILTIN_PACK.gfxCoproc.idleCap = Number(process.env.GFX_IDLECAP);
if (process.env.GFX_BURST) require('../build/boot.js').BUILTIN_PACK.gfxCoproc.burst = Number(process.env.GFX_BURST);
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const max = Number(process.argv[2] || 6e9);
while (m.icount < max && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(5e6);
  if (u.includes('krnl11#')) break;
  if (/panic\(/.test(u)) { console.log('PANIC at', m.icount, u.slice(u.lastIndexOf('panic(')).slice(0, 400)); break; }
}
console.log('boot end', m.status, m.icount, 'shell:', u.includes('krnl11#'));
const g = m.dev['gpio#0'];
if (!g) { console.log('no gpio model (buttons not enabled)'); process.exit(0); }
const dump = (t) => { console.log(t, 'gpio log entries', g.log.length); for (const e of g.log.slice(-40)) console.log('  ', e[0], '0x' + e[1].toString(16), '0x' + Number(e[3]).toString(16)); };
dump('after boot');
fs.writeFileSync('runs/buttons-boot-uart.txt', u);
const aic = m.dev.aic;
for (const name of (process.argv[3] || 'volup,voldown,ringerab').split(',')) {
  g.log.length = 0; const ev0 = new Map(aic.ev || []);
  console.log('press', name, m.dev.buttons.press(name, true));
  m.run(2e6);
  dump('after ' + name + ' down'); g.log.length = 0;
  m.dev.buttons.press(name, false); m.run(2e6); dump('after ' + name + ' up');
  console.log('aic events', [...(aic.ev || [])].filter(([k, v]) => v !== ev0.get(k)).join(' '));
}
console.log('uart tail:', u.slice(-300));
