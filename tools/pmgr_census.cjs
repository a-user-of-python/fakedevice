// pmgr_census.cjs <snap> <toIc> [addrHexFilterLo addrHexFilterHi]: run and list every PMGR register touched
// (address, reads, writes, last value), sorted by address; optionally only a window.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(true);
const p = m.dev.pmgr; const seen = new Map();
const lo = process.argv[4] ? BigInt('0x' + process.argv[4]) : 0n, hi = process.argv[5] ? BigInt('0x' + process.argv[5]) : 1n << 64n;
const r0 = p.read.bind(p), w0 = p.write.bind(p);
const rec = (k, a, v) => { if (a < lo || a >= hi) return; const e = seen.get(a) || { r: 0, w: 0, v: 0n, first: m.icount }; e[k]++; e.v = v; seen.set(a, e); };
p.read = (off, sz) => { const v = r0(off, sz); rec('r', p.base + BigInt(off), v); return v; };
p.write = (off, val, sz) => { rec('w', p.base + BigInt(off), val); return w0(off, val, sz); };
while (m.status === 'ready' && m.icount < Number(process.argv[3])) m.run(1e6);
console.log('ic', m.icount);
for (const [a, e] of [...seen].sort((x, y) => (x[0] < y[0] ? -1 : 1))) console.log(a.toString(16), 'r', e.r, 'w', e.w, 'v', e.v.toString(16), 'first', e.first);
