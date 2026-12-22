'use strict';
// AGX G12 fragment (3D) job front end (r138): turns the firmware's 3D job record into shader runs on build/agx_usc.js.
//   record +0x1b0  u64  USC base (GPU VA of the shader heap; TA record +0xc8 holds the same)
//   record +0x88   u32  background (load/clear) pipeline = USC base + (v & ~0x3f)   (+0x80 = 0xffff8002 next to it)
//   record +0x3c4  u32  end-of-tile (store) pipeline   = USC base + (v & ~0x3f)
//   record +0xb0/+0xb4  framebuffer width / height;  +0x4c = 0x00040004 read as tiles across / down (64/4 = 16 px tiles)
// A pipeline is a list of 8-byte USC control words (G13 cmdbuf.xml start/size/address bit layout, G12 tag values):
//   tag 0x17 texture (start bits 8..15, count bits 20..25, address (v>>26)<<2), tag 0x13 sampler (same),
//   tag 0x03 uniform (start half bits 8..15, size halves bits 20..25, address (v>>26)<<2),
//   tag 0x33 uniform from half 256 up (r167; G13 "Uniform High"). A size of 0 means 64. Both read from one list of SpringBoard's status bar: 0xa8, 0xe8, then with tag 0x33 0x28, 0x68, 0xa8, 0xe8 and 6 halves
//   at 0xfa, whose addresses rise by 128 bytes each,
//   tag 0x1f shader (fragment) or 0x2f (vertex, capture 5): code offset from USC base in bits 32..63 with the low 6 bits
//   flags (r139: programs start 64-byte aligned in the heap). It is followed by optional fragment properties and by the
//   preshader or no-preshader word, which ends the list (parsePipeline).
// Run order per job: preshader once (it writes uniforms), background program per pixel into a tile buffer (st_tile),
// end-of-tile program once per tile (imgwblk copies the tile buffer block into the render target texture).
// Everything above was read from capture 4 (gputest clear, STAGE5-LOG r138). Unverified: tile size (16 vs 32),
// the G12 texture descriptor beyond width/height/address, twiddled layout of the target, the compression metadata
// page the descriptor's third word points at, and what the hardware does with more than one pixel format.
const { SimdGroup, halfToF, bitsToF, fToHalf, fToBits } = require('./agx_usc.js');
const { decode } = require('./agx_isa.js');
const { G12Surface } = require('./agx_tex.js');
const morton = (x, y) => { let r = 0; for (let i = 0; i < 16; i++) r |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); return r >>> 0; };   // as agx_tex.js

const M40 = (1n << 40n) - 1n;
// mem: { bytes(va: bigint, n) -> Uint8Array (zeros where unmapped), write(va: bigint, Uint8Array) }
function u64(mem, va) { const b = mem.bytes(va, 8); let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; }
function u32(buf, off) { return (buf[off] | buf[off + 1] << 8 | buf[off + 2] << 16 | buf[off + 3] << 24) >>> 0; }

function parsePipeline(mem, va, max = 64) {
  const p = { va, uniforms: [], textures: [], samplers: [], shader: null, preshader: null, words: [], props: [] };
  for (let i = 0; i < max && p.shader === null; i++) {
    const v = u64(mem, va + BigInt(8 * i)), tag = Number(v & 0xffn); p.words.push(v);
    const start = Number((v >> 8n) & 0xffn), size = Number((v >> 20n) & 0x3fn) || 64, addr = ((v >> 26n) << 2n) & M40;
    if (tag === 0x03) p.uniforms.push({ start, size, addr });
    else if (tag === 0x33) p.uniforms.push({ start: start + 256, size, addr });   // r167, see above
    else if (tag === 0x17) p.textures.push({ start, count: size, addr });
    else if (tag === 0x13) p.samplers.push({ start, count: size, addr });
    // shader word: low nibble 0xf (0x1f, 0x2f, 0x3f, 0x4f... seen), code offset in bits 32..63 with flags in the low 6 bits
    // (programs are 64-byte aligned in the heap)
    else if ((tag & 0xf) === 0xf) { p.shader = Number((v >> 32n) & 0xffffffc0n); p.shaderTag = tag; p.shaderFlags = Number((v >> 32n) & 0x3fn); }
    else throw new Error('USC word 0x' + v.toString(16) + ' (tag 0x' + tag.toString(16) + ') at 0x' + (va + BigInt(8 * i)).toString(16) + ' not understood');
  }
  if (p.shader === null) throw new Error('pipeline at 0x' + va.toString(16) + ' has no shader word');
  // After the shader word the words are 2-byte aligned and differ in size (r143, from 23 pipelines of two GPU clients): a u16 that ends the shader
  // word, then 0x58 fragment properties (4 bytes), then 0x38 preshader (4 bytes and a u32 code offset) or 0x08 no preshader (2 bytes, 08 01),
  // which ends the list. What follows is leftover memory: r138-r142 read the word there as an address, and ran it when it looked aligned.
  const tail = mem.bytes(va + BigInt(8 * p.words.length), 32);
  for (let o = 2; ;) {
    const tag = tail[o];
    if (tag === 0x58 && p.props.length < 4) { p.props.push(u32(tail, o)); o += 4; }
    else if (tag === 0x38) { p.preshader = (u32(tail, o + 4) & ~0x3f) >>> 0; break; }
    else if (tag === 0x08) break;
    else throw new Error('pipeline at 0x' + va.toString(16) + ': word 0x' + u32(tail, o).toString(16) + ' after the shader word not understood');
  }
  return p;
}

// G12 texture descriptor (24 bytes), read from capture 4: word0 width-1 at bits 23..36, height-1 at bits 37..50;
// word1 bits 0..35 = address >> 4; word2 bits 0..35 = second address >> 4 (a page of 0xff bytes: compression metadata?).
function parseTexture(mem, va) {
  const w0 = u64(mem, va), w1 = u64(mem, va + 8n), w2 = u64(mem, va + 16n);
  return { va, words: [w0, w1, w2], width: Number((w0 >> 23n) & 0x3fffn) + 1, height: Number((w0 >> 37n) & 0x3fffn) + 1,
    addr: (w1 & 0xfffffffffn) << 4n, meta: (w2 & 0xfffffffffn) << 4n, low: Number(w0 & 0xfffn) };
}

function loadUniforms(mem, p, uni) {
  for (const u of p.uniforms) { const b = mem.bytes(u.addr, u.size * 2); for (let i = 0; i < u.size; i++) uni[u.start + i] = b[2 * i] | b[2 * i + 1] << 8; }
}

// rtFormat: byte order of the render target ('bgra8' for gputest's MTLPixelFormatBGRA8Unorm; the G12 format bits
// are not decoded yet, so the caller says it). layout: 'twiddled' (Morton inside 64x64 tiles for 4 bytes/pixel) or 'linear'.
// Triangle setup for the fragment stage (r139): edge functions with the top-left rule at pixel centres, and plane
// equations for each coefficient register: cf0 = 1/w, cf k = vertex output slot 3 + k divided by w (perspective);
// iter with a W coefficient (srcs[1]) divides by the interpolated 1/w, without it reads the screen-linear plane.
const edgeF = (a, b, x, y) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
const topLeft = (a, b) => (a.y === b.y && b.x < a.x) || b.y > a.y;
/** The tiler's region clip (Mesa agx: Region clip) in pixels: 32 px tiles, max x - 1 in bits 0..8, min x in bits 16..24, enable in bit 31; y in the second word. */
function regionClip(state) {
  const c = state && state.viewport && state.viewport.clip;
  if (!c || !(c[0] >>> 31)) return { cx0: 0, cy0: 0, cx1: Infinity, cy1: Infinity };
  return { cx0: (c[0] >>> 16 & 511) * 32, cy0: (c[1] >>> 16 & 511) * 32, cx1: ((c[0] & 511) + 1) * 32, cy1: ((c[1] & 511) + 1) * 32 };
}
function setupTriangle(t) {
  let [a, b, c] = t.v; if (edgeF(a, b, c.x, c.y) < 0) [b, c] = [c, b];          // both windings drawn (cull mode not decoded)
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const plane = (f0, f1, f2) => { const A = ((f1 - f0) * (c.y - a.y) - (f2 - f0) * (b.y - a.y)) / det, B = ((f2 - f0) * (b.x - a.x) - (f1 - f0) * (c.x - a.x)) / det; return { a: A, b: B, c: f0 - A * a.x - B * a.y }; };
  const nOut = Math.max(a.out.length, b.out.length, c.out.length), persp = [plane(1 / a.w, 1 / b.w, 1 / c.w)], lin = [plane(1, 1, 1)];
  for (let k = 4; k < nOut; k++) { const g = v => v.out[k] || 0; persp.push(plane(g(a) / a.w, g(b) / b.w, g(c) / c.w)); lin.push(plane(g(a), g(b), g(c))); }
  if (t.bind) {                                              // the draw's own table of varyings (r167, agx_ta.js); without one cf n is output 3 + n
    const flat = v => ({ a: 0, b: 0, c: v }), P = [persp[0]], L = [lin[0]];
    for (const m of t.bind) for (let i = 0; i < m.comps; i++) {
      const g = v => m.source === 0 ? v.out[3 + m.slot + i] || 0 : m.source === 1 ? v.z || 0 : 0, k = m.cf + i;     // point coordinates mean nothing on a triangle: 0
      if (m.shade === 3 || m.shade === 7) { P[k] = plane(g(a) / a.w, g(b) / b.w, g(c) / c.w); L[k] = plane(g(a), g(b), g(c)); }
      else L[k] = P[k] = flat(g(t.v[m.shade === 0 ? 0 : m.shade === 6 ? 1 : 2]));
    }
    persp.splice(0, persp.length, ...P); lin.splice(0, lin.length, ...L);
  }
  const covers = (x, y) => { const e0 = edgeF(b, c, x, y), e1 = edgeF(c, a, x, y), e2 = edgeF(a, b, x, y);
    return (e0 > 0 || (e0 === 0 && topLeft(b, c))) && (e1 > 0 || (e1 === 0 && topLeft(c, a))) && (e2 > 0 || (e2 === 0 && topLeft(a, b))); };
  return { a, b, c, persp, lin, covers, x0: Math.min(a.x, b.x, c.x), x1: Math.max(a.x, b.x, c.x), y0: Math.min(a.y, b.y, c.y), y1: Math.max(a.y, b.y, c.y) };
}

// ---- unchanged tiles (r158) ----
// A screen tile's pixels follow from its programs, uniforms, textures and triangles alone, so a tile whose inputs are all the same as the last time a
// target of this shape was drawn gets the same bytes again without running the programs. iOS redraws the whole screen for every step of its progress bar.
// A frame usually starts by loading the old picture from its own target: then the tile's old pixels are one of its inputs.
// Not reused: a tile whose programs loaded or stored GPU memory or sampled the target outside the tile.
// The counters of the tile are added as if it had run: the GPU's timing model reads them (agx_hw.js).
const HASHB = new ArrayBuffer(8), HASHF = new Float64Array(HASHB), HASHW = new Uint32Array(HASHB);
class Hash {
  constructor() { this.a = 0x9e3779b9 | 0; this.b = 0x85ebca6b | 0; this.n = 0; }
  word(w) { this.a = Math.imul(this.a ^ w, 0x01000193); this.a ^= this.a >>> 15; this.b = Math.imul((this.b << 13 | this.b >>> 19) ^ w, 0xcc9e2d51 | 0) + 0x6b43a9b5 | 0; this.n++; }
  bytes(u8) {                                                // any typed array; its length counts too
    this.word(u8.byteLength); const b = u8.byteOffset & 3 ? u8.slice() : u8, w = new Int32Array(b.buffer, b.byteOffset, b.byteLength >> 2);
    let x = this.a, y = this.b; for (let i = 0; i < w.length; i++) { const v = w[i]; x = Math.imul(x ^ v, 0x01000193); x ^= x >>> 15; y = Math.imul((y << 13 | y >>> 19) ^ v, 0xcc9e2d51 | 0) + 0x6b43a9b5 | 0; }
    this.a = x; this.b = y; this.n += w.length;
    if (b.byteLength & 3) { const t = new Uint8Array(b.buffer, b.byteOffset + (b.byteLength & ~3), b.byteLength & 3); for (const v of t) this.word(v); }
    return this;
  }
  num(v) { HASHF[0] = v; this.word(HASHW[0]); this.word(HASHW[1]); return this; }
  text(s) { this.word(s.length); for (let i = 0; i < s.length; i++) this.word(s.charCodeAt(i)); return this; }
  get key() { return (this.a >>> 0).toString(36) + '.' + (this.b >>> 0).toString(36) + '.' + this.n.toString(36); }
}
// A shader program's code up to its end word (r167). CoreAnimation's general layer shader is 138 KB long, 21,239 instructions; the fixed 4 KB used before cut it off. The same bytes give the same array
// again, in later jobs too, so that a program is decoded and compiled once. SIZES: the first 1 KB of a program -> its length, checked again against the end word there.
const PROGRAMS = new Map(), SIZES = new Map(), MAXPROG = 0x80000;
const isEnd = (c, pc) => (c[pc] === 8 && c[pc + 1] === 1) || (c[pc] === 0x88 && c[pc + 1] === 0);
const program = (mem, va) => {
  const head = new Hash().bytes(mem.bytes(va, 0x400)).key; let n = SIZES.get(head), quads = false;
  if (n && !isEnd(mem.bytes(va + BigInt(n), 2), 0)) n = 0;
  if (!n) {                                                  // read in order: nothing jumps over the end word. What cannot be decoded ends the search, and the run reports it if it gets there
    let c = mem.bytes(va, 0x4000), pc = 0;
    for (;;) { if (pc + 32 > c.length) { if (c.length >= MAXPROG) break; c = mem.bytes(va, c.length * 4); } if (isEnd(c, pc)) break; const I = decode(c, pc); if (!I) break; pc += I.len; }
    n = pc; if (SIZES.size > 1000) SIZES.clear(); SIZES.set(head, n);
  }
  const code = mem.bytes(va, n + 32), key = new Hash().bytes(code.subarray(0, n + 2)).key; let p = PROGRAMS.get(key); if (p) { PROGRAMS.delete(key); PROGRAMS.set(key, p); return p; }
  for (let pc = 0; pc < n;) { const I = decode(code, pc); if (I.name === 'dfdx' || I.name === 'dfdy') { quads = true; break; } pc += I.len; }   // does it compare neighbouring pixels?
  p = { code, key, quads }; PROGRAMS.set(key, p); if (PROGRAMS.size > 100) PROGRAMS.delete(PROGRAMS.keys().next().value); return p;
};
const STATS = ['bgGroups', 'fragGroups', 'fragPixels', 'eotGroups', 'blocks', 'pixels'];

// texture sampling (smpf/smpi): texture and sampler state from the pipeline's texture (0x17) and sampler (0x13) words
function samplerFor(mem, p) {
  const tex = [], smp = [];
  for (const t of p.textures) for (let k = 0; k < t.count; k++) tex[t.start + k] = t.addr + BigInt(24 * k);
  for (const t of p.samplers) for (let k = 0; k < t.count; k++) smp[t.start + k] = u64(mem, t.addr + BigInt(8 * k));
  const cache = new Map();
  const surf = i => { if (!cache.has(i)) { if (tex[i] === undefined) throw new Error('texture ' + i + ' not bound'); cache.set(i, new G12Surface(mem, tex[i], 'tex')); } return cache.get(i); };
  // Level of detail of one lane: the instruction's own (lod_min in AGX2.xml: an explicit level), or the automatic one from how far the coordinates move to the next pixel. Lanes are a row of pixels here, so the
  // step down is not known and is taken to be as long as the step across; right for pictures scaled the same both ways.
  const lodOf = (G, l, I, S, sw) => {
    const coord = I.srcs[3], lod = I.srcs[4], type = I.mods.lod_type;
    if (type === 'lod_min') return G.readF(l, lod);
    if (type !== 'auto_lod') throw new Error('level of detail ' + type + ' not modelled');
    if (G.quad) {
      const c = (n, k) => G.readF(n, { kind: coord.kind, value: coord.value + k * (coord.size32 ? 2 : 1), size32: coord.size32 }), px = sw >> 38n & 1n, W = px ? 1 : S.w, H = px ? 1 : S.h, a = l & ~1, b = l & ~2;
      return Math.log2(Math.max(Math.hypot((c(a | 1, 0) - c(a, 0)) * W, (c(a | 1, 1) - c(a, 1)) * H), Math.hypot((c(b | 2, 0) - c(b, 0)) * W, (c(b | 2, 1) - c(b, 1)) * H)));
    }
    const m = l ^ 1; if (!(G.live >>> m & 1)) return 0; const c = (n, k) => G.readF(n, { kind: coord.kind, value: coord.value + k * (coord.size32 ? 2 : 1), size32: coord.size32 }), px = sw >> 38n & 1n;
    const du = (c(m, 0) - c(l, 0)) * (px ? 1 : S.w), dv = (c(m, 1) - c(l, 1)) * (px ? 1 : S.h); return Math.log2(Math.hypot(du, dv));
  };
  const lane = (G, l, I) => {
    const [, ts, ss, coord, lod] = I.srcs, D = I.dests[0];
    if (I.mods.dim !== '2d') throw new Error('texture dim ' + I.mods.dim + ' not modelled');
    if (ts.kind !== 'ts' || ss.kind !== 'ss') throw new Error('texture/sampler from registers not modelled');
    const S = surf(ts.value), sw = smp[ss.value] === undefined ? 0n : smp[ss.value];
    let u, v;
    if (I.name === 'smpi') {                                 // whole texel coordinates, in 32-bit registers (seen, r157) or 16-bit ones
      const c = G.regs[l], v0 = coord.value; if (coord.kind !== 'reg') throw new Error('smpi coordinates from ' + coord.kind + ' not modelled');
      if (coord.size32) { u = (c[v0] | c[v0 + 1] << 16) >>> 0; v = (c[v0 + 2] | c[v0 + 3] << 16) >>> 0; } else { u = c[v0]; v = c[v0 + 1]; }
    } else { const c32 = coord.size32; const rd = k => c32 ? bitsToF(Number(G.read(l, { kind: coord.kind, value: coord.value + 2 * k, size32: 1 }, 32))) : halfToF(Number(G.read(l, { kind: coord.kind, value: coord.value + k, size32: 0 }, 16))); u = rd(0); v = rd(1); }
    if (S.levels > 1) {                                      // several mip levels (r165)
      if (S.fmt.uint) throw new Error('integer texture with mip levels not modelled');
      let c; if (I.name === 'smpi') { const T = S.level(lod.kind === 'none' || lod.kind === undefined ? 0 : Number(G.read(l, lod, 16))); c = T.read(Math.min(T.w - 1, u), Math.min(T.h - 1, v)); }
      else c = S.sampleLod(sw, u, v, lodOf(G, l, I, S, sw));
      put(G, l, I, c); return;
    }
    if (S.fmt.uint) {                                        // integers come back as they are
      const t = I.name === 'smpi' ? S.readUint(Math.min(S.w - 1, u), Math.min(S.h - 1, v)) : S.sampleUint(sw, u, v), r = G.regs[l], mask = I.mods.mask && I.mods.mask !== 'none' ? I.mods.mask : 'xyzw'; let k = 0;
      for (const ch of mask) { const w = t['xyzw'.indexOf(ch)]; if (D.size32) { r[D.value + 2 * k] = w; r[D.value + 2 * k + 1] = w >>> 16; } else r[D.value + k] = w; k++; }
      return;
    }
    const c = I.name === 'smpi' ? S.read(Math.max(0, Math.min(S.w - 1, u)), Math.max(0, Math.min(S.h - 1, v))) : S.sample(sw, u, v);
    put(G, l, I, c);
  };
  const put = (G, l, I, c) => {
    const D = I.dests[0], mask = I.mods.mask && I.mods.mask !== 'none' ? I.mods.mask : 'xyzw', d32 = !!D.size32;
    let k = 0; for (const ch of mask) { const val = c['xyzw'.indexOf(ch)]; G.writeF(l, { kind: 'reg', value: D.value + k * (d32 ? 2 : 1), size32: d32 }, val); k++; }
  };
// all active lanes at once (32-bit or half register coordinates); anything else goes through the per-lane version above
  const fast = new Map(), out = new Float64Array(4);
  const group = (G, I) => {
    const [, ts, ss, coord] = I.srcs, D = I.dests[0];
    if (I.name !== 'smpf' || I.mods.dim !== '2d' || ts.kind !== 'ts' || ss.kind !== 'ss' || coord.kind !== 'reg' || D.kind !== 'reg' || surf(ts.value).fmt.uint || surf(ts.value).levels > 1) { G.forLanes(l => lane(G, l, I)); return; }
    const key = ts.value * 256 + ss.value; let f = fast.get(key);
    if (!f) { f = surf(ts.value).sampler(smp[ss.value] === undefined ? 0n : smp[ss.value]); fast.set(key, f); }
    const mask = I.mods.mask && I.mods.mask !== 'none' ? I.mods.mask : 'xyzw', d32 = !!D.size32, F = G.file, em = G.execMask, c = coord.value, c32 = coord.size32;
    const chans = I.chans || (I.chans = Array.from(mask, ch => 'xyzw'.indexOf(ch)));
    for (let l = 0, b = 0; l < 32; l++, b += 256) {
      if ((em >>> l & 1) === 0) continue;
      if (c32) f(bitsToF((F[b + c] | F[b + c + 1] << 16) >>> 0), bitsToF((F[b + c + 2] | F[b + c + 3] << 16) >>> 0), out); else f(halfToF(F[b + c]), halfToF(F[b + c + 1]), out);
      for (let k = 0; k < chans.length; k++) { const v = out[chans[k]]; if (d32) { const w = fToBits(v), o = b + D.value + 2 * k; F[o] = w; F[o + 1] = w >>> 16; } else F[b + D.value + k] = fToHalf(v); }
    }
  };
  return { lane, group, tex, smp, surf };
}

// Tile buffer formats (r141): u8norm stores bytes (value * 255), u16norm two (value * 65535), i16 / f16 store the register's raw 16-bit halves
// (backboardd's shaders keep f16 colours there and its end-of-tile program writes them with imgwblk format i16), i32 raw 32-bit.
const TFMT = { u8norm: 1, u16norm: 2, i16: 2, f16: 2, i32: 4, i8: 1 };
// st_tile / ld_tile for one lane. tb: the tile's memory, T pixels wide, TB bytes a pixel; row: the lanes' pixel row, unless the instruction brings its own position
const tileAccess = (tb, T, TB) => row => (G, l, I) => {
  const st = I.name === 'st_tile', r = st ? I.srcs[0] : I.dests[0], fmt = I.mods.format, esz = TFMT[fmt];
  if (!esz) throw new Error('tile format ' + fmt + ' not modelled');
  let px = l, py = row; if (row.x) { px = row.x[l]; py = row.y[l]; }   // r167: 2x2 quads
  if (I.mods.explicit_coords) { const cs = I.srcs[1]; const c = Number(G.read(l, { kind: cs.kind, value: cs.value, size32: 1 }, 32)); px = c & 0xffff; py = c >>> 16; }
  const comps = typeof I.mods.mask === 'string' && I.mods.mask !== 'none' ? I.mods.mask.length : 4;
  const base = (py * T + px) * TB + (I.imms.offset || 0);
  for (let k = 0; k < comps; k++) {
    const reg = { kind: 'reg', value: r.value + k * (r.size32 ? 2 : 1), size32: r.size32 }, o = base + k * esz;
    if (fmt === 'u8norm') {
      if (st) { const f = r.size32 ? bitsToF(Number(G.read(l, reg, 32))) : halfToF(Number(G.read(l, reg, 16))); tb[o] = Math.round(Math.min(1, Math.max(0, f)) * 255); }
      else G.writeF(l, reg, tb[o] / 255);
    } else if (fmt === 'u16norm') {                       // value * 65535, as u8norm with 255
      if (st) { const f = r.size32 ? bitsToF(Number(G.read(l, reg, 32))) : halfToF(Number(G.read(l, reg, 16))), v = Math.round(Math.min(1, Math.max(0, f)) * 65535); tb[o] = v; tb[o + 1] = v >> 8; }
      else G.writeF(l, reg, (tb[o] | tb[o + 1] << 8) / 65535);
    } else if (st) { let v = Number(G.read(l, reg, 8 * esz)); for (let b = 0; b < esz; b++) { tb[o + b] = v & 0xff; v = Math.floor(v / 256); } }
    else { let v = 0; for (let b = esz - 1; b >= 0; b--) v = v * 256 + tb[o + b]; G.write(l, reg, BigInt(v)); }
  }
};
// one pixel of tile memory (tb at s0) into an image, as imgwblk does: the image's descriptor says what a pixel looks like in memory
function storeTexel(S, fmt, tb, s0, x, y) {
  const h = k => tb[s0 + 2 * k] | tb[s0 + 2 * k + 1] << 8;
  if (fmt === 'i16' || fmt === 'f16') S.write(x, y, [0, 1, 2, 3].map(k => halfToF(h(k))));                    // the tile holds f16 colours
  else if (fmt === 'u16norm') S.write(x, y, [0, 1, 2, 3].map(k => h(k) / 65535));                             // r162
  else if (fmt === 'u8norm') S.write(x, y, [tb[s0] / 255, tb[s0 + 1] / 255, tb[s0 + 2] / 255, tb[s0 + 3] / 255]);
  else if (fmt === 'i32' && S.fmt.bits === 32) { const v = [0, 1, 2, 3].map(k => (h(2 * k) | h(2 * k + 1) << 16) >>> 0); if (S.fmt.uint) S.writeUint(x, y, v); else S.write(x, y, v.map(bitsToF)); }
  else throw new Error('imgwblk format ' + fmt + ' to a ' + S.key + ' image not modelled');
}

// prims: triangles from build/agx_ta.js runVertexJob (same tiler buffer); each is shaded with its own fragment pipeline
// after the background program and before the end-of-tile program, in submission order, per tile (as a tile-based GPU).
function runFragmentJob({ mem, record, rtFormat = 'bgra8', layout = 'twiddled', tileSize, log = () => {}, prims = [], tileCache = null }) {
  const usc = u64({ bytes: (va, n) => record.subarray(Number(va), Number(va) + n) }, 0x1b0n);
  const width = u32(record, 0xb0), height = u32(record, 0xb4);
  const tilesX = u32(record, 0x4c) & 0xffff, tilesY = u32(record, 0x4c) >>> 16;
  const T = tileSize || 32;   // r141: record +0x4c is not a tile count (backboardd: 0x00080010 for 900x1792); any size works for this model, 32 as Mesa
  const bg = parsePipeline(mem, usc + BigInt(u32(record, 0x88) & ~0x3f));
  const eot = parsePipeline(mem, usc + BigInt(u32(record, 0x3c4) & ~0x3f));
  log(`3D job: ${width}x${height}, ${T}px tiles (${tilesX}x${tilesY}), USC 0x${usc.toString(16)}, background shader +0x${bg.shader.toString(16)}` +
    (bg.preshader ? ` preshader +0x${bg.preshader.toString(16)}` : '') + `, end-of-tile shader +0x${eot.shader.toString(16)}`);
  const codeCache = new Map(), code = off => { if (!codeCache.has(off)) codeCache.set(off, program(mem, usc + BigInt(off)).code); return codeCache.get(off); };
  const stats = { preshader: 0, bgGroups: 0, eotGroups: 0, blocks: 0, pixels: 0 };

  // background: shared uniforms, preshader once
  const bgUni = new Uint16Array(512); loadUniforms(mem, bg, bgUni);
  if (bg.preshader) { const g = new SimdGroup({ code: code(bg.preshader), mem, uniforms: bgUni, lanesActive: 1 }); g.run(1e5); stats.preshader++; }
  const eotUni = new Uint16Array(512); loadUniforms(mem, eot, eotUni);
  const textures = eot.textures.flatMap(t => Array.from({ length: t.count }, (_, k) => parseTexture(mem, t.addr + BigInt(24 * k))));
  const surfaces = eot.textures.flatMap(t => Array.from({ length: t.count }, (_, k) => { try { return new G12Surface(mem, t.addr + BigInt(24 * k), 'pbe'); } catch (e) { log('render target: ' + e.message); return null; } }));
  surfaces.forEach((S, i) => { if (S && S.first) Object.assign(textures[i], { width: S.w, height: S.h, addr: S.addr }); });   // drawing into a smaller mip level (r165)
  for (const t of textures) log(`render target texture: ${t.width}x${t.height} at 0x${t.addr.toString(16)} (descriptor 0x${t.va.toString(16)}, low bits 0x${t.low.toString(16)}, second address 0x${t.meta.toString(16)}, words ${t.words.map(x => x.toString(16)).join(' ')})`);

  // reuse: the tiles of the last job with a target of this shape (null: this job is drawn without the cache)
  const target = surfaces[0], texHash = new Map(), surfaceBytes = S => S.layout === 0 ? S.stride * S.h : S.tilesX * S.tw * Math.ceil(S.h / S.th) * S.th * S.fmt.bpp;
  const overlapsTarget = (va, n) => va < target.addr + BigInt(surfaceBytes(target)) && target.addr < va + BigInt(n);
  let reuse = null, loadsOwn = false; const tileAt = [0, 0];
  if (tileCache && T === 32 && surfaces.length === 1 && target && target.layout === 1 && target.tw >= 32 && target.th >= 32 && target.w === textures[0].width && target.h === textures[0].height) {
    const shape = [width, height, target.w, target.h, target.key, target.swz.join('')].join(':');
    reuse = tileCache.get(shape) || new Map(); tileCache.delete(shape); tileCache.set(shape, reuse);
    while (tileCache.size > 4) tileCache.delete(tileCache.keys().next().value);
  }
  let touched = false;                                      // the tile's programs used memory that its key does not cover
  const shaderMem = { bytes: (va, n) => mem.bytes(va, n), read(va, n) { touched = true; return mem.read(va, n); }, write(va, n, v) { touched = true; mem.write(va, n, v); } };
  // everything a program can sample through a pipeline: descriptors, samplers and the texels themselves
  const hashSampled = ({ tex, smp, surf }, h) => {
    tex.forEach((va, i) => {
      const S = surf(i); h.word(i); if (S.levels > 1) { reuse = null; return; }   // its other levels are not part of the key
      if (!S.luma && S.addr === target.addr && S.w === target.w && S.h === target.h && S.layout === target.layout && S.key === target.key) {
        // the target itself: its address does not matter, only the tile's old pixels do (added per tile)
        h.text('own' + S.swz.join('')); loadsOwn = true;
        const { texels, read } = G12Surface.prototype;
        S.texels = (bx, by) => { if (bx !== tileAt[0] || by !== tileAt[1]) touched = true; return texels.call(S, bx, by); };
        S.read = (x, y) => { if (x >> 5 !== tileAt[0] || y >> 5 !== tileAt[1]) touched = true; return read.call(S, x, y); };
        S.readUint = (x, y) => { touched = true; return G12Surface.prototype.readUint.call(S, x, y); };
        return;
      }
      h.bytes(mem.bytes(va, 24));
      for (const P of S.luma ? [S.luma, S.chroma] : [S]) {
        const n = surfaceBytes(P), k = P.addr + ':' + n; if (n > 1 << 26 || overlapsTarget(P.addr, n)) { reuse = null; return; }
        if (!texHash.has(k)) texHash.set(k, new Hash().bytes(mem.bytes(P.addr, n)).key);
        h.text(texHash.get(k));
      }
    });
    smp.forEach((v, i) => { h.word(i); h.text(v.toString(16)); });
  };
  const bgSample = samplerFor(mem, bg);
  const progs = new Map(), progOf = off => { let p = progs.get(off); if (!p) progs.set(off, p = program(mem, usc + BigInt(off))); return p; };
  const tris = prims.map(t => {
    const st = setupTriangle(t), fp = t.frag, uni = new Uint16Array(512); loadUniforms(mem, fp, uni);
    if (fp.preshader) { const g = new SimdGroup({ code: code(fp.preshader), mem, uniforms: uni, lanesActive: 1 }); g.run(1e5); stats.preshader++; }
    const prog = progOf(fp.shader), sample = samplerFor(mem, fp);
    return { ...st, ...regionClip(t.state), code: prog.code, codeKey: prog.key, uni, sample, quad: prog.quads || sample.tex.some((_, i) => sample.surf(i).levels > 1) };
  });
  let jobKey = '';
  if (reuse) {
    const h = new Hash(); h.bytes(code(bg.shader)); h.bytes(bgUni); hashSampled(bgSample, h); h.bytes(code(eot.shader)); h.bytes(eotUni); jobKey = h.key;
    for (const t of tris) {
      const k = new Hash(); k.text(t.codeKey); k.bytes(t.uni); hashSampled(t.sample, k);
      for (const v of [t.a, t.b, t.c]) { k.num(v.x); k.num(v.y); }
      for (const P of [t.persp, t.lin]) { k.word(P.length); for (const p of P) { k.num(p.a); k.num(p.b); k.num(p.c); } }
      t.key = k.key;
    }
  }
  stats.reused = 0;
  stats.fragGroups = 0; stats.fragPixels = 0;
  const TB = 128;                                           // tile buffer bytes per pixel (st_tile offsets are in bytes)
  const tb = new Uint8Array(T * T * TB), tb16 = new Uint16Array(tb.buffer), tileHook = tileAccess(tb, T, TB);
  // st_tile / ld_tile and iter for a whole group (one tile row); the per-lane versions below are the reference
  const tileGroup = row => (G, I) => {
    const st = I.name === 'st_tile', r = st ? I.srcs[0] : I.dests[0], fmt = I.mods.format, off = I.imms.offset || 0, em = G.execMask;
    if ((fmt !== 'i16' && fmt !== 'f16') || I.mods.explicit_coords || r.kind !== 'reg' || r.size32 || r.size64 || (off & 1)) { G.forLanes(l => G.tile(G, l, I)); return; }
    const comps = typeof I.mods.mask === 'string' && I.mods.mask !== 'none' ? I.mods.mask.length : 4, F = G.file, h = TB >> 1;
    for (let l = 0, b = r.value, o = (row * T * TB + off) >> 1; l < 32; l++, b += 256, o += h) {
      if ((em >>> l & 1) === 0) continue;
      if (st) for (let k = 0; k < comps; k++) tb16[o + k] = F[b + k]; else for (let k = 0; k < comps; k++) F[b + k] = tb16[o + k];
    }
  };
  const iterGroup = (t, tx, py) => (G, I) => {
    const d = I.dests[0], cf = I.srcs[0].value, n = d.count || 1, y = py + 0.5, persp = I.srcs[1] && I.srcs[1].kind === 'cf', P = persp ? t.persp : t.lin;
    const q = persp ? t.persp[I.srcs[1].value] : null, F = G.file, em = G.execMask, s32 = d.size32;
    for (let k = 0; k < n; k++) if (!P[cf + k]) throw new Error('coefficient register cf' + (cf + k) + ' has no varying');
    for (let l = 0, b = d.value; l < 32; l++, b += 256) {
      if ((em >>> l & 1) === 0) continue;
      const x = tx * T + l + 0.5, w = persp ? 1 / (q.a * x + q.b * y + q.c) : 1;
      for (let k = 0; k < n; k++) { const p = P[cf + k], v = (p.a * x + p.b * y + p.c) * w; if (s32) { const u = fToBits(v); F[b + 2 * k] = u; F[b + 2 * k + 1] = u >>> 16; } else F[b + k] = fToHalf(v); }
    }
  };
  // coverage of one tile row; a tile whose four corner pixel centres are well inside all three edges is covered completely (edge functions are linear)
  const inside = (t, tx, ty) => { const [a, b, c] = [t.a, t.b, t.c], x = tx * T + 0.5, y = ty * T + 0.5;
    for (const [p, q] of [[b, c], [c, a], [a, b]]) for (const [i, j] of [[0, 0], [T - 1, 0], [0, T - 1], [T - 1, T - 1]]) if (!(edgeF(p, q, x + i, y + j) > 1e-3)) return false;
    return true; };
  // A program that compares neighbouring pixels (dfdx, dfdy, an automatic mip level) runs in quads of 2x2 pixels, eight to a group, lane 4q + dx + 2dy (r167). Pixels of a quad outside the triangle run too, as
  // helpers: they compute, and their stores do nothing.
  const quads = (t, tx, ty, full) => {
    for (let y0 = 0; y0 < T; y0 += 2) for (let h = 0; h < T; h += 16) {
      const pos = { x: new Uint8Array(32), y: new Uint8Array(32) }; let mask = 0, live = 0;
      for (let l = 0; l < 32; l++) {
        const x = pos.x[l] = h + (l >> 2) * 2 + (l & 1), y = pos.y[l] = y0 + (l >> 1 & 1), px = tx * T + x, py = ty * T + y;
        if (px < width && py < height && (full || t.covers(px + 0.5, py + 0.5))) { mask |= 1 << l; live |= 15 << (l & 28); }
      }
      if (!mask) continue;
      const at = pos.x.map((x, l) => pos.y[l] * T + x), X = l => tx * T + pos.x[l], Y = l => ty * T + pos.y[l], lane = tileHook(pos);
      const iter = (G, I) => {
        const d = I.dests[0], cf = I.srcs[0].value, n = d.count || 1, persp = I.srcs[1] && I.srcs[1].kind === 'cf', P = persp ? t.persp : t.lin, q = persp ? t.persp[I.srcs[1].value] : null, F = G.file;
        for (let k = 0; k < n; k++) if (!P[cf + k]) throw new Error('coefficient register cf' + (cf + k) + ' has no varying');
        for (let l = 0, b = d.value; l < 32; l++, b += 256) {
          if ((G.execMask >>> l & 1) === 0) continue;
          const x = X(l) + 0.5, y = Y(l) + 0.5, w = persp ? 1 / (q.a * x + q.b * y + q.c) : 1;
          for (let k = 0; k < n; k++) { const p = P[cf + k], v = (p.a * x + p.b * y + p.c) * w; if (d.size32) { const u = fToBits(v); F[b + 2 * k] = u; F[b + 2 * k + 1] = u >>> 16; } else F[b + k] = fToHalf(v); }
        }
      };
      const g = new SimdGroup({ code: t.code, mem: shaderMem, uniforms: t.uni.slice(), lanesActive: live >>> 0, helpers: (live & ~mask) >>> 0, quad: true, tile: lane, sample: t.sample.lane, varyings: () => { throw new Error('per-lane varyings in a quad'); },
        groupHooks: { sample: t.sample.group, iter }, sr: (name, l) => name === 'thread_in_grid_x' ? X(l) : name === 'thread_in_grid_y' ? Y(l) : 0 });
      g.run(1e5); g.release(); stats.fragGroups++; for (let m = mask; m; m &= m - 1) stats.fragPixels++;
    }
  };
  for (let ty = 0; ty * T < height; ty++) for (let tx = 0; tx * T < width; tx++) {
    const binned = tris.filter(t => !(t.x1 < tx * T || t.x0 > (tx + 1) * T || t.y1 < ty * T || t.y0 > (ty + 1) * T) && tx * T >= t.cx0 && tx * T < t.cx1 && ty * T >= t.cy0 && ty * T < t.cy1);   // in order; blocks are at most 32 px, so the clip never cuts one
    const whole = reuse && tx * T < target.w && ty * T < target.h, edge = whole && ((tx + 1) * T > target.w || (ty + 1) * T > target.h);   // an edge block keeps its old bytes past the edge
    const at = ty * 4096 + tx, tileVa = whole ? target.addr + BigInt(target.offset(tx * T, ty * T)) : 0n, tileBytes = whole ? T * T * target.fmt.bpp : 0;
    const tileKey = whole ? binned.reduce((s, t) => s + '|' + t.key, jobKey) + (loadsOwn || edge ? '<' + new Hash().bytes(mem.bytes(tileVa, tileBytes)).key : '') : '';
    tileAt[0] = tx; tileAt[1] = ty;
    if (whole) {
      const old = reuse.get(at);
      if (old && old.key === tileKey) { mem.write(tileVa, old.out); STATS.forEach((k, i) => { stats[k] += old.stats[i]; }); stats.reused++; continue; }
    }
    const before = STATS.map(k => stats[k]); let stored = 0; touched = false;
    tb.fill(0);
    for (let row = 0; row < T; row++) {
      const py = ty * T + row; if (py >= height) break;
      const lanes = Math.min(T, width - tx * T), mask = lanes >= 32 ? 0xffffffff : (1 << lanes) - 1;
      const g = new SimdGroup({ code: code(bg.shader), mem: shaderMem, uniforms: bgUni.slice(), lanesActive: mask, tile: tileHook(row), sample: bgSample.lane, groupHooks: { sample: bgSample.group, tile: tileGroup(row) },
        sr: (name, l) => name === 'thread_in_grid_x' ? tx * T + l : name === 'thread_in_grid_y' ? py : 0 });
      g.run(1e5); g.release(); stats.bgGroups++;
    }
    for (const t of binned) {
      const full = inside(t, tx, ty);
      if (t.quad) { quads(t, tx, ty, full); continue; }
      for (let row = 0; row < T; row++) {
        const py = ty * T + row; if (py >= height) break;
        let mask = 0; if (full) { const n = Math.min(T, width - tx * T); mask = n >= 32 ? -1 : (1 << n) - 1; } else for (let i = 0; i < T && tx * T + i < width; i++) if (t.covers(tx * T + i + 0.5, py + 0.5)) mask |= 1 << i;
        if (!mask) continue;
        const g = new SimdGroup({ code: t.code, mem: shaderMem, uniforms: t.uni.slice(), lanesActive: mask >>> 0, tile: tileHook(row), sample: t.sample.lane, groupHooks: { sample: t.sample.group, tile: tileGroup(row), iter: iterGroup(t, tx, py) },
          sr: (name, l) => name === 'thread_in_grid_x' ? tx * T + l : name === 'thread_in_grid_y' ? py : 0,
          varyings: (G, l, I) => {
            const d = I.dests[0], cf = I.srcs[0].value, n = d.count || 1, x = tx * T + l + 0.5, y = py + 0.5;
            const persp = I.srcs[1] && I.srcs[1].kind === 'cf', P = persp ? t.persp : t.lin;
            const w = persp ? 1 / (t.persp[I.srcs[1].value].a * x + t.persp[I.srcs[1].value].b * y + t.persp[I.srcs[1].value].c) : 1;
            for (let k = 0; k < n; k++) {
              const p = P[cf + k]; if (!p) throw new Error('coefficient register cf' + (cf + k) + ' has no varying');
              G.writeF(l, { kind: 'reg', value: d.value + k * (d.size32 ? 2 : 1), size32: d.size32 }, (p.a * x + p.b * y + p.c) * w);
            }
          } });
        g.run(1e5); g.release(); stats.fragGroups++; for (let m = mask; m; m &= m - 1) stats.fragPixels++;
      }
    }
    const g = new SimdGroup({ code: code(eot.shader), mem: shaderMem, uniforms: eotUni.slice(), lanesActive: 1,
      block: (G, l, I) => {                                  // imgwblk: srcs[0] = tile buffer byte offset, srcs[2] = texture
        if (I.mods.explicit_coords) throw new Error('imgwblk with explicit coordinates not modelled');
        const off = Number(G.read(l, I.srcs[0], 16)), t = textures[I.srcs[2].value], S = surfaces[I.srcs[2].value], fmt = I.mods.format;
        if (!t) throw new Error('imgwblk texture ' + I.srcs[2].value + ' not bound');
        if ((fmt === 'i16' || fmt === 'f16') && S && T === 32 && !(off & 1) && S.w === t.width && S.h === t.height && S.writeHalfBlock(tx, ty, tb16, off >> 1, TB >> 1)) {
          stats.pixels += Math.max(0, Math.min(T, t.width - tx * T)) * Math.max(0, Math.min(T, t.height - ty * T)); stats.blocks++; stored++; return;
        }
        stored = NaN;                                          // not the one whole-block store the cache can repeat
        for (let row = 0; row < T; row++) for (let i = 0; i < T; i++) {
          const x = tx * T + i, y = ty * T + row; if (x >= t.width || y >= t.height) continue;
          const s0 = (row * T + i) * TB + off;
          // r160: until then 8-bit tile data always stored four BGRA bytes, which ran past the end of SpringBoard's one-channel 396x396 images. A target that is not decoded keeps the old way.
          if (S) { storeTexel(S, fmt, tb, s0, x, y); stats.pixels++; continue; }
          if (fmt !== 'u8norm') throw new Error('imgwblk format ' + fmt + ' to an undecoded render target');
          const px = Uint8Array.of(tb[s0], tb[s0 + 1], tb[s0 + 2], tb[s0 + 3]);
          const out = rtFormat === 'bgra8' ? Uint8Array.of(px[2], px[1], px[0], px[3]) : px;
          const o = layout === 'linear' ? (y * t.width + x) * 4 : (Math.floor(y / 64) * Math.ceil(t.width / 64) + Math.floor(x / 64)) * 64 * 64 * 4 + morton(x % 64, y % 64) * 4;
          mem.write(t.addr + BigInt(o), out); stats.pixels++;
        }
        stats.blocks++;
      } });
    g.run(1e5); stats.eotGroups++;
    if (whole && reuse) { if (stored === 1 && !touched) reuse.set(at, { key: tileKey, out: mem.bytes(tileVa, tileBytes), stats: STATS.map((k, i) => stats[k] - before[i]) }); else reuse.delete(at); }
  }
  log(`ran preshader x${stats.preshader}, background x${stats.bgGroups} groups, ${tris.length} triangle(s): fragment x${stats.fragGroups} groups / ${stats.fragPixels} pixels, end-of-tile x${stats.eotGroups}, ${stats.blocks} block stores, ${stats.pixels} pixels written`);
  return { width, height, tile: T, bg, eot, textures, surfaces, stats };
}

module.exports = { runFragmentJob, parsePipeline, loadUniforms, samplerFor, parseTexture, morton, Hash, tileAccess, storeTexel, program };
