// syscall_census.cjs <snap> <nInsns>: interpret nInsns, recording each EL0 'svc #0x80' (BSD x16>0, Mach trap x16<0)
// with caller lr and x0..x2; prints counts per (number, lr) and the last few calls with args.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(false);
const N = Number(process.argv[3]); const cnt = new Map(); const last = [];
for (let i = 0; i < N && m.status === 'ready'; i++) {
  if (m.curEl === 0) {
    let w; try { w = m.readMem(m.pc, 4); } catch (e) { w = 0n; }
    if (w === 0xD4001001n) {
      const x16 = BigInt.asIntN(64, m.regs[16]); const k = x16 + ' lr ' + m.regs[30].toString(16);
      cnt.set(k, (cnt.get(k) || 0) + 1); last.push([m.icount, x16, m.regs[0].toString(16), m.regs[1].toString(16), m.regs[2].toString(16)]); if (last.length > 30) last.shift();
    }
  }
  m.run(1);
}
console.log('ic', m.icount); for (const [k, v] of [...cnt].sort((a, b) => b[1] - a[1])) console.log(v, k);
for (const l of last) console.log(' ', l.join(' '));
