// sks_buf_w.cjs: fresh boot to the first sks command; walk the SEP DART and hexdump the EP 8 OOL buffers.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const lg = m.dev.sep.appLog;
while (m.status === 'ready' && !lg.some(e => e[0] === 'a2i' && e[1] === 8)) m.run(2e5);
const ttbr = (BigInt(m.dev['dart-sep#0'].regs.get(0) || 0n) & 0x7ffffffn) << 12n;
const rp = (a, n = 8) => m.readPhys(a, n);
const tr = iova => { const e1 = rp(ttbr + ((iova >> 25n) & 0x7ffn) * 8n); if (!(e1 & 1n)) return null; const e2 = rp((e1 & 0xFFFFFFC000n) + ((iova >> 14n) & 0x7ffn) * 8n); if (!(e2 & 1n)) return null; return (e2 & 0xFFFFFFC000n) | (iova & 0x3fffn); };
console.log('ic', m.icount, 'ttbr', ttbr.toString(16), lg.filter(e => e[0] === 'a2i' && e[1] === 8).map(e => e.join(' ')));
const ool = m.dev.sep.onApp ? null : null;
for (const [name, pg] of [['in', 0x54n], ['out', 0x15cn]]) {
  const iova = pg << 12n, pa = tr(iova); console.log(name, 'iova', iova.toString(16), 'pa', pa && pa.toString(16));
  if (!pa) continue; let s = '';
  for (let i = 0n; i < 0x140n; i += 4n) { s += rp(pa + i, 4).toString(16).padStart(8, '0') + ((i & 0x1fn) === 0x1cn ? '\n' : ' '); }
  console.log(s);
}
