// gfx_stampcheck.cjs <snap> <toIc>: run on and check who writes a GPU job's completion values. For every 3D job drawn, find its JobMeta {stamp VA, fw stamp VA, value, slot} in the
// job record (+0x888 on this firmware) and print both stamps right after drawing (before the hardware event is handled) and again two slices later. Nothing in build/ writes them:
// the hardware model only sets status registers, so a stamp that reaches the job's value was written by the firmware.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1'; process.env.GFX_DRAW = '1'; process.env.GFX_HWJOB = '1';
const S = require('../build/snap.cjs'); const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap);
const g = m.dev.gfxCpu, d = g.draw, rd = (va, n) => { const p = d.fwPa(va); return p === null ? null : BigInt(m.readPhys(p, n)); };
let drawn = d.drawn; const jobs = [];
while (m.icount < Number(process.argv[3])) {
  m.run(8e6);
  for (const j of jobs) if (++j.age === 3) console.log(`job value 0x${j.val.toString(16)}: stamp 0x${j.s0.toString(16)} -> 0x${rd(j.a, 4).toString(16)}, fw stamp 0x${j.f0.toString(16)} -> 0x${rd(j.b, 4).toString(16)}  ${rd(j.a, 4) === j.val && rd(j.b, 4) === j.val ? 'REACHED' : 'not reached'}`);
  if (d.drawn > drawn) { drawn = d.drawn; const r = d.last.rec, a = rd(r + 0x888n, 8), b = rd(r + 0x890n, 8), val = rd(r + 0x898n, 4); jobs.push({ a, b, val, age: 0, s0: rd(a, 4), f0: rd(b, 4) }); }
}
console.log(JSON.stringify({ kicks: g.hwJobs.kicks, done: g.hwJobs.done, stuck: g.hwJobs.stuck }));
