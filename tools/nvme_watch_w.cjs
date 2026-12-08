// nvme_watch_w.cjs <startIc> <endIc> <step>: fresh boot, print NVMe queue progress (sq heads / cq tails) every step.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const [a, b, st] = process.argv.slice(2).map(Number);
const snap = () => { const s = m.dev.nvme.st; return JSON.stringify({ sq: s.sqHead, cq: Object.fromEntries(Object.entries(s.cq).map(([k, v]) => [k, [v.tail, v.head, v.phase]])) }); };
while (m.icount < a) m.run(5e6);
let prev = '';
for (let ic = a; ic < b; ic += st) { while (m.icount < ic + st) m.run(5e6); const s = snap(); console.log(m.icount, s === prev ? '(no change)' : s, 'pending', m.dev.nvme.st.pending ?? ''); prev = s; }
