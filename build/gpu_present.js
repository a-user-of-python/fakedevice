'use strict';
// "GPU render target" presenter (display thread, 2026-12-21). NOT scanout: the real IOMFB swap path is not modelled (see build/DISPLAY.md).
// What it does: after the guest has completed a GPU job (build/agx_shortcut.js signalled it) that build/agx_draw.js drew into a screen-sized
// render target, it reads that target back from guest memory, converts it to 8-bit and puts it in the page framebuffer (machine.dev.display).
// So the page shows pixels the emulated GPU pipeline really produced; nothing is painted by this file but a format conversion.
// Limits: the target is not tied to the swap record (the swap exposes no surface address in software-completion mode), so only targets of
// about screen size are shown (offscreen/smaller targets are ignored), and the newest such target wins.
// Opt-in: GFX_PRESENT=1 (Node) / opts.gpuPresent (page). Needs GFX_DRAW=1 and GFX_SHORTCUT=1.
function attachGpuPresent(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const minW = opts.minW || 800, minH = opts.minH || 1700;
  const st = { on: true, label: 'GPU render target (read back from guest memory; not scanout)', frames: 0, seenDraws: 0, jobsAtDraw: 0, skipped: 0, last: null };
  function readTarget(L) {
    const S = L.surface; if (!S) return null;
    const bpp = S.fmt.bpp, rows = Math.ceil(S.h / S.th) * S.th, n = S.tilesX * S.tw * rows * bpp;
    const bytes = S.mem.bytes(S.addr, n);
    const FB = m.dev.display.fb, W = Math.min(S.w, FB.width), H = Math.min(S.h, FB.height), out = new Uint8Array(FB.width * FB.height * 4);
    const F = S.fmt, nch = F.order.length;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const tx = (x / S.tw) | 0, ty = (y / S.th) | 0, lx = x % S.tw, ly = y % S.th;
      let mo = 0; for (let b = 0; b < 5; b++) mo |= ((lx >> b) & 1) << (2 * b) | ((ly >> b) & 1) << (2 * b + 1);   // Morton, 32x32 tiles
      const o = (((ty * S.tilesX + tx) * S.tw * S.th) + (S.layout === 0 ? 0 : mo)) * bpp;
      const ch = [0, 0, 0, 1]; for (let k = 0; k < nch; k++) ch[k] = F.dec(F.bits === 16 ? bytes[o + 2 * k] | bytes[o + 2 * k + 1] << 8 : bytes[o + k]);
      const rgb = S.swz.map(z => z < 4 ? ch[z] : z === 4 ? 1 : 0), p = (y * FB.width + x) * 4;
      out[p] = Math.max(0, Math.min(255, Math.round(rgb[2] * 255))); out[p + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] * 255))); out[p + 2] = Math.max(0, Math.min(255, Math.round(rgb[0] * 255))); out[p + 3] = 255;
    }
    return { out, w: S.w, h: S.h };
  }
  const run0 = m.run.bind(m);
  m.run = max => {
    const s = run0(max);
    try {
      const d = g.draw, sc = g.shortcut;
      if (st.on && d && sc && m.dev && m.dev.display) {
        if (d.drawn > st.seenDraws) { st.seenDraws = d.drawn; st.jobsAtDraw = sc.jobs; st.pendingDraw = true; }
        if (st.pendingDraw && sc.jobs > st.jobsAtDraw) {          // a job completed (signalled to the guest) after the newest draw
          st.pendingDraw = false; const L = d.last;
          if (L && L.surface && L.width >= minW && L.height >= minH) {
            const r = readTarget(L); m.dev.display.putFrame(r.out); st.frames++; st.last = { w: r.w, h: r.h, icount: m.icount, ctx: L.ctx };
            log(`gpu present: ${r.w}x${r.h} render target (context ${L.ctx}) shown as "GPU render target" (frame ${st.frames}, AP icount ${m.icount})`);
          } else st.skipped++;
        }
      }
    } catch (e) { log('gpu present: ' + e.message); }
    return s;
  };
  log('gpu present: ON. ' + st.label);
  return st;
}
module.exports = { attachGpuPresent };
