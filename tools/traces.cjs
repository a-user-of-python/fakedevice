// traces.cjs <from-insns> <to-insns>: boot (CORE=wasm, interpreter, needs the prof build), diff the block-edge profile
// between the two icounts, build traces over the hottest edges and report coverage and expected run length.
//   KRNL_WASM=../wasm/target-prof/wasm32-unknown-unknown/release/krnl_core.wasm node traces.cjs 1.5e9 2.5e9
process.env.CORE = 'wasm';
process.env.KRNL_WASM = process.env.KRNL_WASM || __dirname + '/../wasm/target-prof/wasm32-unknown-unknown/release/krnl_core.wasm';
const S = require('../build/snap.cjs');
const [A, B] = [Number(process.argv[2] || 1.5e9), Number(process.argv[3] || 2.5e9)];
const m = S.machine(() => {}); const e = m.exports;
function dump() { const n = e.krnl_prof_edges(), p = Number(e.krnl_prof_edges_ptr()); const a = new BigUint64Array(e.memory.buffer.slice(p, p + 8 * n)); const mp = new Map();
  for (let i = 0; i < n; i += 4) mp.set(a[i] + ',' + a[i + 1], [Number(a[i + 2]), Number(a[i + 3]), a[i], a[i + 1]]); return mp; }
while (m.icount < A) m.run(1e7); const d0 = dump();
while (m.icount < B) m.run(1e7); const d1 = dump();
const succ = new Map(), blen = new Map(); let total = 0;
for (const [k, v] of d1) { const c = v[0] - (d0.get(k) ? d0.get(k)[0] : 0); if (c <= 0) continue; const [from, to] = [v[2], v[3]];
  if (!succ.has(from)) succ.set(from, []); succ.get(from).push([to, c]); blen.set(from, v[1]); total += c * v[1]; }
const w = new Map(); for (const [f, l] of succ) w.set(f, l.reduce((s, x) => s + x[1], 0) * blen.get(f));
const order = [...w].sort((a, b) => b[1] - a[1]); const used = new Set(); const traces = [];
for (const [h] of order) { if (used.has(h)) continue; const t = [h]; used.add(h); let cur = h, ins = blen.get(h);
  while (ins < 256) { const l = succ.get(cur); if (!l) break; const tot = l.reduce((s, x) => s + x[1], 0); const best = l.reduce((x, y) => y[1] > x[1] ? y : x);
    if (best[1] / tot < 0.7 || used.has(best[0]) || !blen.has(best[0])) break; cur = best[0]; t.push(cur); used.add(cur); ins += blen.get(cur); }
  traces.push(t); }
const inTrace = new Map(); traces.forEach((t, i) => t.forEach((b, j) => inTrace.set(b, [i, j])));
console.log('window', A, '->', B, 'instructions', total.toExponential(2), 'blocks', w.size, 'avg block len', (total / [...succ.values()].reduce((s, l) => s + l.reduce((q, x) => q + x[1], 0), 0)).toFixed(2));
for (const K of [100, 1000, 5000, 20000, 100000]) {
  const keep = new Set(traces.slice(0, K).flat()); let cov = 0, exits = 0, entries = 0;
  for (const b of keep) { const l = succ.get(b) || []; for (const [to, c] of l) { cov += c * blen.get(b); const it = inTrace.get(b), jt = inTrace.get(to);
      const internal = jt && it[0] === jt[0] && jt[1] === it[1] + 1; if (!internal) exits += c; } }
  console.log(`top ${String(K).padStart(6)} traces: ${keep.size} blocks cover ${(100 * cov / total).toFixed(1)}% of instructions; avg insns per trace run ${(cov / Math.max(1, exits)).toFixed(1)}`);
}
