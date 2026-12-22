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
const { runComputeJob } = require('./agx_cs.js');
const OA = 0x0000ffffffffc000n, PAGE = 0x4000n;
const S_ADDR = 0xffffff80000b2660n, CTX_TABLE = 0x913000000n;
const isDram = v => v >= 0x800000000n && v < 0x1000000000n;

function attachGpuDraw(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const maxPixels = Number(opts.maxPixels || 1 << 22);
  const st = { on: true, pending: new Map(), jobs: 0, drawn: 0, failed: 0, skipped: 0, pixels: 0, last: null, history: [], taJobs: 0, taFailed: 0, cpJobs: 0, cpFailed: 0, triangles: 0, geometry: new Map(),
    tileCache: typeof process !== 'undefined' && process.env && process.env.GFX_TILECACHE === '0' ? null : new Map() };   // agx_job.js, "unchanged tiles"; GFX_TILECACHE=0 draws every tile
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
  // bytes at a firmware VA, translated page by page: job records are packed back to back, so some cross a 16 KB page whose next page is elsewhere in memory. We ask for more
  // than a record's length, so for the last record of the mapped area the rest is not mapped: it reads as zeros (r143: such a vertex job used to be lost and its queue hung)
  const fwBytes = (va, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len;) { const a = va + BigInt(i), k = Math.min(Number(PAGE - (a & (PAGE - 1n))), len - i), p = pa(a); if (p === null) { if (i === 0) return null; break; } const p8 = p & ~7n, sk = Number(p & 7n); out.set(block(p8, (sk + k + 7) & ~7).subarray(sk, sk + k), i); i += k; }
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
  const ctxRoot = (i, usc) => {                                  // the record's context; an entry that is not valid: search by the shader heap
    const t0 = rdp(CTX_TABLE + BigInt(16 * i), 8), r = t0 === null ? 0n : t0 & OA;
    if (r && (t0 & 1n) && isDram(r)) return { ctx: i, root: r };   // r157: a valid entry is enough; iOS frees heap pages, the first one too, while later shaders stay
    return findRoot(usc);
  };
  // A pipe ring entry names a queue, not a job: {type, u32 queue lo, hi, u32 write index, event, first entry of a new queue}. The queue's first two words point at its index block (ring size at +0x50) and at its
  // ring of job pointers; the jobs of this entry are the pointers from the last write index seen up to this one (Asahi: CommandQueue / RunCommandQueue). A job starts with its
  // type: 0 vertex, 1 fragment; the others (4 = barrier) draw nothing. r143: this replaces searching the first 26 pointers for the next completion value, which went back to the
  // first frame's job once a record crossed a page or the queue grew past those 26.
  // The entry's word at +0x14 is 1 for a queue's first entry. iOS frees an idle queue and makes the next one at the same address, so that flag
  // restarts the count at 0; without it the old index was carried over and up to 1,280 leftover jobs were drawn, or a new one was missed.
  const heads = new Map();
  const isFw = v => (v >> 32n) === 0xffffffa0n;
  const jobsOf = (cmd, head, type, isNew) => {
    const idx = rd(cmd), ring = rd(cmd + 8n), size = idx ? Number(rd(idx + 0x50n, 4) ?? 0n) : 0;
    if (!ring || !size || head >= size) return [];
    if (isNew) heads.delete(cmd);
    const from = heads.has(cmd) ? heads.get(cmd) : 0, out = []; heads.set(cmd, head);
    for (let k = from, n = 0; k !== head && n < size; k = (k + 1) % size, n++) {
      const rec = rd(ring + BigInt(8 * k)); if (!rec || !isFw(rec)) continue;
      if (rd(rec, 4) === BigInt(type)) out.push({ cmd, rec });
    }
    return out;
  };
  const recVAOf = j => { if (typeof j === 'object') return j.rec; const q = rd(j); return q ? rd(q + 0x68n) : null; };   // a bare command VA (tools): the queue's first job
  const cmdOf = j => typeof j === 'object' ? j.cmd : j;
  const recordOf = cmdVA => { const rec = recVAOf(cmdVA), record = rec ? fwBytes(rec, 0x900) : null; return record ? { rec, record } : { rec }; };
  const u64le = (b, o) => b.slice(o, o + 8).reduceRight((v, x) => (v << 8n) | BigInt(x), 0n);
  const u32le = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
  const reasons = new Set(), fresh = err => { const k = err.message.replace(/0x[0-9a-f]+|\d+/g, '#'); return reasons.size < 200 && !reasons.has(k) && !!reasons.add(k); };   // a new kind of failure is always logged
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
    } catch (err) { st.taFailed++; if (st.taFailed <= 20 || fresh(err)) H(`gpu draw: TA job 0x${rec.toString(16)} not run: ${err.message} (` + lines.join('; ') + ')');
      for (const [k, p] of st.pending) if (k.startsWith(c.ctx + ':')) draw(p.cmdVA, true); }   // a failed TA job: its 3D job is drawn without it
  }
  function compute(job) {                                        // r157: a compute job (type 3); its context is one word later than in the other two records
    st.cpJobs++; const { rec, record } = recordOf(job), lines = [];
    try {
      if (!record) throw new Error('no compute record'); const c = ctxRoot(u32le(record, 8), u64le(record, 0x80)); if (!c) throw new Error('no GPU context');
      const gm = gpuMem(c.root), r = runComputeJob({ mem: gm, record, log: s => lines.push(s) }); gm.flush(); st.lastCompute = r;
      if (st.cpJobs <= 20) H(`gpu compute (context ${c.ctx}): ` + lines.join('; '));
    } catch (err) { st.cpFailed++; if (st.cpFailed <= 20 || fresh(err)) H(`gpu compute: job 0x${rec ? rec.toString(16) : '?'} not run: ${err.message} (` + lines.join('; ') + ')'); }
  }
  function draw(cmdVA, force) {
    if (!force) st.jobs++;
    const rec = recVAOf(cmdVA);
    if (!rec) { st.failed++; H('gpu draw: frag command 0x' + cmdOf(cmdVA).toString(16) + ': no 3D record'); return; }
    const record = fwBytes(rec, 0x900); if (!record) { st.failed++; H('gpu draw: 3D record 0x' + rec.toString(16) + ' not mapped'); return; }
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
      const gm = gpuMem(c.root), r = (() => { try { return runFragmentJob({ mem: gm, record, log: s => lines.push(s), prims, tileCache: st.tileCache }); } finally { gm.flush(); } })();
      const t = r.textures[0];
      st.drawn++; st.pixels += r.stats.pixels;
      st.last = { cmdVA, rec, ctx: c.ctx, triangles: prims.length, surface: r.surfaces && r.surfaces[0], width: r.width, height: r.height, rt: t ? t.addr : null, rtPa: t ? walk(c.root, t.addr) : null, stats: r.stats, root: c.root };
      if (st.onFrame) { try { st.onFrame({ surface: r.surfaces && r.surfaces[0], width: r.width, height: r.height, ctx: c.ctx, rt: t ? t.addr : null }); } catch (err) { H('gpu draw: onFrame: ' + err.message); } }   // display hook (scanout of what the GPU drew)
      if (st.drawn <= 20) H(`gpu draw: frag job ${r.width}x${r.height} (context ${c.ctx}) drawn by its own shader programs on the emulated GPU: ` +
        `${r.stats.pixels} pixels to GPU VA 0x${t ? t.addr.toString(16) : '?'} (` + lines.join('; ') + ')');
    } catch (err) { st.failed++; if (st.failed <= 20 || fresh(err)) H(`gpu draw: frag job ${w}x${h} not drawn: ${err.message} (` + lines.join('; ') + ')'); }
  }
  st.debugMem = (vcmd, fcmd) => {                               // tools: GPU memory view of a frame's TA/3D records
    const r = {}; const ta = vcmd ? recordOf(vcmd).record : null, f = fcmd ? recordOf(fcmd).record : null;
    const base = ta || f, c = ctxRoot(u32le(base, 4), u64le(base, ta ? 0xc8 : 0x1b0) & 0xffffffffffn);
    return { mem: gpuMem(c.root), ta, rec3d: f, usc: u64le(base, ta ? 0xc8 : 0x1b0) & 0xffffffffffn, vdm: ta ? u64le(ta, 0x88) & 0xffffffffffn : null, ctx: c.ctx };
  };
  st.lastBytes = () => { const L = st.last; if (!L || L.rt === null) return null; const S = L.surface, n = S && S.layout === 0 ? S.stride * S.h : S ? S.tilesX * S.tw * Math.ceil(S.h / S.th) * S.th * S.fmt.bpp : L.width * L.height * 4; return gpuMem(L.root).bytes(L.rt, n); };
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
  const JOB_TYPE = [0, 1, 3];                                      // a record's first word per pipe: vertex, 3D, compute (r157)
  const last = new Map(), lastW = new Map(), queued = new Map();
  // The firmware clears a ring entry soon after it takes it (backboardd's later frames: the entry reads all zero by the time the
  // consumed index moves), so each entry's command is captured when the AP queues it (write index +0x10), before the firmware runs.
  function capture() {
    if (!st.on || !g.running || fwRegs() === null) return;
    const S = rd(S_ADDR); if (!S) return;
    for (const i of [0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11]) {
      const sp = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!sp || !ring) continue;
      const wptr = Number((rd(sp + 0x10n, 4) ?? 0n) & 0xffn);
      if (!lastW.has(i)) { lastW.set(i, wptr); continue; }
      for (let k = lastW.get(i), n = 0; k !== wptr && n < 256; k = (k + 1) & 0xff, n++) {
        const e = ring + BigInt(k) * RING_STRIDE, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (DEBUG_RING) H(`gpu draw: queued ring ${i} entry ${k}: ` + [0, 4, 8, 12, 16, 20].map(o => (rd(e + BigInt(o), 4) ?? 0n).toString(16)).join(' '));
        if (lo !== null && hi !== null && (lo | hi) !== 0n) { queued.set(i + ':' + k, jobsOf((hi << 32n) | lo, Number(rd(e + 12n, 4) ?? 0n), JOB_TYPE[i % 3], rd(e + 20n, 4) === 1n)); }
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
    for (const i of [0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11]) {                 // vertex channels first (their triangles feed the 3D jobs), then frag
      const sp = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!sp || !ring) continue;
      const rptr = Number((rd(sp, 4) ?? 0n) & 0xffn);
      if (!last.has(i)) { last.set(i, rptr); continue; }        // entries consumed before we attached are not ours to draw
      for (let k = last.get(i), n = 0; k !== rptr && n < 256; k = (k + 1) & 0xff, n++) {
        const e = ring + BigInt(k) * RING_STRIDE, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (DEBUG_RING) H(`gpu draw: ring ${i} entry ${k}: ` + [0, 4, 8, 12, 16, 20].map(o => (rd(e + BigInt(o), 4) ?? 0n).toString(16)).join(' ') + ` (consumed index now ${rptr})`);
        const q = queued.get(i + ':' + k); queued.delete(i + ':' + k);
        const c0 = lo !== null && hi !== null ? (hi << 32n) | lo : 0n;
        const jobs = q !== undefined ? q : c0 ? jobsOf(c0, Number(rd(e + 12n, 4) ?? 0n), JOB_TYPE[i % 3], rd(e + 20n, 4) === 1n) : [];
        for (const job of Array.isArray(jobs) ? jobs : [jobs]) [st.vertex, st.draw, st.compute][i % 3](job);
      }
      last.set(i, rptr);
    }
  }
  const run0 = m.run.bind(m);
  m.run = max => { const s = run0(max); try { poll(); } catch (err) { H('gpu draw: ' + err.message); } return s; };
  st.poll = poll; st.draw = draw; st.vertex = vertex; st.compute = compute; st.fwPa = va => { fwRegs(); return pa(va); };
  // Snapshots: ring positions, queued commands, and triangles / 3D jobs waiting for their other half (a restored boot would otherwise lose a frame, and wait for it forever).
  const MAPS = { last, lastW, queued, heads, pending: st.pending, geometry: st.geometry }, COUNTS = ['jobs', 'drawn', 'failed', 'skipped', 'pixels', 'taJobs', 'taFailed', 'triangles', 'cpJobs', 'cpFailed'];
  (m.snapExtras = m.snapExtras || []).push({ name: 'gpuDraw',
    snapshot: () => ({ maps: Object.entries(MAPS).map(([k, v]) => [k, [...v]]), counts: COUNTS.map(k => st[k]) }),
    restore: x => { for (const [k, v] of x.maps) { if (!MAPS[k]) continue; MAPS[k].clear(); for (const [a, b] of v) MAPS[k].set(a, b); } COUNTS.forEach((k, i) => { st[k] = x.counts[i] || 0; }); } });
  H('gpu draw: ON. Vertex jobs run their vertex shaders and fragment jobs their clear/load, triangle and end-of-tile shader programs on the emulated GPU.');
  return st;
}
module.exports = { attachGpuDraw };
