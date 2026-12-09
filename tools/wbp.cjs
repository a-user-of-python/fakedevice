// wbp.cjs <pcHex> [hitN=1] [maxIc]: wasm core, fresh boot; stop at the Nth arrival at pc and dump x0..x30, sp, icount.
// Uses snap.cjs env (OVERLAY, EXTRA_TC). The core halts before executing pc (krnl_set_bp).
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const pc = BigInt('0x' + process.argv[2].replace(/^0x/, '')), want = Number(process.argv[3] || 1), max = Number(process.argv[4] || 8e9);
const e = m.exports; e.krnl_set_bp(pc); let hits = 0;
while (m.icount < max) {
  m.run(2e6);
  if (e.krnl_bp_hit()) {
    if (++hits >= want) break;
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); e.krnl_set_bp(pc); continue;   // step over, re-arm
  }
  if (!(m.status === 'ready' || m.status === 'wfi')) { console.log('stopped', m.status); break; }
}
const h = v => BigInt.asUintN(64, BigInt(v)).toString(16);
console.log('hit', hits, 'ic', m.icount, 'pc', h(m.pc), 'sp', h(e.krnl_get_sp()));
for (let i = 0; i < 31; i++) process.stdout.write('x' + i + '=' + h(e.krnl_get_x(i)) + (i % 4 === 3 ? '\n' : ' '));
// DUMP=x0:0x80 (register or hex VA : bytes): print words at that address.
if (process.env.DUMP) for (const spec of process.env.DUMP.split(',')) {
  const [w, n] = spec.split(':'); const va = /^x\d+$/.test(w) ? BigInt.asUintN(64, BigInt(e.krnl_get_x(Number(w.slice(1))))) : BigInt('0x' + w);
  const out = [];
  for (let o = 0n; o < BigInt(Number(n || 64)); o += 8n) { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(va + o))); out.push('+' + o.toString(16) + '=' + (pa === (1n << 64n) - 1n ? '??' : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))).toString(16))); }
  console.log('\n' + w + ' @' + va.toString(16) + ': ' + out.join(' '));
}
console.log('\nuart tail:', uart.split('\n').slice(-3).join(' | '));
module.exports = { m };
// BT=1: walk the x29 frame chain (PAC bits stripped) and print return addresses.
if (process.env.BT) {
  const rd = va => { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(va))); return pa === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))); };
  let fp = BigInt.asUintN(64, BigInt(e.krnl_get_x(29))); const bt = [];
  for (let i = 0; i < 24 && fp; i++) { const nfp = rd(fp), lr = rd(fp + 8n); if (nfp === null || lr === null) break; bt.push((lr | 0xFFFFFF8000000000n).toString(16)); fp = nfp; }
  console.log('bt', bt.join(' '));
}
