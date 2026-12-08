(function(){// sep_rx_trace_w.cjs <ep> <n>: fresh boot; when the AP reads a SEP->AP frame for endpoint <ep> out of the mailbox
// (RECV0 0x8830), single-step <n> instructions logging distinct kernel PCs (call/branch targets, first visit).
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const ep = BigInt(process.argv[2] || 8), n = Number(process.argv[3] || 20000);
const d = m.dev.sep, orr = d.read.bind(d); let hit = false;
d.read = (o, s) => { const v = orr(o, s); if (Number(o) === 0x8830 && (v & 0xFFn) === ep && v) hit = true; return v; };
let before = 0; while (m.status === 'ready' && !hit) { before = m.icount; m.run(2e5); }
const m2 = S.machine(() => {}); const d2 = m2.dev.sep, o2 = d2.read.bind(d2); let hit2 = false;
d2.read = (o, s) => { const v = o2(o, s); if (Number(o) === 0x8830 && (v & 0xFFn) === ep && v) hit2 = true; return v; };
while (m2.icount < before) m2.run(Math.min(5e6, before - m2.icount));
while (!hit2) m2.run(1);
return trace(m2);
function trace(m) {
// the hit is inside the last chunk; replay is not possible, so trace from here on: the dispatch follows the read
const seen = new Set(); let last = 0n;
for (let i = 0; i < n && m.status === 'ready'; i++) {
  const pc = m.pc; if (pc !== last + 4n && !seen.has(pc)) { seen.add(pc); console.log(i, pc.toString(16), 'x0', m.regs[0].toString(16), 'x1', m.regs[1].toString(16), 'x2', m.regs[2].toString(16)); }
  last = pc; m.run(1);
}
}
})();
