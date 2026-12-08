// va_unmap_w.cjs <vaHex> <fromIc> <toIc>: single-step from fromIc and stop at the first instruction after which va is no
// longer readable; print the pc ring and the call chain (x29 walk).
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const va = BigInt('0x' + process.argv[2]), a = Number(process.argv[3]), b = Number(process.argv[4]);
while (m.icount < a) m.run(Math.min(1e6, a - m.icount));
const readable = () => { const s0 = m.exports.krnl_status(); m.readMem(va, 8); const ok = m.exports.krnl_status() === s0; m.exports.krnl_set_status(s0); return ok; };
const ring = [];
while (m.icount < b) {
  ring.push(m.pc.toString(16) + ' x0=' + m.regs[0].toString(16) + ' x1=' + m.regs[1].toString(16) + ' x2=' + m.regs[2].toString(16)); if (ring.length > 24) ring.shift();
  m.run(1);
  if (!readable()) {
    console.log('unmapped after ic', m.icount); console.log(ring.join('\n'));
    let fp = m.regs[29]; const ch = [m.regs[30].toString(16)];
    for (let i = 0; i < 16 && fp; i++) { const b8 = m.peekQuiet(fp, 16); let nfp = 0n, lr = 0n; for (let q = 7; q >= 0; q--) { nfp = (nfp << 8n) | BigInt(b8[q]); lr = (lr << 8n) | BigInt(b8[8 + q]); } ch.push((lr | 0xFFFFFF8000000000n).toString(16)); fp = nfp; }
    console.log('chain', ch.join(' ')); process.exit(0);
  }
}
console.log('still readable at', m.icount);
