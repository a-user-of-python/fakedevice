// probe3_paired.cjs <snap>: paired histograms -- idle shell vs after `gputest` -- plus userspace backtrace
// capture when a userspace pc repeats, to separate background noise from the gputest thread's own loop.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const snapFile = process.argv[2];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const rd = va => { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(BigInt(va)))); return pa === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))); };
function histogram(n, tag, captureUserBt) {
  const hist = new Map(); const bts = new Map();
  for (let i = 0; i < n; i++) {
    m.run(1500); const pc = hx(m.pc); const c = hist.get(pc) || 0; hist.set(pc, c + 1);
    if (captureUserBt && BigInt('0x' + pc) < 0x100000000000n && c >= 2 && !bts.has(pc)) {
      let fp = BigInt.asUintN(64, BigInt(e.krnl_get_x(29))); const frames = [pc, hx(e.krnl_get_x(30))];
      for (let d = 0; d < 24 && fp; d++) { const nn = rd(fp), lr = rd(fp + 8n); if (nn === null || lr === null) break; frames.push(lr.toString(16)); fp = nn; }
      bts.set(pc, frames);
    }
    if (u.includes('gt: done')) break;
  }
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  console.log('--- ' + tag + ' top pcs ---'); for (const [pc, cnt] of top) console.log(pc, 'x' + cnt);
  for (const [pc, fr] of bts) console.log('--- user bt @' + pc + ' ---\n' + fr.join('\n'));
  return hist;
}
S.runTo(m, m.icount + 5e7);
histogram(2000, 'IDLE (no input)', false);
m.queueUartRx('gputest\n');
S.runTo(m, m.icount + 1.5e8);
console.log('uart tail:', JSON.stringify(u.slice(-40)));
histogram(4000, 'GPUTEST hang', true);
