'use strict';
// ASTC texture blocks, LDR profile, 2D (r163). Written from the Khronos Data Format Specification, chapter "ASTC Compressed Texture Image Formats"; every section named below is one of its sections.
// decodeBlock(b, at, bw, bh) -> Float32Array of bw * bh texels, r g b a in 0..1, row by row. b: bytes, at: where the 16-byte block starts.
// Blocks that the specification calls reserved, and HDR endpoints (not part of the LDR profile), give its error colour, magenta.

// Integer sequence encoding: [levels, bits, trits, quints] of each quantization
const QUANT = [[2, 1, 0, 0], [3, 0, 1, 0], [4, 2, 0, 0], [5, 0, 0, 1], [6, 1, 1, 0], [8, 3, 0, 0], [10, 1, 0, 1], [12, 2, 1, 0], [16, 4, 0, 0], [20, 2, 0, 1], [24, 3, 1, 0], [32, 5, 0, 0],
  [40, 3, 0, 1], [48, 4, 1, 0], [64, 6, 0, 0], [80, 4, 0, 1], [96, 5, 1, 0], [128, 7, 0, 0], [160, 5, 0, 1], [192, 6, 1, 0], [256, 8, 0, 0]];
const seqBits = (q, n) => QUANT[q][1] * n + (QUANT[q][2] ? Math.ceil(8 * n / 5) : 0) + (QUANT[q][3] ? Math.ceil(7 * n / 3) : 0);
const TRITS = [], QUINTS = [];
for (let T = 0; T < 256; T++) {
  let C, t0, t1, t2, t3, t4;
  if ((T >> 2 & 7) === 7) { C = (T >> 5) << 2 | T & 3; t4 = t3 = 2; } else { C = T & 31; if ((T >> 5 & 3) === 3) { t4 = 2; t3 = T >> 7; } else { t4 = T >> 7; t3 = T >> 5 & 3; } }
  if ((C & 3) === 3) { t2 = 2; t1 = C >> 4; t0 = (C >> 3 & 1) << 1 | (C >> 2 & 1 & ~(C >> 3)); }
  else if ((C >> 2 & 3) === 3) { t2 = 2; t1 = 2; t0 = C & 3; } else { t2 = C >> 4; t1 = C >> 2 & 3; t0 = (C >> 1 & 1) << 1 | (C & 1 & ~(C >> 1)); }
  TRITS.push([t0, t1, t2, t3, t4]);
}
for (let Q = 0; Q < 128; Q++) {
  let C, q0, q1, q2;
  if ((Q >> 1 & 3) === 3 && Q >> 5 === 0) { q2 = (Q & 1) << 2 | (Q >> 4 & 1 & ~Q) << 1 | (Q >> 3 & 1 & ~Q); q1 = q0 = 4; }
  else { if ((Q >> 1 & 3) === 3) { q2 = 4; C = (Q >> 3 & 3) << 3 | (~(Q >> 5) & 3) << 1 | Q & 1; } else { q2 = Q >> 5; C = Q & 31; }
    if ((C & 7) === 5) { q1 = 4; q0 = C >> 3; } else { q1 = C >> 3; q0 = C & 7; } }
  QUINTS.push([q0, q1, q2]);
}
// bits(pos, n) of a block read upwards; rev: from bit 127 downwards (the weights)
function reader(b, at, rev) {
  const bit = rev ? p => b[at + (127 - p >> 3)] >> (127 - p & 7) & 1 : p => b[at + (p >> 3)] >> (p & 7) & 1;
  return (p, n) => { let v = 0; for (let i = 0; i < n; i++) v |= (p + i < 128 ? bit(p + i) : 0) << i; return v; };
}
// n values: [low bits, trit or quint] pairs, in order; bits past the end of the sequence read as 0
function sequence(rd, pos, q, n, out) {
  const [, m, t, u] = QUANT[q], end = pos + seqBits(q, n), get = k => { const left = end - pos, v = left > 0 ? rd(pos, Math.min(k, left)) : 0; pos += k; return v; };
  out.length = 0;
  if (t) while (out.length < n) { const l = [0, 0, 0, 0, 0]; let T = 0, s = 0; [2, 2, 1, 2, 1].forEach((k, i) => { l[i] = get(m); T |= get(k) << s; s += k; }); TRITS[T].forEach((d, i) => out.push([l[i], d])); }
  else if (u) while (out.length < n) { const l = [0, 0, 0]; let Q = 0, s = 0; [3, 2, 2].forEach((k, i) => { l[i] = get(m); Q |= get(k) << s; s += k; }); QUINTS[Q].forEach((d, i) => out.push([l[i], d])); }
  else while (out.length < n) out.push([get(m), 0]);
  out.length = n; return out;
}
// Unquantization (endpoints to 0..255, weights to 0..64): one table per quantization, indexed by low bits + (trit or quint << bits)
const spread = (s, v) => { let r = 0; for (const c of s) r = r << 1 | (c === '0' ? 0 : v >> (c.charCodeAt(0) - 97) & 1); return r; };   // 'b000b0bb0': letters are the bits a, b, c... of the value
const COLOR = { t1: [204, '000000000'], t2: [93, 'b000b0bb0'], t3: [44, 'cb000cbcb'], t4: [22, 'dcb000dcb'], t5: [11, 'edcb000ed'], t6: [5, 'fedcb000f'], q1: [113, '000000000'], q2: [54, 'b0000bb00'], q3: [26, 'cb0000cbc'], q4: [13, 'dcb0000dc'], q5: [6, 'edcb0000e'] };
const WEIGHT = { t1: [50, '0000000'], t2: [23, 'b000b0b'], t3: [11, 'cb000cb'], q1: [28, '0000000'], q2: [13, 'b0000b0'] };
const repeat = (v, n, to) => { let r = 0, k = to; while (k > 0) { k -= n; r |= k >= 0 ? v << k : v >> -k; } return r; };
const colorTab = QUANT.map(([, n, t, u]) => { const T = []; for (let d = 0; d < (t ? 3 : u ? 5 : 1); d++) for (let v = 0; v < 1 << n; v++) {
  if (!t && !u) T.push(repeat(v, n, 8)); else if (!n) T.push(0); else { const [C, B] = COLOR[(t ? 't' : 'q') + n], A = v & 1 ? 0x1FF : 0; T.push(A & 0x80 | ((d * C + spread(B, v)) ^ A) >> 2); } } return T; });
const weightTab = QUANT.slice(0, 12).map(([, n, t, u]) => { const T = []; for (let d = 0; d < (t ? 3 : u ? 5 : 1); d++) for (let v = 0; v < 1 << n; v++) {
  let w; if (!t && !u) w = repeat(v, n, 6); else if (!n) w = t ? [0, 32, 63][d] : [0, 16, 32, 47, 63][d]; else { const [C, B] = WEIGHT[(t ? 't' : 'q') + n], A = v & 1 ? 0x7F : 0; w = A & 0x20 | ((d * C + spread(B, v)) ^ A) >> 2; }
  T.push(w > 32 ? w + 1 : w); } return T; });

// Block mode: weight grid size, weight quantization, two weight planes; null if reserved
function blockMode(m) {
  let W, H, R, hi = m >> 9 & 1, dual = m >> 10 & 1; const A = m >> 5 & 3, B = m >> 7 & 3;
  if (m & 3) {
    R = (m & 3) << 1 | m >> 4 & 1;
    switch (m >> 2 & 3) { case 0: W = B + 4; H = A + 2; break; case 1: W = B + 8; H = A + 2; break; case 2: W = A + 2; H = B + 8; break; default: if (B & 2) { W = (B & 1) + 2; H = A + 2; } else { W = A + 2; H = (B & 1) + 6; } }
  } else {
    R = (m >> 2 & 3) << 1 | m >> 4 & 1; if (!(m & 15)) return null;
    switch (B) { case 0: W = 12; H = A + 2; break; case 1: W = A + 2; H = 12; break; case 2: W = A + 6; H = (m >> 9 & 3) + 6; hi = dual = 0; break; default: if (A === 0) { W = 6; H = 10; } else if (A === 1) { W = 10; H = 6; } else return null; }
  }
  return R < 2 ? null : { W, H, q: R - 2 + 6 * hi, dual };
}
// Partition pattern generation
function partition(seed, x, y, n, small) {
  if (small) { x <<= 1; y <<= 1; }
  seed += (n - 1) * 1024; let p = seed >>> 0;
  p ^= p >>> 15; p = Math.imul(p, 0xEEDE0891); p ^= p >>> 5; p = Math.imul(p, 0x10001); p ^= p >>> 7; p ^= p >>> 3; p ^= p << 6; p ^= p >>> 17; p >>>= 0;   // hash52
  const s = [0, 4, 8, 12, 16, 20, 24, 28].map(k => { const v = p >>> k & 15; return v * v; });
  let a, b; if (seed & 1) { a = seed & 2 ? 4 : 5; b = n === 3 ? 6 : 5; } else { a = n === 3 ? 6 : 5; b = seed & 2 ? 4 : 5; }
  for (let i = 0; i < 8; i++) s[i] >>= i & 1 ? b : a;
  const v = [s[0] * x + s[1] * y + (p >>> 14), s[2] * x + s[3] * y + (p >>> 10), n < 3 ? 0 : s[4] * x + s[5] * y + (p >>> 6), n < 4 ? 0 : s[6] * x + s[7] * y + (p >>> 2)].map(z => z & 63);   // z = 0 drops the 3D seeds
  return v[0] >= v[1] && v[0] >= v[2] && v[0] >= v[3] ? 0 : v[1] >= v[2] && v[1] >= v[3] ? 1 : v[2] >= v[3] ? 2 : 3;
}
// Endpoint decoding, LDR modes; null for an HDR mode
const byte = v => v < 0 ? 0 : v > 255 ? 255 : v, contract = ([r, g, b, a]) => [r + b >> 1, g + b >> 1, b, a];
const transfer = (a, b) => { let d = a >> 1 & 63; if (d & 32) d -= 64; return [d, b >> 1 | a & 128]; };     // bit_transfer_signed: [offset, base]
function endpoints(mode, v) {
  switch (mode) {
    case 0: return [[v[0], v[0], v[0], 255], [v[1], v[1], v[1], 255]];
    case 1: { const l = v[0] >> 2 | v[1] & 0xC0, h = Math.min(255, l + (v[1] & 63)); return [[l, l, l, 255], [h, h, h, 255]]; }
    case 4: return [[v[0], v[0], v[0], v[2]], [v[1], v[1], v[1], v[3]]];
    case 5: { const [d, l] = transfer(v[1], v[0]), [e, a] = transfer(v[3], v[2]), h = byte(l + d); return [[l, l, l, a], [h, h, h, byte(a + e)]]; }
    case 6: case 10: { const lo = [0, 1, 2].map(k => v[k] * v[3] >> 8); return [[...lo, mode === 10 ? v[4] : 255], [v[0], v[1], v[2], mode === 10 ? v[5] : 255]]; }
    case 8: case 12: { const x = [v[0], v[2], v[4], mode === 12 ? v[6] : 255], y = [v[1], v[3], v[5], mode === 12 ? v[7] : 255]; return y[0] + y[1] + y[2] >= x[0] + x[1] + x[2] ? [x, y] : [contract(y), contract(x)]; }
    case 9: case 13: {
      const p = [0, 2, 4].map(k => transfer(v[k + 1], v[k])); p.push(mode === 13 ? transfer(v[7], v[6]) : [0, 255]);
      const x = p.map(([, b]) => b), y = p.map(([d, b]) => b + d);
      return (p[0][0] + p[1][0] + p[2][0] >= 0 ? [x, y] : [contract(y), contract(x)]).map(e => e.map(byte));
    }
  }
  return null;
}
function decodeBlock(b, at, bw, bh) {
  const out = new Float32Array(4 * bw * bh), fill = c => { for (let i = 0; i < out.length; i++) out[i] = c[i & 3]; return out; }, ERROR = [1, 0, 1, 1];
  const rd = reader(b, at, false), mode = rd(0, 11);
  if ((mode & 0x1FF) === 0x1FC) return mode & 0x200 ? fill(ERROR) : fill([64, 80, 96, 112].map(p => rd(p, 16) / 65535));   // void extent: one colour
  const M = blockMode(mode); if (!M || M.W > bw || M.H > bh) return fill(ERROR);
  const nw = M.W * M.H * (M.dual + 1), wb = seqBits(M.q, nw); if (nw > 64 || wb < 24 || wb > 96) return fill(ERROR);
  const parts = rd(11, 2) + 1; if (parts === 4 && M.dual) return fill(ERROR);
  let below = 128 - wb, start = 17; const cem = [];
  if (parts === 1) cem.push(rd(13, 4));
  else {
    start = 29; const c = rd(23, 6);
    if (!(c & 3)) for (let i = 0; i < parts; i++) cem.push(c >> 2);
    else { const extra = 3 * parts - 4; below -= extra; const all = c | rd(below, extra) << 6; for (let i = 0; i < parts; i++) cem.push(((c & 3) - 1 + (all >> 2 + i & 1)) * 4 + (all >> 2 + parts + 2 * i & 3)); }
  }
  let plane2 = -1; if (M.dual) { below -= 2; plane2 = rd(below, 2); }
  const nc = cem.reduce((s, c) => s + 2 * ((c >> 2) + 1), 0); if (nc > 18) return fill(ERROR);
  let q = 20; while (q >= 4 && seqBits(q, nc) > below - start) q--; if (q < 4) return fill(ERROR);
  const vals = sequence(rd, start, q, nc, []).map(([l, d]) => colorTab[q][l + (d << QUANT[q][1])] ), ends = []; let k = 0;
  for (const c of cem) { const n = 2 * ((c >> 2) + 1); ends.push(endpoints(c, vals.slice(k, k + n))); k += n; }
  const grid = sequence(reader(b, at, true), 0, M.q, nw, []).map(([l, d]) => weightTab[M.q][l + (d << QUANT[M.q][1])]);
  const Ds = Math.floor((1024 + (bw >> 1)) / (bw - 1)), Dt = Math.floor((1024 + (bh >> 1)) / (bh - 1)), seed = parts > 1 ? rd(13, 10) : 0, np = M.dual + 1, w = [0, 0];
  for (let y = 0, o = 0; y < bh; y++) for (let x = 0; x < bw; x++, o += 4) {
    const gs = Ds * x * (M.W - 1) + 32 >> 6, gt = Dt * y * (M.H - 1) + 32 >> 6, fs = gs & 15, ft = gt & 15, v = (gs >> 4) + (gt >> 4) * M.W, w11 = fs * ft + 8 >> 4;
    const at4 = (i, f, p) => f ? grid[i * np + p] * f : 0;                                                      // a zero factor may point outside the grid
    for (let p = 0; p < np; p++) w[p] = at4(v, 16 - fs - ft + w11, p) + at4(v + 1, fs - w11, p) + at4(v + M.W, ft - w11, p) + at4(v + M.W + 1, w11, p) + 8 >> 4;
    const E = ends[parts > 1 ? partition(seed, x, y, parts, bw * bh < 31) : 0]; if (!E) { out.set(ERROR, o); continue; }
    for (let c = 0; c < 4; c++) { const W = c === plane2 ? w[1] : w[0]; out[o + c] = Math.floor((E[0][c] * 257 * (64 - W) + E[1][c] * 257 * W + 32) / 64) / 65535; }
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = { decodeBlock, partition, colorTab, weightTab };
