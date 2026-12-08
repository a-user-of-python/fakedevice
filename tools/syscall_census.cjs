// syscall_census.cjs <snap> <nInsns> [env START=ic]: interpret nInsns, recording each EL0 'svc #0x80' (BSD x16>0, Mach trap x16<0)
// with caller lr (instruction fetched with peekQuiet so the probe never faults the guest) and x0..x2; prints counts per (number, lr) and the last few calls with args.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap);
if (process.env.START) { m.setJit(true); while (m.icount < Number(process.env.START)) m.run(5e6); }   // fast run-up (JIT), then interpret
m.setJit(false);
const N = Number(process.argv[3]); const cnt = new Map(); const last = [];
for (let i = 0; i < N && m.status !== 'halted' && m.status !== 'undefined'; i++) {
  if (m.curEl === 0) {
    const b = m.peekQuiet(m.pc, 4); const w = BigInt((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0);
    if (w === 0xD4001001n) {
      const x16 = BigInt.asIntN(64, m.regs[16]); const k = x16 + ' lr ' + m.regs[30].toString(16);
      cnt.set(k, (cnt.get(k) || 0) + 1); last.push([m.icount, x16, m.regs[0].toString(16), m.regs[1].toString(16), m.regs[2].toString(16)]); if (last.length > 30) last.shift();
    }
  }
  m.run(1);
}
console.log('ic', m.icount); for (const [k, v] of [...cnt].sort((a, b) => b[1] - a[1])) console.log(v, k);
for (const l of last) console.log(' ', l.join(' '));
