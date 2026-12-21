// gfx_pairing.cjs <snap> <toIc>: check that the jobs agx_draw.js draws are the jobs the firmware starts. Compares, in order, the tiler buffer address in each job's
// record (vertex +0x60, 3D +0x158) with the one the firmware programs when it starts a job (sgx +0x10108 / +0x16060). Exits 1 on any difference, or when nothing was compared.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1'; process.env.GFX_DRAW = '1';
const S = require('../build/snap.cjs'), m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap);
const g = m.dev.gfxCpu, d = g.draw, h = g.hwJobs, sgx = g.hw.blocks[2], MASK = 0xffffffffffn, hx = v => v === undefined ? '-' : v.toString(16);
const KINDS = { ta: { fn: 'vertex', field: 0x60n, reg: 0x10108 }, '3d': { fn: 'draw', field: 0x158n, reg: 0x16060 } };
const drawn = { ta: [], '3d': [] }, started = { ta: [], '3d': [] }, recs = { ta: [], '3d': [] };
const kick = g.hw.onKick; g.hw.onKick = (k, s) => { started[k].push(BigInt(sgx.get(KINDS[k].reg)) & MASK); kick(k, s); };
const rd = va => { const p = d.fwPa(va); return p === null ? undefined : BigInt(m.readPhys(p, 8)) & MASK; };
for (const [k, { fn, field }] of Object.entries(KINDS)) {
  const f = d[fn]; d[fn] = (j, force) => { if (!force) { recs[k].push(j.rec); drawn[k].push(rd(j.rec + field)); } return f(j, force); };
}
// jobs drawn before the snapshot whose start is still to come: their starts are seen here without a matching draw, so skip that many
const lead = { ta: d.taJobs - h.kicks.ta, '3d': d.jobs - h.kicks['3d'] };
while (m.icount < Number(process.argv[3])) m.run(8e6);
let bad = 0, total = 0;
for (const k of ['ta', '3d']) {
  const a = drawn[k], b = started[k].slice(lead[k]), n = Math.min(a.length, b.length); let diff = 0;
  for (let i = 0; i < n; i++) if (a[i] !== b[i] && diff++ < 5) console.log(k, 'job', i + 1, 'record', hx(recs[k][i]), 'drawn', hx(a[i]), 'started', hx(b[i]));
  console.log(k, 'jobs compared', n, 'different', diff, `(drawn ${a.length}, started ${b.length}, in flight at load ${lead[k]}, distinct records ${new Set(recs[k]).size}, distinct buffers ${new Set(b).size})`);
  bad += diff; total += n;
}
console.log(JSON.stringify({ taJobs: d.taJobs, taFailed: d.taFailed, jobs: d.jobs, drawn: d.drawn, failed: d.failed, waitingGeometry: d.geometry.size, waiting3d: d.pending.size, kicks: h.kicks, done: h.done, stuck: h.stuck }));
process.exitCode = bad || !total ? 1 : 0;
