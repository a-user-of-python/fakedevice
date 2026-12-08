// va_watch_w.cjs <vaHex> <endIc> <step>: fresh boot; every step instructions report whether va is readable (and its first 8 bytes).
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const va = BigInt('0x' + process.argv[2]), end = Number(process.argv[3]), st = Number(process.argv[4]);
let prev = '';
while (m.icount < end && m.status === 'ready') {
  m.run(st);
  const s0 = m.exports.krnl_status(); let ok = true, v = 0n;
  try { v = m.readMem(va, 8); if (m.exports.krnl_status() !== s0) ok = false; } catch (e) { ok = false; }
  m.exports.krnl_set_status(s0);
  const t = ok ? 'mapped ' + v.toString(16) : 'unmapped';
  if (t !== prev) { console.log('ic', m.icount, 'el', m.curEl, t); prev = t; }
}
