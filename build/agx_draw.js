'use strict';
// GPU drawing (r138): when the GPU firmware takes a fragment (3D) command off a pipe ring, run that job's own shader programs
// on the emulated shader core (build/agx_job.js -> build/agx_usc.js) and write the pixels into guest memory, where the job's
// render target is. What runs: the background program (clear or load), its preshader, and the end-of-tile program. Not yet:
// triangles (the TA/vertex side and per-triangle fragment shaders), texture sampling (load programs that read a texture fail
// and are logged), the hardware kick and the completion signal. Completion still comes from build/agx_shortcut.js when it is on.
// GPU memory: the job's GPU virtual addresses go through the GPU context table at PA 0x913000000 (captures 3 and 4: 16-byte
// {TTBR0, TTBR1} entries), using the first context whose tables map the job's shader heap. Page switch "GPU drawing"
// (opts.gpuDraw), or GFX_DRAW=1/0 in Node.
const { runFragmentJob } = require('./agx_job.js');
const OA = 0x0000ffffffffc000n, PAGE = 0x4000n;
const S_ADDR = 0xffffff80000b2660n, CTX_TABLE = 0x913000000n;
const isDram = v => v >= 0x800000000n && v < 0x1000000000n;

function attachGpuDraw(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const maxPixels = Number(opts.maxPixels || 1 << 20);
  const st = { on: true, jobs: 0, drawn: 0, failed: 0, skipped: 0, pixels: 0, last: null, history: [] };
  const H = s => { st.history.push(s); if (st.history.length > 100) st.history.shift(); log(s); };
  const rdp = (p, n = 8) => { try { return BigInt(m.readPhys(p, n)); } catch (e) { return null; } };
  // Firmware VAs are translated here from the firmware's own TTBR1 tables, not with the core's debug walk: that walk on an
  // address the firmware has not mapped yet (early start-up) leaves the coprocessor in a trap (r138 smoke run).
  const K = (op0, op1, crn, crm, op2) => (op0 << 14) | (op1 << 11) | (crn << 7) | (crm << 3) | op2;
  let fwRoot = null;
  const fwRegs = () => { let t = null, sc = null; m.runCoproc(0, c => { if (c.exports.krnl_get_sysreg) { t = BigInt.asUintN(64, BigInt(c.exports.krnl_get_sysreg(K(3, 0, 2, 0, 1)))); sc = BigInt.asUintN(64, BigInt(c.exports.krnl_get_sysreg(K(3, 0, 1, 0, 0)))); } });
    fwRoot = t !== null && sc !== null && (sc & 1n) && isDram(t & OA) ? t & OA : null; return fwRoot; };
  const fwWalk = (root, va) => {                                // as gpu_capture.js: 39-bit, 40-bit or 48-bit layouts of 16 KB tables
    const tryFrom = (t, lvls, top) => {
      for (let L = 0; L < lvls.length; L++) {
        const sh = BigInt(lvls[L]), d = rdp(t + ((va >> sh) & (L === 0 ? top : 0x7ffn)) * 8n, 8);
        if (d === null || (d & 1n) === 0n) return null;
        if (L === lvls.length - 1) return (d & 3n) === 3n ? (d & OA) | (va & 0x3fffn) : null;
        if ((d & 3n) === 1n) { const bsz = 1n << sh; return (d & OA & ~(bsz - 1n)) | (va & (bsz - 1n)); }
        t = d & OA; if (!isDram(t)) return null;
      }
      return null;
    };
    return tryFrom(root, [36, 25, 14], 7n) || tryFrom(root, [36, 25, 14], 0xfn) || tryFrom(root, [47, 36, 25, 14], 1n);
  };
  const pa = va => fwRoot === null ? null : fwWalk(fwRoot, BigInt.asUintN(64, va));
  const rd = (va, n = 8) => { const p = pa(va); return p === null ? null : rdp(p, n); };
  const block = (p, len) => {                                   // physical bytes (within one page)
    const out = new Uint8Array(len);
    if (m.readBlock) { try { out.set(m.readBlock(p, len)); return out; } catch (e) { /* fall back */ } }
    for (let i = 0; i < len; i += 8) { const v = rdp(p + BigInt(i), 8) || 0n; for (let b = 0; b < 8 && i + b < len; b++) out[i + b] = Number((v >> BigInt(8 * b)) & 0xffn); }
    return out;
  };
  const walk = (root, va) => {                                  // GPU tables: 16 KB granule, 3 levels, top index va[38:36]
    let t = root;
    for (const [sh, mask] of [[36n, 7n], [25n, 0x7ffn], [14n, 0x7ffn]]) {
      const d = rdp(t + ((va >> sh) & mask) * 8n, 8); if (d === null || (d & 3n) !== 3n) return null;
      t = d & OA; if (sh === 14n) return t | (va & 0x3fffn); if (!isDram(t)) return null;
    }
    return null;
  };
  const findRoot = va => {
    for (let i = 0; i < 64; i++) { const t0 = rdp(CTX_TABLE + BigInt(16 * i), 8); const r = t0 === null ? 0n : t0 & OA; if (r && isDram(r) && walk(r, va) !== null) return { ctx: i, root: r }; }
    return null;
  };
  function gpuMem(root) {
    const cache = new Map();
    const tr = va => { const pg = va & ~(PAGE - 1n); if (!cache.has(pg)) cache.set(pg, walk(root, pg)); const p = cache.get(pg); return p === null ? null : p + (va & (PAGE - 1n)); };
    return {
      bytes(va, n) {
        const out = new Uint8Array(n); let i = 0;
        while (i < n) { const a = va + BigInt(i), room = Number(PAGE - (a & (PAGE - 1n))), k = Math.min(room, n - i), p = tr(a); if (p !== null) out.set(block(p, k), i); i += k; }
        return out;
      },
      write(va, data) {
        for (let i = 0; i < data.length; i += 4) {
          const a = va + BigInt(i), p = tr(a); if (p === null) throw new Error('GPU VA 0x' + a.toString(16) + ' not mapped');
          let v = 0n; for (let b = Math.min(3, data.length - i - 1); b >= 0; b--) v = (v << 8n) | BigInt(data[i + b]);
          m.writePhys(p, v, Math.min(4, data.length - i));
        }
      },
    };
  }
  function draw(cmdVA) {
    st.jobs++;
    const stamp = rd(cmdVA), rec = stamp ? rd(stamp + 0x68n) : null;
    if (!rec) { st.failed++; H('gpu draw: frag command 0x' + cmdVA.toString(16) + ': no 3D record'); return; }
    const rp = pa(rec); if (rp === null) { st.failed++; H('gpu draw: 3D record 0x' + rec.toString(16) + ' not mapped'); return; }
    const record = block(rp, 0x800);
    const usc = record.slice(0x1b0, 0x1b8).reduceRight((v, b) => (v << 8n) | BigInt(b), 0n);
    const w = record[0xb0] | record[0xb1] << 8, h = record[0xb4] | record[0xb5] << 8;
    if (w * h > maxPixels) { st.skipped++; H(`gpu draw: frag job ${w}x${h} skipped (over ${maxPixels} pixels)`); return; }
    const c = findRoot(usc); if (!c) { st.failed++; H('gpu draw: no GPU context maps the shader heap 0x' + usc.toString(16)); return; }
    const lines = [];
    try {
      const r = runFragmentJob({ mem: gpuMem(c.root), record, log: s => lines.push(s) });
      const t = r.textures[0];
      st.drawn++; st.pixels += r.stats.pixels;
      st.last = { cmdVA, rec, ctx: c.ctx, width: r.width, height: r.height, rt: t ? t.addr : null, rtPa: t ? walk(c.root, t.addr) : null, stats: r.stats, root: c.root };
      if (st.drawn <= 20) H(`gpu draw: frag job ${r.width}x${r.height} (context ${c.ctx}) drawn by its own shader programs on the emulated GPU: ` +
        `${r.stats.pixels} pixels to GPU VA 0x${t ? t.addr.toString(16) : '?'} (` + lines.join('; ') + ')');
    } catch (err) { st.failed++; if (st.failed <= 20) H(`gpu draw: frag job ${w}x${h} not drawn: ${err.message} (` + lines.join('; ') + ')'); }
  }
  // read back the last render target (backdoor command / tests): counts of each pixel value, bytes in memory order
  st.lastPixels = () => {
    const L = st.last; if (!L || L.rt === null) return null;
    const mem = gpuMem(L.root), px = mem.bytes(L.rt, L.width * L.height * 4), counts = new Map();
    for (let i = 0; i < px.length; i += 4) { const k = Array.from(px.subarray(i, i + 4), v => v.toString(16).padStart(2, '0')).join(' '); counts.set(k, (counts.get(k) || 0) + 1); }
    return counts;
  };
  const last = new Map();
  function poll() {
    if (!st.on || !g.running || fwRegs() === null) return;
    const S = rd(S_ADDR); if (!S) return;
    for (let i = 1; i < 12; i += 3) {                            // frag channel of each of the 4 pipes
      const sp = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!sp || !ring) continue;
      const rptr = Number((rd(sp, 4) ?? 0n) & 0xffn);
      if (!last.has(i)) { last.set(i, rptr); continue; }        // entries consumed before we attached are not ours to draw
      for (let k = last.get(i), n = 0; k !== rptr && n < 8; k = (k + 1) & 0xff, n++) {
        const e = ring + BigInt(k) * 24n, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (lo !== null && hi !== null) draw((hi << 32n) | lo);
      }
      last.set(i, rptr);
    }
  }
  const run0 = m.run.bind(m);
  m.run = max => { const s = run0(max); try { poll(); } catch (err) { H('gpu draw: ' + err.message); } return s; };
  st.poll = poll; st.draw = draw; st.fwPa = va => { fwRegs(); return pa(va); };
  H('gpu draw: ON. Fragment jobs run their own clear/load and end-of-tile shader programs on the emulated GPU; triangles not yet.');
  return st;
}
module.exports = { attachGpuDraw };
