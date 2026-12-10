// disp_regs.cjs <snapA> <snapB>: restore both snapshots and print the disp0 / dart-disp0 / dapf-disp0 logged-window registers whose value differs.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1';
const S = require('../build/snap.cjs');
function regs(file) { const m = S.machine(() => {}); m.restore(S.load(file).snap); const o = {}; for (const [k, d] of Object.entries(m.dev)) if (/disp/.test(k) && d && d.regs) o[k] = new Map(d.regs); return o; }
const A = regs(process.argv[2]), B = regs(process.argv[3]);
for (const k of Object.keys(B)) { const a = A[k] || new Map(), b = B[k]; const out = [];
  for (const [o, v] of b) if ((a.get(o) || 0n) !== v) out.push('+' + o.toString(16) + '=' + v.toString(16) + (a.has(o) ? ' (was ' + a.get(o).toString(16) + ')' : ''));
  console.log(k, 'regs', b.size, 'changed', out.length); console.log(out.slice(0, 80).join(' ')); }
