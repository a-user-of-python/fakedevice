// eff_geom.cjs: JS core. Stop at AppleEffaceableStorage's property publisher (0x…904d1a0 region), then step and log
// each indirect call (blraa) target and its return value x0 — the geometry getters (ops80 +8..+32) and their values.
// usage: eff_geom.cjs <pc> <steps> [snapshot]: boots (JIT) to pc and saves runs/eff.snap, or resumes a snapshot;
// then single-steps (no JIT) logging calls that leave the driver and what they return.
const S = require('../build/snap.cjs'), fs = require('fs');
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const START = BigInt(process.argv[2] || '0xfffffff00904d1c8'), N = Number(process.argv[3] || 4000), SNAP = process.argv[4];
if (SNAP && fs.existsSync(SNAP)) { const s = S.load(SNAP); m.restore(s.snap); }
else {
  m.addBreakpoint(START);
  while (m.status !== 'breakpoint' && m.icount < 2.6e9 && !/tears in rain/.test(uart)) m.run(5e6);
  console.log('stop ic', m.icount, 'pc', m.pc.toString(16), m.status);
  if (m.status !== 'breakpoint') process.exit(1);
  m.clearBreakpoints(); m.resume(); S.save(m, 'runs/eff.snap', uart);
}
m.setJit && m.setJit(false); m.clearBreakpoints(); m.resume();
console.log('x19', m.regs[19].toString(16), 'x20', m.regs[20].toString(16));
const rd = (va, n) => { try { return m.readVirt ? m.readVirt(va, n) : null; } catch (e) { return null; } };
let pendingRet = null;
for (let i = 0; i < N; i++) {
  const pc = m.pc;
  if (pendingRet !== null && pc === pendingRet.ret) { console.log('  ret from', pendingRet.tgt.toString(16), 'x0 =', m.regs[0].toString(16)); pendingRet = null; }
  m.run(1);
  const npc = m.pc;
  if (pendingRet === null && (npc < pc || npc > pc + 4n) && !(npc >= 0xfffffff00904c000n && npc < 0xfffffff009050000n) && pc >= 0xfffffff00904c000n && pc < 0xfffffff009050000n)
    pendingRet = { ret: pc + 4n, tgt: npc };
}
console.log('end pc', m.pc.toString(16));
