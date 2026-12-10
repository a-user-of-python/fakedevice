// probe4_bp.cjs <snap> <pcHex> [maxHits]: restore shell snap, breakpoint a kernel pc, type gputest,
// log regs + fp backtrace for the first hits (is the decoder called repeatedly with the same args?).
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const [snapFile, pcHex, maxHits] = [process.argv[2], process.argv[3], Number(process.argv[4] || 6)];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const rd = va => { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(va))); return pa === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))); };
const bt = () => { let fp = BigInt.asUintN(64, BigInt(e.krnl_get_x(29))); const out = []; for (let i = 0; i < 18 && fp; i++) { const n = rd(fp), lr = rd(fp + 8n); if (n === null || lr === null) break; out.push(lr.toString(16)); fp = n; } return out.join(' '); };
const BP = BigInt('0x' + pcHex.replace(/^0x/, ''));
m.queueUartRx('gputest\n');
let hits = 0; const end = m.icount + 8e8;
e.krnl_set_bp(BP);
while (m.icount < end && hits < maxHits && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(400000);
  if (e.krnl_bp_hit()) {
    hits++;
    console.log('hit', hits, 'ic', m.icount, 'x0..7', [...Array(8).keys()].map(i => hx(e.krnl_get_x(i))).join(' '));
    console.log('  bt', bt());
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); e.krnl_set_bp(BP);
  }
  if (u.includes('gt: done')) break;
}
console.log('hits', hits, 'uart tail:', JSON.stringify(u.slice(-60)));
