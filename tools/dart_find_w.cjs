// dart_find_w.cjs: fresh boot; capture the t8020dart priv (x0 at its TCR read), and when the SEP ROM gets the IMG4
// (IOVA 0x4000 -> SEPFW PA known), dump PA-looking qwords of priv and try them as DART L1 tables.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const d = m.dev['dart-sep#0'], orr = d.read.bind(d); let priv = null;
d.read = (o, s) => { if (Number(o) === 0x100 && !priv) priv = m.regs[0]; return orr(o, s); };
const lg = m.dev.sep.appLog;
while (m.status === 'ready' && !lg.some(e => e[0] === 'rom-img4')) m.run(2e5);
console.log('ic', m.icount, 'priv', priv.toString(16), 'sepfw', m.sepfwRegion.addr.toString(16));
const rp = (a, n = 8) => m.readPhys(a, n);
const want = m.sepfwRegion.addr;
for (let off = 0; off < 0x2400; off += 8) {
  const v = m.readMem(priv + BigInt(off), 8);
  if (v >= 0x800000000n && v < 0xa00000000n) {
    const cand = [];
    for (const base of [v & ~0x3fffn, v & ~0xfffn]) {
      for (const [l1s, l2s] of [[25n, 14n], [36n, 25n]]) {
        const iova = 0x4000n; const e1 = rp(base + ((iova >> l1s) & 0x7ffn) * 8n);
        if (!(e1 & 1n)) continue; const t2 = e1 & 0xFFFFFFC000n;
        const e2 = rp(t2 + ((iova >> l2s) & 0x7ffn) * 8n); cand.push([String(l1s), e1.toString(16), e2.toString(16)]);
      }
    }
    console.log(off.toString(16), v.toString(16), JSON.stringify(cand));
  }
}
console.log('want', want.toString(16));
for (const t of [0x80c5ec000n, 0x80c604000n]) { console.log('table', t.toString(16));
  for (let i = 0n; i < 2048n; i++) { const e = rp(t + i * 8n); if (e) console.log('  ', i.toString(), e.toString(16)); } }
