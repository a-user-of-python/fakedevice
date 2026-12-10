// probe8_progress.cjs <snap>: catch the decoder loop twice, 2e8 insns apart; diff the full state struct,
// input cursor and output-buffer fill to prove whether ANY state progresses.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const snapFile = process.argv[2];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const pa = va => BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(BigInt(va))));
const rdq = va => { const p = pa(va); return p === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(p, 8))); };
function catchState(tag) {
  e.krnl_set_bp(0xfffffff00953e50cn);
  const end = m.icount + 8e8; let hit = false;
  while (m.icount < end && !hit && (m.status === 'ready' || m.status === 'wfi')) { m.run(400000); if (e.krnl_bp_hit()) hit = true; }
  if (!hit) { console.log(tag, 'no hit'); return null; }
  const x19 = BigInt.asUintN(64, BigInt(e.krnl_get_x(19)));
  const st = []; for (let i = 0; i < 176; i += 8) st.push(rdq(x19 + BigInt(i)));
  const outbuf = st[0]; let nonzero = 0;
  if (outbuf) { for (let i = 0; i < 65536; i += 8) { const q = rdq(outbuf + BigInt(i)); if (q !== null && q !== 0n) nonzero++; } }
  e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);
  console.log(tag, 'ic', m.icount, 'x19', hx(x19), 'outbuf nonzero qwords', nonzero, '/8192');
  return { x19, st, nonzero };
}
m.queueUartRx('gputest\n');
const A = catchState('A');
S.runTo(m, m.icount + 2e8);
const B = catchState('B');
if (A && B) { for (let i = 0; i < A.st.length; i++) { if (A.st[i] !== B.st[i]) console.log('state+0x' + (i * 8).toString(16), A.st[i] === null ? '??' : hx(A.st[i]), '->', B.st[i] === null ? '??' : hx(B.st[i])); } console.log('identical x19:', A.x19 === B.x19); }
