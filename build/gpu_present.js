'use strict';
// "GPU render target" presenter (display thread, 2026-12-21). NOT scanout: the real IOMFB swap path is not modelled (see build/DISPLAY.md).
// What it does: after build/agx_draw.js drew a 3D job (onFrame callback) into a screen-sized
// render target, it reads that target back from guest memory, converts it to 8-bit and puts it in the page framebuffer (machine.dev.display).
// So the page shows pixels the emulated GPU pipeline really produced; nothing is painted by this file but a format conversion.
// Limits: the target is not tied to the swap record (the swap exposes no surface address in software-completion mode), so only targets of
// about screen size are shown (offscreen/smaller targets are ignored), and the newest such target wins.
// Needs GPU drawing (g.draw); attached automatically (GFX_PRESENT=0 / opts.gpuPresent=false only for tests).
function attachGpuPresent(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const minW = opts.minW || 800, minH = opts.minH || 1700;
  const st = { on: true, label: 'GPU render target (read back from guest memory; not scanout)', frames: 0, skipped: 0, last: null };
  const to8 = new Map();
  function readTarget(L) {
    const S = L.surface; if (!S) return null;
    const bpp = S.fmt.bpp, rows = Math.ceil(S.h / S.th) * S.th, n = S.tilesX * S.tw * rows * bpp;
    const bytes = S.mem.bytes(S.addr, n);
    const FB = m.dev.display.fb, W = Math.min(S.w, FB.width), H = Math.min(S.h, FB.height), out = new Uint8Array(FB.width * FB.height * 4);
    const F = S.fmt, nch = F.order.length;
    if (F.bits === 16 || F.bits === 8) {                     // one table per format: container value -> 8-bit value; same result as the loop below
      let t = to8.get(F); if (!t) { t = new Uint8Array(F.bits === 16 ? 65536 : 256); for (let i = 0; i < t.length; i++) t[i] = Math.max(0, Math.min(255, Math.round(F.dec(i) * 255))); to8.set(F, t); }
      const v = F.bits === 16 ? new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1) : bytes, step = bpp / (F.bits >> 3);
      const src = [2, 1, 0].map(c => S.swz[c]), tile = S.tw * S.th;                        // memory channel of blue, green, red; 4 = one, past the end = 0
      const mx = new Uint32Array(W), my = new Uint32Array(H), bits = (n, s) => { let r = 0; for (let b = 0; b < 5; b++) r |= ((n >> b) & 1) << (2 * b + s); return r; };
      for (let x = 0; x < W; x++) mx[x] = Math.floor(x / S.tw) * tile + (S.layout === 0 ? 0 : bits(x % S.tw, 0));
      for (let y = 0; y < H; y++) my[y] = Math.floor(y / S.th) * S.tilesX * tile + (S.layout === 0 ? 0 : bits(y % S.th, 1));
      for (let c = 0; c < 3; c++) {
        const z = src[c], fixed = z < nch ? -1 : z === 3 || z === 4 ? 255 : 0;
        for (let y = 0; y < H; y++) for (let x = 0, p = y * FB.width * 4 + c, o = my[y]; x < W; x++, p += 4) out[p] = fixed < 0 ? t[v[(o + mx[x]) * step + z]] : fixed;
      }
      for (let y = 0; y < H; y++) for (let x = 0, p = y * FB.width * 4 + 3; x < W; x++, p += 4) out[p] = 255;
      return { out, w: S.w, h: S.h };
    }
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
  // build/agx_draw.js calls onFrame({ surface, width, height, ctx, rt }) after every 3D job the emulated GPU drew. No completion signal is needed:
  // the pixels are the GPU model's own output, and the page just shows the newest screen-sized one.
  const d = g.draw; const prev = d.onFrame;
  d.onFrame = info => {
    if (prev) prev(info);
    try {
      if (!st.on || !m.dev || !m.dev.display) return;
      // A linear target is one the CPU reads (an app's launch image is 828x1792 too, r152): the screen's own surfaces are twiddled.
      if (info && info.surface && info.surface.layout === 0) { st.skipped++; return; }
      if (!(info && info.surface && info.width >= minW && info.height >= minH)) { st.skipped++; return; }
      const r = readTarget({ surface: info.surface }); m.dev.display.putFrame(r.out); st.frames++; st.last = { w: r.w, h: r.h, icount: m.icount, ctx: info.ctx };
      log(`gpu present: ${r.w}x${r.h} render target (context ${info.ctx}) shown as "GPU render target" (frame ${st.frames}, AP icount ${m.icount})`);
    } catch (e) { log('gpu present: ' + e.message); }
  };
  log('gpu present: ON. ' + st.label);
  return st;
}
module.exports = { attachGpuPresent };
