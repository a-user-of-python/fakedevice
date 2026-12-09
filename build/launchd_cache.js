// launchd_cache.js: add launchd jobs to iOS's signed launchd job cache, in memory (node and the page share it).
// A release launchd takes its jobs only from /System/Library/xpc/launchd.plist, validated by launchd_cache_loader
// through launchd.plist.sig: an ad-hoc superblob whose SHA-256 CodeDirectory's cdhash (sha256(CD)[:20]) must be in
// a trust cache (STAGE5-LOG r58). This re-encodes the cache with the jobs added (padded to the same size, so the
// file's extent and inode stay put), re-hashes both CodeDirectories, and returns the new cdhash for our own
// trust-cache module. Apple's bytes stay on the visitor's machine: the page runs this over its own IPSW image.
(function (root) {
  'use strict';
  // ---- hashes ----
  function sha(bytes, algo) {
    const K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    const n = bytes.length, tot = ((n + 9 + 63) >> 6) << 6, b = new Uint8Array(tot);
    b.set(bytes); b[n] = 0x80;
    const dv = new DataView(b.buffer); dv.setUint32(tot - 4, (n * 8) >>> 0); dv.setUint32(tot - 8, Math.floor(n / 0x20000000));
    const w = new Uint32Array(80), r = (x, k) => (x >>> k) | (x << (32 - k));
    if (algo === 1) {
      let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
      for (let o = 0; o < tot; o += 64) {
        for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + 4 * i);
        for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
        let [a, bb, c, d, e] = h;
        for (let i = 0; i < 80; i++) {
          const f = i < 20 ? (bb & c) | (~bb & d) : i < 40 ? bb ^ c ^ d : i < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d;
          const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
          const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0; e = d; d = c; c = (bb << 30) | (bb >>> 2); bb = a; a = t;
        }
        h = [(h[0] + a) >>> 0, (h[1] + bb) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0, (h[4] + e) >>> 0];
      }
      const out = new Uint8Array(20), ov = new DataView(out.buffer); h.forEach((x, i) => ov.setUint32(4 * i, x)); return out;
    }
    let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (let o = 0; o < tot; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + 4 * i);
      for (let i = 16; i < 64; i++) { const a = w[i - 15], c = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) >>> 0; }
      let [a, bb, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = (hh + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
      }
      h = h.map((x, i) => (x + [a, bb, c, d, e, f, g, hh][i]) >>> 0);
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer); h.forEach((x, i) => ov.setUint32(4 * i, x)); return out;
  }

  // ---- binary plist (bplist00) ----
  // Values: objects, arrays, strings, numbers (integers as BigInt or Number), booleans, Uint8Array (data),
  // {$real: x}, {$date: x}, {$uid: n}. Dicts keep their key order.
  function bplistRead(b) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), L = b.length;
    const osz = b[L - 26], rsz = b[L - 25], nobj = Number(dv.getBigUint64(L - 24)), top = Number(dv.getBigUint64(L - 16)), tbl = Number(dv.getBigUint64(L - 8));
    const uint = (o, s) => { let v = 0; for (let i = 0; i < s; i++) v = v * 256 + b[o + i]; return v; };
    const offs = []; for (let i = 0; i < nobj; i++) offs.push(uint(tbl + i * osz, osz));
    const memo = new Map();
    function obj(ix) {
      if (memo.has(ix)) return memo.get(ix);
      let o = offs[ix]; const m = b[o], hi = m >> 4, lo = m & 15; let v;
      const len = () => { if (lo !== 15) { o += 1; return lo; } const s = 1 << (b[o + 1] & 15); const n = uint(o + 2, s); o += 2 + s; return n; };
      if (m === 0x08) v = false; else if (m === 0x09) v = true; else if (m === 0x00) v = null;
      else if (hi === 1) { const s = 1 << lo; v = s === 8 ? dv.getBigInt64(o + 1) : s === 16 ? dv.getBigUint64(o + 9) : BigInt(uint(o + 1, s)); }
      else if (hi === 2) v = { $real: lo === 3 ? dv.getFloat64(o + 1) : dv.getFloat32(o + 1) };
      else if (m === 0x33) v = { $date: dv.getFloat64(o + 1) };
      else if (hi === 4) { const n = len(); v = b.slice(o, o + n); }
      else if (hi === 5) { const n = len(); v = String.fromCharCode(...b.subarray(o, o + n)); }
      else if (hi === 6) { const n = len(); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint16(o + 2 * i)); v = s; v = { $utf16: s }; }
      else if (hi === 8) v = { $uid: uint(o + 1, lo + 1) };
      else if (hi === 0xA) { const n = len(); v = []; memo.set(ix, v); for (let i = 0; i < n; i++) v.push(obj(uint(o + i * rsz, rsz))); }
      else if (hi === 0xD) {
        const n = len(); v = new Map(); memo.set(ix, v);
        for (let i = 0; i < n; i++) { const k = obj(uint(o + i * rsz, rsz)); v.set(typeof k === 'object' ? k.$utf16 : k, obj(uint(o + (n + i) * rsz, rsz))); }
      } else throw new Error('bplist: marker 0x' + m.toString(16));
      memo.set(ix, v); return v;
    }
    return obj(top);
  }
  function bplistWrite(top) {
    const objs = [], ids = new Map();       // scalars uniqued by encoding; containers by identity
    const enc = [];
    const lenHdr = (hi, n) => n < 15 ? [(hi << 4) | n] : [(hi << 4) | 15, ...intBytes(n)];
    function intBytes(n) {
      n = BigInt(n);
      if (n >= 0n && n < 0x100n) return [0x10, Number(n)];
      if (n >= 0n && n < 0x10000n) return [0x11, Number(n >> 8n), Number(n & 0xFFn)];
      if (n >= 0n && n < 0x100000000n) { const r = [0x12]; for (let i = 3; i >= 0; i--) r.push(Number((n >> BigInt(8 * i)) & 0xFFn)); return r; }
      const r = [0x13]; const u = BigInt.asUintN(64, n); for (let i = 7; i >= 0; i--) r.push(Number((u >> BigInt(8 * i)) & 0xFFn)); return r;
    }
    function add(v) {
      if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array) && !('$real' in v) && !('$date' in v) && !('$uid' in v) && !('$utf16' in v)) {
        if (ids.has(v)) return ids.get(v);
        const ix = objs.length; ids.set(v, ix); objs.push(null);
        if (Array.isArray(v)) { const refs = v.map(add); objs[ix] = { t: 'a', refs }; }
        else { const ents = v instanceof Map ? [...v] : Object.entries(v); const kr = ents.map(e => add(e[0])), vr = ents.map(e => add(e[1])); objs[ix] = { t: 'd', kr, vr }; }
        return ix;
      }
      let bytes; const tag = (k) => v !== null && typeof v === 'object' && k in v;
      if (v === true) bytes = [0x09]; else if (v === false) bytes = [0x08];
      else if (typeof v === 'bigint' || (typeof v === 'number' && Number.isInteger(v))) bytes = intBytes(v);
      else if (typeof v === 'number' || tag('$real')) { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, typeof v === 'number' ? v : v.$real); bytes = [0x23, ...new Uint8Array(d.buffer)]; }
      else if (tag('$date')) { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v.$date); bytes = [0x33, ...new Uint8Array(d.buffer)]; }
      else if (tag('$uid')) bytes = [0x80, v.$uid];
      else if (v instanceof Uint8Array) bytes = [...lenHdr(4, v.length), ...v];
      else if (typeof v === 'string' && /^[\x00-\x7f]*$/.test(v)) bytes = [...lenHdr(5, v.length), ...[...v].map(c => c.charCodeAt(0))];
      else { const s = typeof v === 'string' ? v : v.$utf16; const u = []; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); u.push(c >> 8, c & 255); } bytes = [...lenHdr(6, s.length), ...u]; }
      const key = bytes.join(',');
      if (ids.has(key)) return ids.get(key);
      const ix = objs.length; ids.set(key, ix); objs.push({ t: 's', bytes }); return ix;
    }
    const topIx = add(top), n = objs.length;
    const rsz = n < 256 ? 1 : n < 65536 ? 2 : 4;
    const ref = x => { const r = []; for (let i = rsz - 1; i >= 0; i--) r.push((x >>> (8 * i)) & 255); return r; };
    const parts = [[0x62, 0x70, 0x6c, 0x69, 0x73, 0x74, 0x30, 0x30]]; let pos = 8; const offs = [];
    for (const o of objs) {
      offs.push(pos); let bytes;
      if (o.t === 's') bytes = o.bytes;
      else if (o.t === 'a') bytes = [...lenHdr(0xA, o.refs.length), ...o.refs.flatMap(ref)];
      else bytes = [...lenHdr(0xD, o.kr.length), ...o.kr.flatMap(ref), ...o.vr.flatMap(ref)];
      parts.push(bytes); pos += bytes.length;
    }
    const tbl = pos, osz = tbl < 256 ? 1 : tbl < 65536 ? 2 : tbl < 2 ** 24 ? 3 : 4;
    const out = new Uint8Array(tbl + n * osz + 32); let p = 0;
    for (const x of parts) { out.set(x, p); p += x.length; }
    for (const o of offs) { for (let i = osz - 1; i >= 0; i--) out[p++] = (o >>> (8 * i)) & 255; }
    const dv = new DataView(out.buffer); out[p + 6] = osz; out[p + 7] = rsz;
    dv.setBigUint64(p + 8, BigInt(n)); dv.setBigUint64(p + 16, BigInt(topIx)); dv.setBigUint64(p + 24, BigInt(tbl));
    return out;
  }

  // ---- the cache edit ----
  // cache: the stock launchd.plist bytes (any length >= codeLimit), sig: launchd.plist.sig bytes,
  // jobs: [{ path: '/System/Library/LaunchDaemons/x.plist', job: <Map|object> }]. Returns { plist, sig, cdhash }.
  function addJobs(cache, sig, jobs) {
    const sv = new DataView(sig.buffer, sig.byteOffset, sig.byteLength);
    if (sv.getUint32(0) !== 0xfade0cc0) throw new Error('launchd cache: signature is not a superblob');
    const blobs = [];
    for (let i = 0, n = sv.getUint32(8); i < n; i++) { const t = sv.getUint32(12 + 8 * i), o = sv.getUint32(16 + 8 * i); blobs.push({ t, o, magic: sv.getUint32(o), len: sv.getUint32(o + 4) }); }
    const cds = blobs.filter(x => x.magic === 0xfade0c02);
    const codeLimit = sv.getUint32(cds[0].o + 32);
    const stock = cache.subarray(0, codeLimit);
    const top = bplistRead(stock);
    const ld = top.get('LaunchDaemons');
    for (const j of jobs) ld.set(j.path, j.job);
    let out = bplistWrite(top);
    if (out.length > codeLimit) throw new Error('launchd cache: re-encoded cache larger than the stock file');
    const L = out.length, dv = new DataView(out.buffer), tbl = Number(dv.getBigUint64(L - 8)), pad = codeLimit - L;
    const padded = new Uint8Array(codeLimit);
    padded.set(out.subarray(0, tbl), 0); padded.set(out.subarray(tbl, L - 8), tbl + pad);
    new DataView(padded.buffer).setBigUint64(codeLimit - 8, BigInt(tbl + pad));
    const nsig = sig.slice();
    for (const cd of cds) {
      const o = cd.o, hoff = sv.getUint32(o + 16), ncode = sv.getUint32(o + 28), hsize = sig[o + 36], htype = sig[o + 37], pshift = sig[o + 39];
      if (sv.getUint32(o + 32) !== codeLimit) throw new Error('launchd cache: CodeDirectories disagree');
      for (let k = 0; k < ncode; k++) nsig.set(sha(padded.subarray(k << pshift, Math.min(codeLimit, (k + 1) << pshift)), htype).subarray(0, hsize), o + hoff + k * hsize);
    }
    const alt = blobs.find(x => x.t === 0x1000);
    const cdhash = sha(nsig.subarray(alt.o, alt.o + alt.len), 2).subarray(0, 20);
    return { plist: padded, sig: nsig, cdhash, pad };
  }
  // A v1 trust-cache module (shell/build_tc.py's format): sorted 20-byte cdhashes, hash type 2, deterministic uuid.
  function trustCacheModule(hashes) {
    const hex = h => [...h].map(x => x.toString(16).padStart(2, '0')).join('');
    const hs = [...new Set(hashes.map(hex))].sort();
    const out = new Uint8Array(24 + 22 * hs.length), dv = new DataView(out.buffer);
    dv.setUint32(0, 1, true); out.set(sha(new TextEncoder().encode('krnl11-tc:' + hs.join('')), 2).subarray(0, 16), 4); dv.setUint32(20, hs.length, true);
    hs.forEach((h, i) => { for (let k = 0; k < 20; k++) out[24 + 22 * i + k] = parseInt(h.substr(2 * k, 2), 16); out[24 + 22 * i + 20] = 2; });
    return out;
  }
  // The 18H17 System volume's two files (one extent each; tools/apfs_cat.py), so the page needs no APFS walk:
  const LAYOUT_18H17 = { plistBlock: 2025293, plistBlocks: 260, sigBlock: 2025557, sigBlocks: 4 };
  // The krnl11-sh job (shell/com.krnl11.sh.plist, the same keys): stdio on the console, root, kept alive.
  const KRNL11_SH = { path: '/System/Library/LaunchDaemons/com.krnl11.sh.plist', job: new Map([
    ['Label', 'com.krnl11.sh'], ['ProgramArguments', ['/private/var/krnl11/bin/sh']],
    ['EnvironmentVariables', new Map([['PATH', '/usr/bin:/bin:/usr/sbin:/sbin:/usr/libexec:/private/var/krnl11/bin'], ['HOME', '/var/root'], ['TERM', 'vt100']])],
    ['StandardInPath', '/dev/console'], ['StandardOutPath', '/dev/console'], ['StandardErrorPath', '/dev/console'],
    ['RunAtLoad', true], ['KeepAlive', true], ['UserName', 'root'], ['POSIXSpawnType', 'Interactive']]) };
  // Read both files through a block reader, edit, and return the blocks to write plus the cdhash.
  function authorBlocks(readBlock, jobs) {
    const Lo = LAYOUT_18H17, BS = 4096, cat = (b0, n) => { const o = new Uint8Array(n * BS); for (let i = 0; i < n; i++) o.set(readBlock(b0 + i), i * BS); return o; };
    const r = addJobs(cat(Lo.plistBlock, Lo.plistBlocks), cat(Lo.sigBlock, Lo.sigBlocks), jobs || [KRNL11_SH]);
    const blocks = new Map(), put = (b0, data) => { for (let i = 0; i * BS < data.length; i++) { const blk = new Uint8Array(BS); blk.set(data.subarray(i * BS, (i + 1) * BS)); blocks.set(b0 + i, blk); } };
    put(Lo.plistBlock, r.plist); put(Lo.sigBlock, r.sig);
    return { blocks, cdhash: r.cdhash, pad: r.pad };
  }
  const api = { KRNL11_SH, authorBlocks, sha, bplistRead, bplistWrite, addJobs, trustCacheModule, LAYOUT_18H17 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LaunchdCache = api;
})(typeof self !== 'undefined' ? self : this);
