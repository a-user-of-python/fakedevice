// Only for whole-memory snapshots from before r153; later ones restore on any core build.
// port_snap.cjs <old.wasm> <new.wasm> <in.snap> <out.snap>: make a snapshot of one core build restorable by another whose static data has the same layout (build it with
// tools/port_core.sh). A snapshot is the core's whole memory, so only the read-only data has to become the new build's. For scouting ahead after a core fix: whatever the
// old core computed wrongly is still in guest memory, so results that count come from a boot from power-on.
const fs = require('fs'), crypto = require('crypto');
function segs(f) {      // data segments and initial memory
  const b = fs.readFileSync(f), out = []; let p = 8, pages = 0;
  const lb = () => { let r = 0, s = 1, c; do { c = b[p++]; r += (c & 127) * s; s *= 128; } while (c & 128); return r; };
  while (p < b.length) { const id = b[p++], n = lb(), e = p + n;
    if (id === 5) { lb(); lb(); pages = lb(); }
    if (id === 11) { const c = lb(); for (let i = 0; i < c; i++) { lb(); p++; const a = lb(); p++; const l = lb(); out.push({ a, b: b.subarray(p, p + l) }); p += l; } }
    p = e; }
  return { pages, ro: out[0], data: out[1], n: out.length };
}
const same = (A, B) => A.n === 2 && B.n === 2 && A.pages === B.pages && A.data.a === B.data.a && A.data.b.equals(B.data.b);
const a = process.argv.slice(2);
if (a[0] === '--pad') { const A = segs(a[1]), B = segs(a[2]), n = A.data.a - B.data.a; if (n < 1) { console.error('read-only data is larger than the old build has room for'); process.exit(1); } console.log(n); process.exit(0); }
if (a[0] === '--check') { const ok = same(segs(a[1]), segs(a[2])); console.log(ok ? 'static data layout matches' : 'static data layout DIFFERS'); process.exit(ok ? 0 : 1); }
const [oldW, newW, inp, outp] = a, A = segs(oldW), B = segs(newW); if (!same(A, B)) throw new Error('static data layout differs: build the core with tools/port_core.sh');
process.env.CORE = 'wasm'; process.env.KRNL_WASM = newW; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs'), m = S.machine(() => {}), s = S.load(inp), want = crypto.createHash('sha1').update(fs.readFileSync(newW)).digest('hex');
s.snap.build = want; const src = s.snap.chunks;
s.snap.chunks = (function* () { for (const [o, c] of src) { if (o <= B.ro.a && o + c.length > B.ro.a) { const d = Uint8Array.from(c); d.fill(0, B.ro.a - o, B.data.a - o); d.set(B.ro.b, B.ro.a - o); yield [o, d]; } else yield [o, c]; } })();
m.restore(s.snap); S.save(m, outp, s.uart); console.log('ported', inp, 'at', m.icount, '->', outp);
