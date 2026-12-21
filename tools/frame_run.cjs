// frame_run.cjs <prefix> <maxIc> <every>: cold boot (or RESTORE=<snap>) toward the home screen with the GPU and display models on
// (GPU drawing, GPU completion, vsync), print every GPU drawing / completion event as it happens, and every <every> insns save
// <prefix>.<ic>.snap and the last large GPU render target as <prefix>.<ic>.rt.ppm (BGRA8 read back from guest memory).
// Env as long_run.cjs (OVERLAY, EXTRA_TC, SLICE default 6e6). Defaults set here (override with =0): GFX_DRAW=1, GFX_SHORTCUT=1,
// DISP_VSYNC=1 from DISP_VSYNC_START=4.5e9.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
for (const [k, v] of [['GFX_DRAW', '1'], ['GFX_SHORTCUT', '1'], ['DISP_VSYNC', '1'], ['DISP_VSYNC_START', '4.5e9']]) if (process.env[k] === undefined) process.env[k] = v;
const S = require('../build/snap.cjs'), fs = require('fs'), B = require('../build/boot.js');
const [prefix, max, every] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4] || 5e9)];
let u = '', uSeen = 0; const m = S.machine(c => u += String.fromCharCode(c));
if (process.env.RESTORE) { const s = S.load(process.env.RESTORE); m.restore(s.snap); u = s.uart || ''; uSeen = u.length; }
let next = process.env.RESTORE ? Math.ceil(m.icount / every) * every + every : every;
const FB = B.FRAMEBUFFER_N104, N = FB.width * FB.height * 4;
const lit = () => { const b = m.readBlock(BigInt(FB.base), N); let n = 0; for (let i = 0; i < N; i += 4) if (b[i] | b[i + 1] | b[i + 2]) n++; return n; };
const g = m.dev && m.dev.gfxCpu, D = g && g.draw, SC = g && g.shortcut;
let lastDrawn = D ? D.drawn : 0;
const seen = { d: D ? D.history.length : 0, s: SC ? SC.history.length : 0 };
const flush = () => {
  if (D) { const h = D.history; for (const l of h.slice(Math.max(0, h.length - (h.length - seen.d)))) console.log(`[${(m.icount / 1e9).toFixed(3)}e9] ${l.slice(0, 600)}`); seen.d = h.length; }
  if (SC) { const h = SC.history; for (const l of h.slice(Math.max(0, h.length - (h.length - seen.s)))) console.log(`[${(m.icount / 1e9).toFixed(3)}e9] ${l.slice(0, 300)}`); seen.s = h.length; }
  if (u.length > uSeen) { const t = u.slice(uSeen).split('\n').filter(l => /gt:|panic|gfx|AGX|IOMFB|SpringBoard|backboardd/i.test(l)); for (const l of t.slice(0, 20)) console.log('uart:', l.slice(0, 200)); uSeen = u.length; }
};
const dumpRt = file => {
  if (!D || !D.last || D.last.rt === null) return null;
  const L = D.last; if (L.width * L.height < 10000) return null;
  const counts = D.lastPixels(); if (!counts) return null;
  return L;
};
console.log('frame_run: draw', !!D, 'shortcut', !!SC, 'vsync', !!(m.dev && m.dev.dispVsync));
while (m.icount < max && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(Number(process.env.SLICE || 6e6));
  if (D && D.drawn > lastDrawn) { lastDrawn = D.drawn; const L = D.last; if (L && L.width * L.height >= 1e5 && L.surface) { const f = `${prefix}.frame${D.drawn}.raw`; fs.writeFileSync(f, D.lastBytes()); console.log(`[${(m.icount / 1e9).toFixed(3)}e9] frame ${D.drawn}: ${L.width}x${L.height} ${L.triangles} triangles -> ${f} (png: node tools/gpu_rt_png.cjs ${f} ${L.width} ${L.height} out.png)`); } }
  if (D && D.history.length !== seen.d || SC && SC.history.length !== seen.s || u.length > uSeen) flush();
  if (m.icount >= next) {
    S.save(m, prefix + '.' + next + '.snap', u);
    console.log('saved', next, 'uart', u.length, 'lit', lit(), 'draw', D ? JSON.stringify({ jobs: D.jobs, drawn: D.drawn, failed: D.failed, skipped: D.skipped, ta: D.taJobs, taFailed: D.taFailed, tris: D.triangles }) : '-', 'shortcut', SC ? JSON.stringify({ inserts: SC.inserts, jobs: SC.jobs, events: SC.events }) : '-');
    dumpRt(prefix + '.' + next);
    next += every;
  }
  if (/panic\(/.test(u)) { console.log('PANIC at', m.icount, u.slice(u.lastIndexOf('panic(')).slice(0, 300)); break; }
}
flush(); fs.writeFileSync(prefix + '.uart.txt', u); console.log('end', m.status, m.icount, 'lit', lit());
