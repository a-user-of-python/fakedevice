// gpu_capture.js: capture what `gputest clear` hands the GPU, for writing the command-stream front end (r134).
// Web page backdoor command `gpucapture` (embedded by build_site.mjs) and Node. From the krnl11# shell it types `gputest clear`,
// runs to "gt: commit", then watches the firmware's 12 pipe channels (fw global S = *(fw va 0xb2660), pair i at S+16*i: state, ring;
// state +0 = rptr, +0x10 = wptr; ring entry stride 24, cmd VA at +4/+8, as build/agx_cp.js) until the firmware has consumed the
// TA (vtx) and 3D (frag) entries. Then it dumps, read-only:
//   - the coprocessor's translation registers, S, every channel's state and ring entries;
//   - each consumed command struct and the known job structures (r126: TA job 0xffffffa003000000, 3D job 0xffffffa0030028c0,
//     work descriptors 0xffffffa00000a8c0, stamp objects 0xffffffa000008000 / 0xffffffa00000a860);
//   - everything those point to through the firmware's own page tables (two levels of pointers);
//   - GPU (user context) addresses found in them, translated through every candidate GPU page-table root found in the dumps
//     (16 KB pages; the root is the value whose table walk resolves the most candidates). That is where the encoder control
//     streams, shader binaries and render-target descriptors live.
// r137 (v4) adds: a trace of every register read/write the firmware makes on the GPU's hardware blocks and mailbox, from before
// gputest to 4e8 instructions after the job is taken (`MMIO ...` lines; polling repeats folded), and a walk of every GPU context's
// whole page table found in the context table (PA 0x913000000 in capture 3), saving every mapped page that is not all zero.
// Nothing is written to guest memory, firmware or kernel. The output is text: header lines, then `BLOCK <tag> va=.. pa=.. len=..`
// followed by base64 lines. It holds guest memory of the user's own boot: keep captures out of the repo.
// o: { uart(): string, log(line), pause(): Promise, cmd, commitMax, waitMax, header, maxBytes }
async function gpuCapture(m, o) {
  var st = {};
  try { return await gpuCaptureRun(m, o, st); } finally { if (st.stop) st.stop(); }
}
async function gpuCaptureRun(m, o, st) {
  o = o || {};
  var lines = [], log = function (s) { lines.push(s); if (o.log && s.indexOf('BLOCK ') !== 0 && s.length < 400) o.log(s); };
  var pause = o.pause || function () { return Promise.resolve(); };
  var hx = function (v) { return v === null || v === undefined ? '-' : '0x' + BigInt(v).toString(16); };
  var FF = (1n << 64n) - 1n, SLICE = 6e6;
  (o.header || []).forEach(log);
  var alive = function () { return m.status === 'ready' || m.status === 'wfi' || m.__hostStopped; };
  async function runFor(n, until) {
    var T = m.icount + n, k = 0;
    while (m.icount < T && alive()) {
      if (m.__hostStopped) { await new Promise(function (r) { setTimeout(r, 5); }); continue; }
      m.run(SLICE);
      if (until && until()) return true;
      if (++k % 4 === 0) await pause();
    }
    return false;
  }
  var g = m.dev && m.dev.gfxCpu;
  if (!g || !g.fw || !m.runCoproc) {
    log('STOP: the GPU coprocessor is not running. Boot from the IPSW (it carries the GPU firmware) on the fast (Wasm) engine.');
    return lines.join('\n');
  }
  // ---- memory access (read-only) ----
  var pa = function (va) { var o2 = null; m.runCoproc(0, function (c) { var p = BigInt.asUintN(64, BigInt(c.exports.krnl_debug_va2pa(BigInt.asUintN(64, BigInt(va))))); if (p !== FF) o2 = p; }); return o2; };
  var rdp = function (p, n) { try { return BigInt(m.readPhys(BigInt(p), n || 8)); } catch (e) { return null; } };
  var rdv = function (va, n) { var p = pa(va); return p === null ? null : rdp(p, n); };
  var bytesAt = function (p, len) {
    var out = new Uint8Array(len);
    if (m.readBlock) { try { out.set(m.readBlock(BigInt(p), len)); return out; } catch (e) { /* fall back */ } }
    for (var i = 0; i < len; i += 8) { var v = rdp(BigInt(p) + BigInt(i), 8) || 0n; for (var b = 0; b < 8 && i + b < len; b++) out[i + b] = Number((v >> BigInt(8 * b)) & 0xffn); }
    return out;
  };
  var u64s = function (buf) { var r = []; for (var i = 0; i + 8 <= buf.length; i += 8) { var v = 0n; for (var b = 7; b >= 0; b--) v = (v << 8n) | BigInt(buf[i + b]); r.push(v); } return r; };
  var b64 = function (buf) {
    var s = '', CH = 0x8000; for (var i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return typeof btoa === 'function' ? btoa(s) : Buffer.from(buf).toString('base64');
  };
  var sysreg = function (key) { var v = null; m.runCoproc(0, function (c) { if (c.exports.krnl_get_sysreg) v = BigInt.asUintN(64, BigInt(c.exports.krnl_get_sysreg(key))); }); return v; };
  var K = function (op0, op1, crn, crm, op2) { return (op0 << 14) | (op1 << 11) | (crn << 7) | (crm << 3) | op2; };
  var u = function () { return o.uart ? o.uart() : ''; };

  // ---- the pipe channels ----
  var S_ADDR = 0xffffff80000b2660n, names = ['vtx', 'frag', 'comp'];
  var channels = function () {
    var S = rdv(S_ADDR, 8), out = [];
    if (!S) return { S: null, ch: out };
    for (var i = 0; i < 12; i++) {
      var st = rdv(S + BigInt(16 * i), 8), ring = rdv(S + BigInt(16 * i + 8), 8);
      out.push({ i: i, pipe: i / 3 | 0, kind: names[i % 3], st: st, ring: ring,
        rptr: st ? Number(rdv(st, 4) || 0n) : null, wptr: st ? Number(rdv(st + 0x10n, 4) || 0n) : null });
    }
    return { S: S, ch: out };
  };
  var chLine = function (c) { return c.ch.map(function (x) { return x.pipe + x.kind + ' r' + x.rptr + '/w' + x.wptr; }).join(' '); };

  log('boot: icount ' + m.icount + ', gpu firmware ' + (g.fw ? 'loaded' : 'missing') + ', mailbox ' + (g.mbox ? 'real' : 'scripted') +
      ', GPU shortcut ' + (g.shortcut && g.shortcut.on ? 'on' : 'off'));
  // the r133 GPU shortcut edits the firmware's completion records; keep it out of the capture and put it back afterwards
  var scWas = g.shortcut ? g.shortcut.on : undefined;
  if (g.shortcut && g.shortcut.on) { g.shortcut.on = false; log('GPU shortcut switched off for the capture'); }
  var c0 = channels();
  log('channels before: S ' + hx(c0.S) + ' ' + chLine(c0));
  // r137: trace the firmware's register reads and writes on the GPU's hardware blocks (build/agx_hw.js) and its mailbox, from before
  // the job to after it. The hardware that draws is what the firmware programs here; the trace shows which registers start a job.
  // Repeats of the same access with the same value (polling) are folded into one line with a count.
  var mm = [], mmOn = true, MM_MAX = Number(o.mmioMax || 40000), mmLost = 0, hooked = [];
  var mmRec = function (rw, d, off, v) {
    if (!mmOn) return;
    var last = mm[mm.length - 1], vv = BigInt.asUintN(64, BigInt(v || 0));
    if (last && last.rw === rw && last.d === d.name && last.off === off && last.v === vv) { last.n++; return; }
    if (mm.length >= MM_MAX) { mmLost++; return; }
    mm.push({ ic: m.icount, rw: rw, d: d.name || '?', base: d.base, off: off, v: vv, n: 1 });
  };
  ((m.coproc && m.coproc.devices) || (g.hw && g.hw.blocks) || []).forEach(function (d) {
    if (!d || typeof d.read !== 'function' || typeof d.write !== 'function') return;
    var own = { r: Object.prototype.hasOwnProperty.call(d, 'read') ? d.read : null, w: Object.prototype.hasOwnProperty.call(d, 'write') ? d.write : null };
    var r0 = d.read, w0 = d.write;
    d.read = function (off, size) { var v = r0.call(d, off, size); mmRec('r', d, Number(off), v); return v; };
    d.write = function (off, val, size) { mmRec('w', d, Number(off), val); return w0.call(d, off, val, size); };
    hooked.push([d, own]);
  });
  st.stop = function () {
    mmOn = false;
    hooked.forEach(function (h) { if (h[1].r) h[0].read = h[1].r; else delete h[0].read; if (h[1].w) h[0].write = h[1].w; else delete h[0].write; });
    hooked = [];
  };
  log('register trace on ' + hooked.length + ' GPU-side device(s): ' + hooked.map(function (h) { return (h[0].name || '?') + '@' + hx(h[0].base); }).join(' '));
  if (!o.skipGputest && u().lastIndexOf('gt: commit') <= u().lastIndexOf('krnl11#')) {   // r139: a commit from an earlier gputest run (before the latest prompt) doesn't count
    if (u().indexOf('krnl11#') < 0) { log('STOP: no krnl11# shell prompt yet. Let the boot reach the shell first.'); if (scWas !== undefined) g.shortcut.on = scWas; return lines.join('\n'); }
    var cmd = o.cmd || 'gputest clear', u0 = u().length;
    log('typing `' + cmd + '` and running to "gt: commit"');
    m.queueUartRx(cmd + '\n');
    await runFor(Number(o.commitMax || 2e10), function () { var t = u().slice(u0); return t.indexOf('gt: commit') >= 0 || t.indexOf('panic(') >= 0 || t.indexOf('krnl11#') >= 0; });   // r139: the prompt coming back means gputest exited early
    log('gputest output: ' + JSON.stringify(u().slice(u0).slice(-600)));
    if (u().slice(u0).indexOf('gt: commit') < 0) { log('STOP: gputest did not reach "gt: commit" (icount ' + m.icount + ', status ' + m.status + ')'); if (scWas !== undefined) g.shortcut.on = scWas; return lines.join('\n'); }
  }
  log('at gt: commit, icount ' + m.icount + '; channels ' + chLine(channels()));
  // watch for the firmware to consume ring entries (rptr moving) on any channel
  var seen = {}, consumed = [];
  var startR = {}; c0.ch.forEach(function (x) { startR[x.i] = x.rptr; });
  var scan = function () {
    var c = channels(); if (!c.S) return false;
    c.ch.forEach(function (x) {
      if (x.rptr === null || !x.ring) return;
      for (var k = startR[x.i] || 0; k !== x.rptr && consumed.length < 32; k = (k + 1) & 0xff) {
        var key = x.i + ':' + k; if (seen[key]) continue; seen[key] = 1;
        var e = x.ring + BigInt(k) * 24n, lo = rdv(e + 4n, 4), hi = rdv(e + 8n, 4);
        consumed.push({ ch: x, index: k, entryVA: e, cmdVA: lo === null || hi === null ? null : (hi << 32n) | lo, ic: m.icount });
      }
    });
    var kinds = {}; consumed.forEach(function (j) { kinds[j.ch.kind] = 1; });
    return kinds.vtx && kinds.frag;
  };
  var gotBoth = scan() || await runFor(Number(o.waitMax || 1.5e9), scan);   // o.skipGputest (Node tests): no shell, dump only
  var c1 = channels();
  log('after wait: icount ' + m.icount + ', status ' + m.status + ', both TA and 3D consumed: ' + (gotBoth ? 'yes' : 'NO') + '; channels ' + chLine(c1));
  consumed.forEach(function (j) { log('consumed: pipe ' + j.ch.pipe + ' ' + j.ch.kind + ' entry ' + j.index + ' at ' + hx(j.entryVA) + ' cmd ' + hx(j.cmdVA) + ' (ic ' + j.ic + ')'); });
  // keep tracing a while after the firmware took the job: the hardware kick (if any) and what the firmware does when nothing finishes
  if (gotBoth && Number(o.after === undefined ? 4e8 : o.after) > 0) {
    var ic0 = m.icount, u1 = u().length;
    await runFor(Number(o.after === undefined ? 4e8 : o.after), function () { return u().slice(u1).indexOf('panic(') >= 0; });
    log('ran ' + (m.icount - ic0) + ' more instructions after the job was taken; status ' + m.status + '; new uart ' + JSON.stringify(u().slice(u1).slice(-300)));
  }
  st.stop();
  var mmW = mm.filter(function (e) { return e.rw === 'w'; }).length;
  log('register trace: ' + mm.length + ' line(s) (' + mmW + ' writes), ' + mmLost + ' dropped over the cap');
  mm.forEach(function (e) {
    lines.push('MMIO ic=' + e.ic + ' ' + e.rw + ' ' + e.d + '@' + hx(e.base) + '+0x' + e.off.toString(16) + ' = ' + hx(e.v) + (e.n > 1 ? ' x' + e.n : ''));
  });

  // ---- translation registers ----
  var regs = { TTBR0: sysreg(K(3, 0, 2, 0, 0)), TTBR1: sysreg(K(3, 0, 2, 0, 1)), TCR: sysreg(K(3, 0, 2, 0, 2)), SCTLR: sysreg(K(3, 0, 1, 0, 0)), MAIR: sysreg(K(3, 0, 10, 2, 0)) };
  log('coproc regs: ' + Object.keys(regs).map(function (k) { return k + ' ' + hx(regs[k]); }).join(', '));

  // the GPU page-table walker below, checked against the core's own walk of the firmware's tables (TTBR1, same 16 KB format)
  var isDramPa = function (v) { return v >= 0x800000000n && v < 0x1000000000n; };
  // GPU page tables: 16 KB granule, descriptors with bits 1:0 = 3 (table/page) or 1 (block); output address bits 47:14
  var OA = 0x0000ffffffffc000n;
  var walk = function (root, va) {
    // root as the level-1 table of a 39-bit (index va[38:36]) or 40-bit (va[39:36]) space, or the level-0 table of a 48-bit space
    var tryFrom = function (t, lvls, topMask) {
      for (var L = 0; L < lvls.length; L++) {
        var sh = BigInt(lvls[L]), idx = (va >> sh) & (L === 0 ? topMask : 0x7ffn), d = rdp(t + idx * 8n, 8);
        if (d === null || (d & 1n) === 0n) return null;
        if (L === lvls.length - 1) return (d & 3n) === 3n ? (d & OA) | (va & 0x3fffn) : null;
        if ((d & 3n) === 1n) { var bsz = 1n << sh; return (d & OA & ~(bsz - 1n)) | (va & (bsz - 1n)); }
        t = d & OA; if (!isDramPa(t)) return null;
      }
      return null;
    };
    return tryFrom(root, [36, 25, 14], 7n) || tryFrom(root, [36, 25, 14], 0xfn) || tryFrom(root, [47, 36, 25, 14], 1n);
  };
  if (regs.TTBR1) {
    var okW = 0, badW = [];
    [S_ADDR, 0xffffff8000030b50n, 0xffffff800000cc88n, 0xffffff8000048088n].forEach(function (va) {
      var a = walk(regs.TTBR1 & 0x0000fffffffff000n, va), b = pa(va);
      if (a !== null && a === b) okW++; else badW.push(hx(va) + ' walk ' + hx(a) + ' core ' + hx(b));
    });
    log('page-table walker self-check on the firmware tables: ' + okW + '/4 match' + (badW.length ? ' (' + badW.join('; ') + ')' : ''));
  }
  // ---- dump ----
  var maxBytes = Number(o.maxBytes || 14 * 1024 * 1024), total = 0, blocks = [], dumpedPa = {};
  var emit = function (tag, va, p, buf) {
    total += buf.length;
    log('BLOCK ' + tag + ' va=' + hx(va) + ' pa=' + hx(p) + ' len=0x' + buf.length.toString(16));
    var s = b64(buf); for (var i = 0; i < s.length; i += 120) lines.push(s.slice(i, i + 120));
    blocks.push({ tag: tag, va: va, pa: p, buf: buf });
  };
  // dump len bytes at a firmware VA (page by page, since pages need not be contiguous)
  var dumpFw = function (tag, va, len) {
    va = BigInt(va); var end = va + BigInt(len), cur = va, n = 0;
    while (cur < end && total < maxBytes) {
      var pg = cur & ~0x3fffn, nextPg = pg + 0x4000n, take = (nextPg < end ? nextPg : end) - cur;
      var p = pa(cur);
      if (p !== null) {
        var key = (p & ~0xfffn).toString(16) + ':' + tag;
        if (!dumpedPa[p.toString(16)]) { dumpedPa[p.toString(16)] = 1; emit(tag, cur, p, bytesAt(p, Number(take))); n++; }
      } else log('unmapped: ' + tag + ' ' + hx(cur));
      cur += take;
    }
    return n;
  };
  dumpFw('fw.S', c1.S || 0n, 0xc0);
  c1.ch.forEach(function (x) {
    if (x.st) dumpFw('fw.ch' + x.i + '.state', x.st, 0x40);
    if (x.ring) dumpFw('fw.ch' + x.i + '.ring', x.ring, 24 * 8);
  });
  var cmdSeen = {};
  consumed.forEach(function (j) { if (j.cmdVA && !cmdSeen[j.cmdVA]) { cmdSeen[j.cmdVA] = 1; dumpFw('cmd.' + j.ch.kind + j.ch.pipe, j.cmdVA, 0x1000); } });
  c1.ch.forEach(function (x) {   // every filled entry of every ring (entry: +0 type, +4 command VA, +12 sequence, +20 valid)
    if (!x.ring) return;
    for (var k = 0; k < 8; k++) {
      var e = x.ring + BigInt(24 * k), lo = rdv(e + 4n, 4), hi = rdv(e + 8n, 4);
      if (lo === null || hi === null || (lo === 0n && hi === 0n)) continue;
      var cv = (hi << 32n) | lo; if (cmdSeen[cv]) continue; cmdSeen[cv] = 1;
      log('ring entry: pipe ' + x.pipe + ' ' + x.kind + ' entry ' + k + ' cmd ' + hx(cv)); dumpFw('cmd.' + x.kind + x.pipe + '.e' + k, cv, 0x1000);
    }
  });
  [['job.ta', 0xffffffa003000000n, 0x2000], ['job.3d', 0xffffffa0030028c0n, 0x2000], ['work', 0xffffffa00000a8c0n, 0x400],
   ['stamp.ta', 0xffffffa000008000n, 0x200], ['stamp.3d', 0xffffffa00000a860n, 0x200]].forEach(function (b) { dumpFw(b[0], b[1], b[2]); });
  (o.extra || []).forEach(function (b) { dumpFw(b[0], b[1], b[2]); });
  // pointer chase through the firmware's tables, two levels
  // follow pointers into the shared region (0xffffffa0_xxxxxxxx) only: the firmware's own code/data (0xffffff80...) is Apple's binary
  var isFwVa = function (v) { return (v >> 36n) === 0xffffffan; };
  var isGpuVa = function (v) { return v >= 0x1000000n && v < (1n << 40n) && (v & 3n) === 0n; };
  var fwSeen = {}, gpuVas = {}, rootCands = {};
  var harvest = function (bl) {
    var vs = u64s(bl.buf), found = [];
    vs.forEach(function (v, i) {
      if (isFwVa(v)) { if (!fwSeen[v]) { fwSeen[v] = 1; found.push(v); } }
      else if (isGpuVa(v)) gpuVas[v] = (gpuVas[v] || '') ? gpuVas[v] : bl.tag + '+0x' + (i * 8).toString(16);
      var r = v & 0x0000ffffffffc000n;
      if (isDramPa(r) && (v & 0x3ffen) === 0n) rootCands[r] = (rootCands[r] || 0) + 1;
    });
    return found;
  };
  var level = blocks.slice();
  for (var depth = 1; depth <= 2 && total < maxBytes; depth++) {
    var ptrs = []; level.forEach(function (bl) { ptrs = ptrs.concat(harvest(bl)); });
    var before = blocks.length;
    ptrs.slice(0, 200).forEach(function (v) { if (total < maxBytes) dumpFw('ptr' + depth, v & ~0xfffn, 0x1000); });
    level = blocks.slice(before);
  }
  level.forEach(harvest);
  [regs.TTBR0, regs.TTBR1].forEach(function (t) { if (t) { var r = t & 0x0000fffffffff000n; if (isDramPa(r)) rootCands[r] = (rootCands[r] || 0) + 1; } });
  // the GPU's context table (TTBAT): each context holds {TTBR0, TTBR1}; the firmware's context carries the firmware's TTBR1. Find
  // every DRAM word that points at the firmware's root table and offer the 16-byte-aligned words around it as user roots.
  var ttbatHits = [];
  if (regs.TTBR1 && !o.noTtbatScan) {
    var tb = regs.TTBR1 & 0x0000ffffffffc000n, tLo = Number(tb & 0xffffc000n), tHi = Number(tb >> 32n), hits = [], CH = 1 << 20;
    var scanEnd = BigInt(o.scanEnd || 0x940000000), t0s = Date.now();
    for (var a = 0x800000000n; a < scanEnd && hits.length < 64; a += BigInt(CH)) {
      var blk = bytesAt(a, CH), w = new Uint32Array(blk.buffer, blk.byteOffset, CH >> 2);
      for (var q = 0; q < w.length; q += 2) if (w[q + 1] === tHi && ((w[q] & 0xffffc000) >>> 0) === tLo) hits.push(a + BigInt(q * 4));
      if (((a - 0x800000000n) / BigInt(CH)) % 256n === 0n) await pause();
    }
    ttbatHits = hits;
    log('context-table search: ' + hits.length + ' word(s) point at the firmware root ' + hx(tb) + ' (' + Math.round((Date.now() - t0s) / 1000) + ' s): ' + hits.slice(0, 16).map(hx).join(' '));
    // the firmware's carveout (0x91xxxxxxx, next to its tables) first: capture 2 found the likely table at 0x913000008, hit 12 of 12
    hits.sort(function (x, y) { var hx2 = x >= 0x910000000n, hy = y >= 0x910000000n; return hx2 === hy ? (x < y ? -1 : 1) : (hx2 ? -1 : 1); });
    hits.slice(0, 16).forEach(function (h) {
      var pg = h & ~0x3fffn; if (dumpedPa[pg.toString(16)]) return; dumpedPa[pg.toString(16)] = 1;
      var buf = bytesAt(pg, 0x4000); emit('ttbat? (hit pa ' + hx(h) + ')', 0n, pg, buf);
      u64s(buf).forEach(function (v) { var r = v & 0x0000ffffffffc000n; if (isDramPa(r)) rootCands[r] = (rootCands[r] || 0) + 1; });
    });
  }
  // the firmware's own tables (TTBR1 tree) are not GPU user-context roots: an L3 table of pages reads like a root full of tables
  var fwTables = {};
  if (regs.TTBR1) {
    var stackT = [[regs.TTBR1 & 0x0000fffffffff000n, 0]];
    while (stackT.length && Object.keys(fwTables).length < 4096) {
      var tt = stackT.pop(); if (fwTables[tt[0]]) continue; fwTables[tt[0]] = 1;
      if (tt[1] >= 2) continue;
      u64s(bytesAt(tt[0], 0x4000)).forEach(function (d) { if ((d & 3n) === 3n && isDramPa(d & OA)) stackT.push([d & OA, tt[1] + 1]); });
    }
  }
  Object.keys(fwTables).forEach(function (t) { delete rootCands[t]; });
  // r137: every GPU context in the context table ({TTBR0, TTBR1} pairs, TTBR1 = the firmware's root): walk the whole TTBR0 tree and
  // save every mapped page that is not all zero (capture 3: GPU pointers inside GPU memory are packed, so chasing them missed pages)
  var ctxs = [], ctxSeen = {};
  if (regs.TTBR1) {
    var tb2 = regs.TTBR1 & 0x0000ffffffffc000n;
    ttbatHits.filter(function (h) { return h >= 0x910000000n; }).forEach(function (h) {
      var pg = h & ~0x3fffn, ws = u64s(bytesAt(pg, 0x4000));
      for (var i = 0; i + 1 < ws.length; i += 2) {
        if ((ws[i + 1] & 0x0000ffffffffc000n) !== tb2) continue;
        var r0 = ws[i] & 0x0000ffffffffc000n;
        if (!r0 || !isDramPa(r0) || fwTables[r0] || ctxSeen[r0]) continue;
        ctxSeen[r0] = 1; ctxs.push({ ctx: i >> 1, table: pg, ttbr0: ws[i], root: r0 });
      }
    });
  }
  (o.ctxRoots || []).forEach(function (r) { ctxs.push({ ctx: 'T', table: 0n, ttbr0: BigInt(r), root: BigInt(r) & 0x0000ffffffffc000n }); });   // Node tests only
  log('GPU contexts with their own tables: ' + (ctxs.length ? ctxs.map(function (c) { return 'ctx' + c.ctx + ' TTBR0 ' + hx(c.ttbr0) + ' (table ' + hx(c.table) + ')'; }).join(', ') : 'none'));
  var leaves = function (root, cap) {
    var out = [], l1 = u64s(bytesAt(root, 0x4000));
    for (var i = 0; i < 16 && out.length < cap; i++) {
      var d1 = l1[i]; if ((d1 & 3n) !== 3n || !isDramPa(d1 & OA)) continue;
      var l2 = u64s(bytesAt(d1 & OA, 0x4000));
      for (var j = 0; j < 2048 && out.length < cap; j++) {
        var d2 = l2[j]; if ((d2 & 1n) === 0n) continue;
        var va2 = (BigInt(i) << 36n) | (BigInt(j) << 25n);
        if ((d2 & 3n) === 1n) { out.push({ va: va2, pa: d2 & OA & ~((1n << 25n) - 1n), block: true }); continue; }
        if (!isDramPa(d2 & OA)) continue;
        var l3 = u64s(bytesAt(d2 & OA, 0x4000));
        for (var k = 0; k < 2048; k++) { var d3 = l3[k]; if ((d3 & 3n) === 3n) out.push({ va: va2 | (BigInt(k) << 14n), pa: d3 & OA, d: d3 }); }
      }
    }
    return out;
  };
  for (var ci = 0; ci < ctxs.length; ci++) {
    var cx = ctxs[ci], lv = leaves(cx.root, Number(o.ctxPagesMax || 20000)), zero = 0, saved = 0, already = 0, io = 0, runs = [], cur2 = null;
    lv.forEach(function (e) {
      var nz = false;
      if (!e.block && !isDramPa(e.pa)) io++;   // device registers mapped into the context: never read them (reads can have side effects)
      else if (!e.block) {
        var buf = bytesAt(e.pa, 0x4000); for (var q = 0; q < buf.length; q++) if (buf[q]) { nz = true; break; }
        if (!nz) zero++;
        else if (dumpedPa[e.pa.toString(16)]) already++;
        else if (total < maxBytes) { dumpedPa[e.pa.toString(16)] = 1; emit('gpu ctx' + cx.ctx + ' page (pte ' + hx(e.d) + ')', e.va, e.pa, buf); saved++; }
      }
      if (cur2 && e.va === cur2.end) { cur2.end += 0x4000n; cur2.n++; if (nz) cur2.nz++; }
      else { cur2 = { start: e.va, end: e.va + (e.block ? (1n << 25n) : 0x4000n), n: 1, nz: nz ? 1 : 0, block: !!e.block }; runs.push(cur2); }
      if (cur2.block) cur2 = null;
    });
    log('ctx' + cx.ctx + ' root ' + hx(cx.root) + ': ' + lv.length + ' mapped page(s), ' + zero + ' all zero, ' + saved + ' saved, ' + already + ' saved earlier, ' + io + ' device pages not read' + (total >= maxBytes ? ' (size cap reached)' : ''));
    runs.slice(0, 400).forEach(function (r) { log('  ctx' + cx.ctx + ' map ' + hx(r.start) + '-' + hx(r.end) + (r.block ? ' (32 MB block)' : ' ' + r.n + ' page(s), ' + r.nz + ' not zero')); });
    if (runs.length > 400) log('  ... ' + (runs.length - 400) + ' more ranges');
  }
  var gva = Object.keys(gpuVas).map(function (s) { return BigInt(s); });
  var roots = Object.keys(rootCands).map(function (s) { return BigInt(s); }).filter(function (r) {
    var e = u64s(bytesAt(r, 64)), ok = 0, bad = 0;
    e.forEach(function (d) { if (d === 0n) return; if ((d & 3n) === 3n && isDramPa(d & OA)) ok++; else bad++; });
    return ok > 0 && bad === 0;
  });
  log('gpu VA candidates: ' + gva.length + ', page-table root candidates: ' + roots.length + ' of ' + Object.keys(rootCands).length + ' DRAM pointers (firmware tables excluded: ' + Object.keys(fwTables).length + ')');
  var ranked = roots.map(function (r) {
    var hits = 0; gva.slice(0, 400).forEach(function (v) { if (walk(r, v) !== null) hits++; });
    if (hits) log('root ' + hx(r) + ': resolves ' + hits + ' of ' + Math.min(400, gva.length));
    return [r, hits];
  }).filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
  ranked.forEach(function (x) {
    var root = x[0], done = {}, n = 0;
    gva.sort(function (a, b) { return a < b ? -1 : 1; }).forEach(function (v) {
      if (total >= maxBytes) return;
      var pg = v & ~0x3fffn; if (done[pg]) return; done[pg] = 1;
      var p = walk(root, pg); if (p === null) return;
      if (dumpedPa[p.toString(16)]) return; dumpedPa[p.toString(16)] = 1;
      emit('gpu root ' + hx(root) + ' (ref ' + gpuVas[v] + ')', pg, p, bytesAt(p, 0x4000)); n++;
    });
    for (var round = 1; round <= 2 && total < maxBytes; round++) {   // GPU addresses inside the GPU pages (control streams -> shaders, descriptors, targets)
      var more = {}, m2 = 0;
      blocks.filter(function (bl) { return bl.tag.indexOf('gpu ') === 0 && !bl.chased; }).forEach(function (bl) {
        bl.chased = true;
        u64s(bl.buf).forEach(function (v, i) { if (isGpuVa(v) && !done[v & ~0x3fffn] && !more[v & ~0x3fffn]) more[v & ~0x3fffn] = bl.tag.split(' (')[0] + ' ' + hx(bl.va) + '+0x' + (i * 8).toString(16); });
      });
      Object.keys(more).slice(0, 300).forEach(function (k) {
        if (total >= maxBytes) return;
        var pg = BigInt(k); done[pg] = 1; var p = walk(root, pg); if (p === null) return;
        if (dumpedPa[p.toString(16)]) return; dumpedPa[p.toString(16)] = 1;
        emit('gpu root ' + hx(root) + ' chase' + round + ' (ref ' + more[k] + ')', pg, p, bytesAt(p, 0x4000)); m2++;
      });
      log('gpu chase round ' + round + ' through root ' + hx(root) + ': ' + m2 + ' pages');
    }
    log('gpu pages dumped through root ' + hx(root) + ': ' + n);
  });
  if (!ranked.length) log('no GPU page-table root resolved any candidate; the GPU-side buffers are not in this capture');
  log('capture: ' + blocks.length + ' blocks, ' + total + ' bytes' + (total >= maxBytes ? ' (hit the size cap)' : ''));
  if (scWas !== undefined) g.shortcut.on = scWas;
  log('new uart since start: ' + JSON.stringify(u().slice(-400)));
  return lines.join('\n');
}
if (typeof module !== 'undefined') module.exports = { gpuCapture: gpuCapture };
