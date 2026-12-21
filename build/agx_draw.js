'use strict';
// GPU drawing (r138): when the GPU firmware takes a fragment (3D) command off a pipe ring, run that job's own shader programs
// on the emulated shader core (build/agx_job.js -> build/agx_usc.js) and write the pixels into guest memory, where the job's
// render target is. What runs: the background program (clear or load), its preshader, and the end-of-tile program; since r139
// also triangles: when the firmware takes a vertex (TA) command, its VDM stream's draws run their vertex shaders
// (build/agx_ta.js) and the triangles wait for the 3D job with the same context and tiler buffer, which shades them with their
// fragment shaders between the background and end-of-tile programs. The triangles are kept here on the emulated GPU's side,
// not written to the tiler buffer in guest memory (the hardware's tile list format is not known). Not yet: texture sampling
// (load programs that read a texture fail and are logged), indexed draws, clipping, the hardware kick and the completion
// signal: nothing here tells the guest a job is done (the real firmware has to, once a GPU hardware completion model exists).
// GPU memory: the job's GPU virtual addresses go through the GPU context table at PA 0x913000000 (captures 3-5: 16-byte
// {TTBR0, TTBR1} entries); the job record's +0x04 says which entry (capture 5: two apps, contexts 1 and 2). Page switch
// "GPU drawing" (opts.gpuDraw), or GFX_DRAW=1/0 in Node.
const { runFragmentJob } = require('./agx_job.js');
const { runVertexJob } = require('./agx_ta.js');
const OA = 0x0000ffffffffc000n, PAGE = 0x4000n;
const S_ADDR = 0xffffff80000b2660n, CTX_TABLE = 0x913000000n;
const isDram = v => v >= 0x800000000n && v < 0x1000000000n;

function attachGpuDraw(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const maxPixels = Number(opts.maxPixels || 1 << 22);
  const st = { on: true, pending: new Map(), jobs: 0, drawn: 0, failed: 0, skipped: 0, pixels: 0, last: null, history: [], taJobs: 0, taFailed: 0, triangles: 0, geometry: new Map() };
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
  // GPU memory of one job: 16 KB physical pages are copied in once and written back at flush() (the CPU does not run during a
  // job, so the copies cannot go stale); much faster than a core call per access (r141).
  function gpuMem(root) {
    const cache = new Map(), pages = new Map();
    const tr = va => { const pg = va & ~(PAGE - 1n); if (!cache.has(pg)) cache.set(pg, walk(root, pg)); const p = cache.get(pg); return p === null ? null : p + (va & (PAGE - 1n)); };
    const page = p => { const k = p & ~(PAGE - 1n); let e = pages.get(k); if (!e) { e = { buf: Uint8Array.from(block(k, Number(PAGE))), dirty: false }; pages.set(k, e); } return e; };
    return {
      bytes(va, n) {
        const out = new Uint8Array(n); let i = 0;
        while (i < n) { const a = va + BigInt(i), off = Number(a & (PAGE - 1n)), k = Math.min(Number(PAGE) - off, n - i), p = tr(a); if (p !== null) out.set(page(p).buf.subarray(off, off + k), i); i += k; }
        return out;
      },
      read(va, n) { const b = this.bytes(va, n); let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; },   // shader core loads
      write(va, data, value) {
        if (typeof data === 'number') { const n = data, b = new Uint8Array(n); let v = BigInt(value); for (let i = 0; i < n; i++) { b[i] = Number(v & 0xffn); v >>= 8n; } data = b; }   // shader core stores
        let i = 0;
        while (i < data.length) {
          const a = va + BigInt(i), off = Number(a & (PAGE - 1n)), k = Math.min(Number(PAGE) - off, data.length - i), p = tr(a);
          if (p === null) throw new Error('GPU VA 0x' + a.toString(16) + ' not mapped');
          const e = page(p); e.buf.set(data.subarray(i, i + k), off); e.dirty = true; i += k;
        }
      },
      flush() { for (const [k, e] of pages) if (e.dirty) { if (m.loadBytes) m.loadBytes(k, e.buf); else for (let i = 0; i < e.buf.length; i += 4) m.writePhys(k + BigInt(i), BigInt((e.buf[i] | e.buf[i + 1] << 8 | e.buf[i + 2] << 16 | e.buf[i + 3] << 24) >>> 0), 4); e.dirty = false; } },
    };
  }
  const ctxRoot = (i, usc) => {                                  // the record's context, checked against the shader heap
    const t0 = rdp(CTX_TABLE + BigInt(16 * i), 8), r = t0 === null ? 0n : t0 & OA;
    if (r && isDram(r) && walk(r, usc) !== null) return { ctx: i, root: r };
    return findRoot(usc);
  };
  // Job completion data, used only to tell which record a ring entry stands for (r141, backboardd's frames; Asahi's JobMeta layout): {u64 stamp (fw VA), u64 fw stamp (fw VA), u32 value,
  // u32 event slot} - TA record +0x55c, 3D record +0x888 in this firmware; found by pattern so a moved field is still found.
  const isFw = v => (v >> 32n) === 0xffffffa0n;
  const metaOf = (record, from) => {
    for (let o = from; o + 24 <= record.length; o += 4) {
      const a = u64le(record, o), b = u64le(record, o + 8), val = u32le(record, o + 16), slot = u32le(record, o + 20);
      if (isFw(a) && isFw(b) && (a & 3n) === 0n && (b & 3n) === 0n && val > 0 && slot < 128 && a !== b) return { stamp: a, fwStamp: b, value: val, slot, at: o };
    }
    return null;
  };
  // A job is a command VA, or { cmd, rec } when its record was resolved as it was queued: the kernel reuses one command struct
  // per pipe and repoints it at each new record, so reading it later can give a newer job's record (r141).
  // The command struct's first word points at a queue object whose +0x60.. lists the pipe's job records (3D: pairs {job, record}
  // at +0x60 + 16k; TA: records among them). Each record carries its completion value (JobMeta), increasing per job, so the job a
  // ring entry stands for is the listed record with the smallest value above the last one this channel ran (r141; the old
  // queue +0x68 is only ever the first job's record).
  const lastVal = new Map();
  const recVAOf = (j, chan) => {
    if (typeof j === 'object') return j.rec;
    const q = rd(j); if (!q) return null;
    const first = rd(q + 0x68n); if (chan === undefined) return first;
    let best = null, bestV = Infinity; const floor = lastVal.get(chan) || 0;
    for (let o = 0x60n; o < 0x200n; o += 8n) {
      const v = rd(q + o); if (!v || !isFw(v)) continue;
      const rp = pa(v); if (rp === null) continue;
      const k = metaOf(block(rp, 0x900), chan % 3 === 0 ? 0x400 : 0x800); if (!k || k.value <= floor) continue;
      if (k.value < bestV) { bestV = k.value; best = v; }
    }
    if (best === null) return first;
    lastVal.set(chan, bestV); return best;
  };
  const cmdOf = j => typeof j === 'object' ? j.cmd : j;
  const recordOf = cmdVA => { const rec = recVAOf(cmdVA), rp = rec ? pa(rec) : null; return rp === null ? { rec } : { rec, record: block(rp, 0x900) }; };
  const u64le = (b, o) => b.slice(o, o + 8).reduceRight((v, x) => (v << 8n) | BigInt(x), 0n);
  const u32le = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
  function vertex(cmdVA) {
    st.taJobs++;
    const { rec, record } = recordOf(cmdVA);
    if (!record) { st.taFailed++; H('gpu draw: vertex command 0x' + cmdOf(cmdVA).toString(16) + ': no TA record'); return; }
    const c = ctxRoot(u32le(record, 4), u64le(record, 0xc8) & 0xffffffffffn); if (!c) { st.taFailed++; H('gpu draw: TA job: no GPU context'); return; }
    const lines = [];
    try {
      const gm = gpuMem(c.root), r = runVertexJob({ mem: gm, record, log: s => lines.push(s) }); gm.flush();
      const key = c.ctx + ':' + r.tvb.toString(16);
      st.geometry.set(key, r.prims); st.triangles += r.prims.length;
      if (st.pending.has(key)) draw(st.pending.get(key).cmdVA, true);
      while (st.geometry.size > 16) st.geometry.delete(st.geometry.keys().next().value);
      if (r.prims.length && st.taJobs <= 40) H(`gpu draw: TA job (context ${c.ctx}) ran its vertex shaders on the emulated GPU: ${r.prims.length} triangle(s) for the 3D job (` + lines.join('; ') + ')');
    } catch (err) { st.taFailed++; if (st.taFailed <= 20) H(`gpu draw: TA job 0x${rec.toString(16)} not run: ${err.message} (` + lines.join('; ') + ')');
      for (const [k, p] of st.pending) if (k.startsWith(c.ctx + ':')) draw(p.cmdVA, true); }   // a failed TA job: its 3D job is drawn without it
  }
  function draw(cmdVA, force) {
    if (!force) st.jobs++;
    const rec = recVAOf(cmdVA);
    if (!rec) { st.failed++; H('gpu draw: frag command 0x' + cmdOf(cmdVA).toString(16) + ': no 3D record'); return; }
    const rp = pa(rec); if (rp === null) { st.failed++; H('gpu draw: 3D record 0x' + rec.toString(16) + ' not mapped'); return; }
    const record = block(rp, 0x900);
    const usc = record.slice(0x1b0, 0x1b8).reduceRight((v, b) => (v << 8n) | BigInt(b), 0n);
    const w = record[0xb0] | record[0xb1] << 8, h = record[0xb4] | record[0xb5] << 8;
    if (w * h > maxPixels) { st.skipped++; H(`gpu draw: frag job ${w}x${h} skipped (over ${maxPixels} pixels)`); return; }
    const c = ctxRoot(u32le(record, 4), usc); if (!c) { st.failed++; H('gpu draw: no GPU context maps the shader heap 0x' + usc.toString(16)); return; }
    const key = c.ctx + ':' + (u64le(record, 0x38) & 0xffffffffffn).toString(16);
    // The firmware can take a frame's 3D command off its ring before the TA command of the same frame (seen in backboardd's
    // frames); the hardware only starts the 3D work once the TA work is done. So a 3D job whose geometry has not arrived waits
    // here for the TA job with the same context and tiler buffer (or WAIT_POLLS polls, then it is drawn without triangles).
    if (!force && !st.geometry.has(key)) { st.pending.set(key, { cmdVA, polls: 0 }); return; }
    st.pending.delete(key);
    const prims = st.geometry.get(key) || []; st.geometry.delete(key);
    const lines = [];
    try {
      const gm = gpuMem(c.root), r = (() => { try { return runFragmentJob({ mem: gm, record, log: s => lines.push(s), prims }); } finally { gm.flush(); } })();
      const t = r.textures[0];
      st.drawn++; st.pixels += r.stats.pixels;
      st.last = { cmdVA, rec, ctx: c.ctx, triangles: prims.length, surface: r.surfaces && r.surfaces[0], width: r.width, height: r.height, rt: t ? t.addr : null, rtPa: t ? walk(c.root, t.addr) : null, stats: r.stats, root: c.root };
      if (st.onFrame) { try { st.onFrame({ surface: r.surfaces && r.surfaces[0], width: r.width, height: r.height, ctx: c.ctx, rt: t ? t.addr : null }); } catch (err) { H('gpu draw: onFrame: ' + err.message); } }   // display hook (scanout of what the GPU drew)
      if (st.drawn <= 20) H(`gpu draw: frag job ${r.width}x${r.height} (context ${c.ctx}) drawn by its own shader programs on the emulated GPU: ` +
        `${r.stats.pixels} pixels to GPU VA 0x${t ? t.addr.toString(16) : '?'} (` + lines.join('; ') + ')');
    } catch (err) { st.failed++; if (st.failed <= 20) H(`gpu draw: frag job ${w}x${h} not drawn: ${err.message} (` + lines.join('; ') + ')'); }
  }
  st.debugMem = (vcmd, fcmd) => {                               // tools: GPU memory view of a frame's TA/3D records
    const r = {}; const ta = vcmd ? recordOf(vcmd).record : null, f = fcmd ? recordOf(fcmd).record : null;
    const base = ta || f, c = ctxRoot(u32le(base, 4), u64le(base, ta ? 0xc8 : 0x1b0) & 0xffffffffffn);
    return { mem: gpuMem(c.root), ta, rec3d: f, usc: u64le(base, ta ? 0xc8 : 0x1b0) & 0xffffffffffn, vdm: ta ? u64le(ta, 0x88) & 0xffffffffffn : null, ctx: c.ctx };
  };
  st.lastBytes = () => { const L = st.last; if (!L || L.rt === null) return null; const S = L.surface, n = S ? S.tilesX * S.tw * Math.ceil(S.h / S.th) * S.th * S.fmt.bpp : L.width * L.height * 4; return gpuMem(L.root).bytes(L.rt, n); };
  // read back the last render target (backdoor command / tests): counts of each pixel value, bytes in memory order
  st.lastPixels = () => {
    const L = st.last; if (!L || L.rt === null) return null;
    const mem = gpuMem(L.root), px = mem.bytes(L.rt, L.width * L.height * 4), counts = new Map();
    for (let i = 0; i < px.length; i += 4) { const k = Array.from(px.subarray(i, i + 4), v => v.toString(16).padStart(2, '0')).join(' '); counts.set(k, (counts.get(k) || 0) + 1); }
    return counts;
  };
  // Ring entries are 48 bytes apart (backboardd's frames: jobs at ring +0, +48, +96 with sequence 2, 4, 6; the second 24 bytes
  // of each slot are zero). r138-r140 read them 24 apart, which only ever found the first job of each ring.
  const RING_STRIDE = BigInt(opts.ringStride || 48);
  const DEBUG_RING = typeof process !== 'undefined' && process.env && process.env.GFX_DRAW_RING === '1';
  const last = new Map(), lastW = new Map(), queued = new Map();
  // The firmware clears a ring entry soon after it takes it (backboardd's later frames: the entry reads all zero by the time the
  // consumed index moves), so each entry's command is captured when the AP queues it (write index +0x10), before the firmware runs.
  function capture() {
    if (!st.on || !g.running || fwRegs() === null) return;
    const S = rd(S_ADDR); if (!S) return;
    for (const i of [0, 3, 6, 9, 1, 4, 7, 10]) {
      const sp = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!sp || !ring) continue;
      const wptr = Number((rd(sp + 0x10n, 4) ?? 0n) & 0xffn);
      if (!lastW.has(i)) { lastW.set(i, wptr); continue; }
      for (let k = lastW.get(i), n = 0; k !== wptr && n < 16; k = (k + 1) & 0xff, n++) {
        const e = ring + BigInt(k) * RING_STRIDE, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (DEBUG_RING) H(`gpu draw: queued ring ${i} entry ${k}: ` + [0, 4, 8, 12, 16, 20].map(o => (rd(e + BigInt(o), 4) ?? 0n).toString(16)).join(' '));
        if (lo !== null && hi !== null && (lo | hi) !== 0n) { const cmd = (hi << 32n) | lo; queued.set(i + ':' + k, { cmd, rec: recVAOf(cmd, i) }); }
      }
      lastW.set(i, wptr);
    }
  }
  g.beforeStep = () => { try { capture(); } catch (err) { H('gpu draw: ' + err.message); } };
  const WAIT_POLLS = Number(opts.waitPolls || 50);
  function poll() {
    for (const [k, p] of st.pending) if (++p.polls > WAIT_POLLS) draw(p.cmdVA, true);
    if (!st.on || !g.running || fwRegs() === null) return;
    const S = rd(S_ADDR); if (!S) return;
    for (const i of [0, 3, 6, 9, 1, 4, 7, 10]) {                 // vertex channels first (their triangles feed the 3D jobs), then frag
      const sp = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!sp || !ring) continue;
      const rptr = Number((rd(sp, 4) ?? 0n) & 0xffn);
      if (!last.has(i)) { last.set(i, rptr); continue; }        // entries consumed before we attached are not ours to draw
      for (let k = last.get(i), n = 0; k !== rptr && n < 8; k = (k + 1) & 0xff, n++) {
        const e = ring + BigInt(k) * RING_STRIDE, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (DEBUG_RING) H(`gpu draw: ring ${i} entry ${k}: ` + [0, 4, 8, 12, 16, 20].map(o => (rd(e + BigInt(o), 4) ?? 0n).toString(16)).join(' ') + ` (consumed index now ${rptr})`);
        const q = queued.get(i + ':' + k); queued.delete(i + ':' + k);
        const c0 = lo !== null && hi !== null ? (hi << 32n) | lo : 0n;
        const cmd = q !== undefined ? q : c0 ? { cmd: c0, rec: recVAOf(c0, i) } : 0n;
        if (cmd) (i % 3 === 0 ? st.vertex : st.draw)(cmd);   // all-zero entries carry no job
      }
      last.set(i, rptr);
    }
  }
  const run0 = m.run.bind(m);
  m.run = max => { const s = run0(max); try { poll(); } catch (err) { H('gpu draw: ' + err.message); } return s; };
  st.poll = poll; st.draw = draw; st.vertex = vertex; st.fwPa = va => { fwRegs(); return pa(va); };
  // Snapshots: ring positions, queued commands, and triangles / 3D jobs waiting for their other half (a restored boot would otherwise lose a frame, and wait for it forever).
  const MAPS = { last, lastW, queued, lastVal, pending: st.pending, geometry: st.geometry }, COUNTS = ['jobs', 'drawn', 'failed', 'skipped', 'pixels', 'taJobs', 'taFailed', 'triangles'];
  (m.snapExtras = m.snapExtras || []).push({ name: 'gpuDraw',
    snapshot: () => ({ maps: Object.entries(MAPS).map(([k, v]) => [k, [...v]]), counts: COUNTS.map(k => st[k]) }),
    restore: x => { for (const [k, v] of x.maps) { MAPS[k].clear(); for (const [a, b] of v) MAPS[k].set(a, b); } COUNTS.forEach((k, i) => { st[k] = x.counts[i]; }); } });
  H('gpu draw: ON. Vertex jobs run their vertex shaders and fragment jobs their clear/load, triangle and end-of-tile shader programs on the emulated GPU.');
  return st;
}
module.exports = { attachGpuDraw };
