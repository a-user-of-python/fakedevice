// frame_check.cjs <snap> <until-icount>: run on from a snapshot; print a hash of every GPU frame (the render target and the page's framebuffer) and of the
// machine state at the end (registers, RAM), and on stderr the time spent drawing. Env as for the boot that made the snapshot.
// Run it twice, once with GFX_TILECACHE=0, and compare: the tile cache (build/agx_job.js, "unchanged tiles") must not change a line.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1'; process.env.GFX_DRAW = '1';
const S = require('../build/snap.cjs'), crypto = require('crypto');
const until = Number(process.argv[3]), m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap);
const D = m.dev.gfxCpu.draw, FB = m.dev.display.fb, hash = b => crypto.createHash('sha1').update(b).digest('hex').slice(0, 12);
let drawMs = 0, hashMs = 0, frames = 0, reused = 0;
const present = D.onFrame;
D.onFrame = info => {
  if (present) present(info);
  const t = performance.now(), s = D.last.stats; frames++; reused += s.reused;
  console.log('frame', D.drawn, hash(D.lastBytes()), hash(m.readBlock(BigInt(FB.base), FB.width * FB.height * 4)), 'fragment pixels', s.fragPixels, 'stored', s.pixels);
  hashMs += performance.now() - t;
};
for (const k of ['draw', 'vertex']) { const f = D[k]; D[k] = (...a) => { const t = performance.now(); f(...a); drawMs += performance.now() - t; }; }
while (m.icount < until && (m.status === 'ready' || m.status === 'wfi')) m.run(8e6);
const e = m.exports, n = e.krnl_arch_save(), h = crypto.createHash('sha1'); h.update(new Uint8Array(e.memory.buffer, e.krnl_buf_ptr() >>> 0, n));
for (let a = 0x800000000n; a < 0x910000000n; a += 0x1000000n) h.update(m.readBlock(a, 0x1000000));
console.log('state', m.icount, m.status, h.digest('hex').slice(0, 16));
console.error(`${frames} frames, ${(drawMs - hashMs) | 0} ms drawing, ${reused} tiles reused`);
