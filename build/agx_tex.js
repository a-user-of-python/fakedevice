'use strict';
// Parts of this file (tileIndex, toLevel, the tile sizes) are rewritten in JavaScript from Mesa's src/asahi/layout/layout.c: Copyright 2022 Alyssa
// Rosenzweig. SPDX-License-Identifier for those parts: MIT (full text: THIRD-PARTY-NOTICES.md). The rest: see LICENSE.
// AGX texture fetch for the shader interpreter's smpf/smpi hook: a 24-byte Texture descriptor (agx_genxml 'Texture')
// plus an 8-byte Sampler; 2D level 0 (G12Surface below knows the others); layouts Linear (Stride) and Twiddled (tiles from Mesa ail_get_max_tile_size,
// Morton order inside a tile, tiles row-major); formats R8G8B8A8 / B8G8R8A8-swizzled unorm via the descriptor swizzle;
// nearest or linear filtering, clamp/repeat wrap. Unverified on G12: tile size for images smaller than one tile
// (approximated by the power-of-two size), sRGB decode, compression (rejected).
const unpack = (...a) => require('./agx_genxml.js').unpack(...a);   // lazy: the page has no cmdbuf.xml; G12Surface does not need it
const { decodeBlock } = require('./astc.js');
const MAXTILE = { 1: [128, 128], 2: [128, 64], 4: [64, 64], 8: [64, 32], 16: [32, 32] };
const BPP = { R8: 1, R8G8: 2, R16: 2, R5G6B5: 2, R8G8B8A8: 4, R10G10B10A2: 4, R32: 4, R16G16: 4 };
const SPREAD = new Uint16Array(256); for (let i = 0; i < 256; i++) for (let b = 0; b < 8; b++) SPREAD[i] |= ((i >> b) & 1) << (2 * b);
const morton = (x, y) => { if ((x | y) < 256) return SPREAD[x] | SPREAD[y] << 1; let r = 0; for (let i = 0; i < 16; i++) r |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); return r >>> 0; };
// Texel index inside a tile (Mesa ail: x and y bits interleave while both sides have bits left, then the longer side's bits follow in order, so a
// 128x1 tile is plain linear). Equal to morton() for square tiles and for the 2:1 full-size ones.
const TILEIX = new Map();
const tileIndex = (x, y, tw, th) => {
  const key = tw * 65536 + th; let T = TILEIX.get(key);
  if (!T) {
    const mx = [], my = []; let bit = 0; for (let i = 0; (1 << i) < tw || (1 << i) < th; i++) { if ((1 << i) < tw) mx.push(bit++); if ((1 << i) < th) my.push(bit++); }
    const tab = (n, m) => Uint32Array.from({ length: n }, (_, v) => m.reduce((r, b, i) => r | ((v >> i) & 1) << b, 0));
    T = [tab(tw, mx), tab(th, my)]; TILEIX.set(key, T);
  }
  return T[0][x] | T[1][y];
};
const pot = n => { let p = 1; while (p < n) p <<= 1; return p; };
class Texture {
  constructor(descBytes, read) {          // read(addr: number, n) -> Uint8Array
    this.d = unpack('Texture', descBytes); this.read = read;
    if (this.d.Compressed) throw new Error('compressed textures not modelled');
    this.bpp = BPP[this.d.Channels]; if (!this.bpp) throw new Error('texture channels ' + this.d.Channels);
    this.w = this.d.Width; this.h = this.d.Height; this.addr = Number(this.d.Address);
    const [tw, th] = MAXTILE[this.bpp]; this.tw = Math.min(tw, pot(this.w)); this.th = Math.min(th, pot(this.h));
    this.tilesX = Math.ceil(this.w / this.tw);
  }
  offset(x, y) {
    if (this.d.Layout === 'Linear') return y * Number(this.d.Stride) + x * this.bpp;    // Stride field is shr(4)-decoded
    const tx = Math.floor(x / this.tw), ty = Math.floor(y / this.th);
    return ((ty * this.tilesX + tx) * this.tw * this.th + tileIndex(x % this.tw, y % this.th, this.tw, this.th)) * this.bpp;
  }
  texel(x, y) {                           // -> [r,g,b,a] floats after swizzle
    const b = this.read(this.addr + this.offset(x, y), this.bpp);
    const ch = this.bpp === 4 ? [b[0], b[1], b[2], b[3]].map(v => v / 255) : this.bpp === 1 ? [b[0] / 255, 0, 0, 1] : [b[0] / 255, b[1] / 255, 0, 1];
    const sw = c => c === 'R' ? ch[0] : c === 'G' ? ch[1] : c === 'B' ? ch[2] : c === 'A' ? ch[3] : c === '1' ? 1 : 0;
    return [sw(this.d['Swizzle R']), sw(this.d['Swizzle G']), sw(this.d['Swizzle B']), sw(this.d['Swizzle A'])];
  }
  sample(u, v, sampler = {}) {            // normalized coords unless sampler['Pixel coordinates']
    const wrap = (i, n, mode) => mode === 'Repeat' ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
    const px = sampler['Pixel coordinates'] ? u : u * this.w, py = sampler['Pixel coordinates'] ? v : v * this.h;
    const ws = sampler['Wrap S'], wt = sampler['Wrap T'];
    if (sampler.Magnify !== 'Linear') return this.texel(wrap(Math.floor(px), this.w, ws), wrap(Math.floor(py), this.h, wt));
    const x0 = Math.floor(px - 0.5), y0 = Math.floor(py - 0.5), fx = px - 0.5 - x0, fy = py - 0.5 - y0;
    const t = (x, y) => this.texel(wrap(x, this.w, ws), wrap(y, this.h, wt));
    const a = t(x0, y0), b = t(x0 + 1, y0), c = t(x0, y0 + 1), d = t(x0 + 1, y0 + 1);
    return a.map((_, k) => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
  }
}
module.exports = { Texture, morton };

// ---- G12 (A13) descriptors, read from backboardd's own frames in this boot (STAGE5-LOG r141) ----
// Word 0 = the G13 layouts (cmdbuf.xml Texture / PBE) with a 6-bit channels field (the G13 value / 2: 0x00 R8, 0x14 R8G8B8A8,
// 0x19 R16G16B16A16): dimension 0..3, layout 4..5 (0 linear, 1 twiddled), channels 6..11, type 12..14 (G13 Texture Type:
// 0 unorm, 4 float, 5 XR). Texture: swizzle 3 bits x4 at 15..26 (R G B A 1 0), width - 1 at 27..40, height - 1 at 41..54;
// word 1 address >> 4 at bits 2..37 (G13 bit 66), linear stride at bits 46..63 (<< 4, + 16 as Mesa's "stride - 16").
// PBE: swizzle 2 bits x4 at 15..22, width - 1 at 23..36, height - 1 at 37..50; word 1 address >> 4 at bits 0..35; word 2 a
// second address >> 4 (compression metadata / acceleration buffer, not modelled: this model writes and reads surfaces
// uncompressed, which is self-consistent but is not what the hardware stores). Swizzle: colour component c is memory
// channel swz[c] (BGRA surfaces: texture 0x60a, PBE 0xc6). Checked on backboardd's frames (r141): its 900x1792 render target
// (channels 0x19 type 5 = BGRA10_XR, MTLPixelFormatBGRA10_XR: 64 bits per pixel, 10-bit XR value in the top of each 16-bit
// container, value = (n - 384) / 510), the 129x158 BGRA8 linear apple logo (stride 528) and a 128x1 R8 lookup table.
const FORMATS = {
  '19:5': { bpp: 8, order: [0, 1, 2, 3], dec: v => ((v >> 6) - 384) / 510, enc: f => Math.max(0, Math.min(1023, Math.round(f * 510 + 384))) << 6, bits: 16 },   // BGRA10_XR
  '19:4': { bpp: 8, order: [0, 1, 2, 3], dec: v => halfToFloat(v), enc: f => floatToHalf(f), bits: 16 },                                   // RGBA16F
  // BGR10_XR (r152; G13 R10G10B10A2 0x26 / 2): 32 bits, blue in bits 0..9, green 10..19, red 20..29, the same XR value; bits 30..31 a 2-bit channel 3.
  // SpringBoard's launch images: IOSurfaces of 828x1792, linear, 3328 bytes a row.
  '13:5': { bpp: 4, order: [0, 1, 2, 3], dec: (v, k) => k === 3 ? v / 3 : (v - 384) / 510, enc: (f, k) => k === 3 ? Math.max(0, Math.min(3, Math.round(f * 3))) : Math.max(0, Math.min(1023, Math.round(f * 510 + 384))), bits: 10 },
  '14:0': { bpp: 4, order: [0, 1, 2, 3], dec: v => v / 255, enc: f => Math.max(0, Math.min(255, Math.round(f * 255))), bits: 8 },           // RGBA8 unorm
  '0:0': { bpp: 1, order: [0], dec: v => v / 255, enc: f => Math.max(0, Math.min(255, Math.round(f * 255))), bits: 8 },                     // R8 unorm
  // R16F (r157): code 4 is read from the order the known codes share with G13's list (R16 comes right before R8G8 = 5); the job stores one 16-bit value from the tile
  '4:4': { bpp: 2, order: [0], dec: v => halfToFloat(v), enc: f => floatToHalf(f), bits: 16 },
  // RGBA32 uint (r157, G13 R32G32B32A32 0x38 / Uint): integers, no conversion. Written by compute kernels and read back by whole texel
  // R32 uint (r157, G13 R32 0x21 / Uint): a 206-pixel wide image with 832 bytes a row whose swizzle names one channel; kernels store a packed BGRA8 pixel in it
  '10:2': { bpp: 4, order: [0], uint: true, bits: 32 },
  '1c:2': { bpp: 16, order: [0, 1, 2, 3], uint: true, bits: 32 },
  // R16 unorm and RG16F (r162; G13 R16 = 9 / 2, R16G16 = 0x23 / 2): 1x1 images of the first boot's CoreImage work. The RG16F one is stored from two raw 16-bit tile values, the R16 one from u16norm.
  '4:0': { bpp: 2, order: [0], dec: v => v / 65535, enc: f => Math.max(0, Math.min(65535, Math.round(f * 65535))), bits: 16 },
  '11:4': { bpp: 4, order: [0, 1], dec: v => halfToFloat(v), enc: f => floatToHalf(f), bits: 16 },
  '11:0': { bpp: 4, order: [0, 1], dec: v => v / 65535, enc: f => Math.max(0, Math.min(65535, Math.round(f * 65535))), bits: 16 },         // RG16 unorm (r163)
  // ASTC 4x4 (r163; G13 0x60 / 2): 16-byte blocks of 4x4 texels, decoded by build/astc.js; read only. Seen: the 2048x2048 wallpaper picture SpringBoard scales down.
  '30:0': { bpp: 16, block: 4, order: [0, 1, 2, 3] },
  '10:4': { bpp: 4, order: [0], dec: v => bitsToFloat(v), enc: f => floatToBits(f), bits: 32 },                                            // R32F (r163; G13 0x21 / 2, Float)
  // RGBA32F (r166; G13 0x38 / 2, Float): 2x2 images of a set of kernels at 3.09e11. RG32F, RG32 uint and RGBA16 unorm follow from the same rule (G13 code / 2) and have not been seen.
  '1c:4': { bpp: 16, order: [0, 1, 2, 3], dec: v => bitsToFloat(v), enc: f => floatToBits(f), bits: 32 },
  '18:4': { bpp: 8, order: [0, 1], dec: v => bitsToFloat(v), enc: f => floatToBits(f), bits: 32 },
  '18:2': { bpp: 8, order: [0, 1], uint: true, bits: 32 },
  '19:0': { bpp: 8, order: [0, 1, 2, 3], dec: v => v / 65535, enc: f => Math.max(0, Math.min(65535, Math.round(f * 65535))), bits: 16 },
  '5:0': { bpp: 2, order: [0, 1], dec: v => v / 255, enc: f => Math.max(0, Math.min(255, Math.round(f * 255))), bits: 8 },                  // R8G8 unorm
};
// The integer in channel k of the pixel at b[o], and the reverse (b's pixel bytes start at zero for packed formats).
const chan = (F, b, o, k) => F.bits === 32 ? (b[o + 4 * k] | b[o + 4 * k + 1] << 8 | b[o + 4 * k + 2] << 16 | b[o + 4 * k + 3] << 24) >>> 0 : F.bits === 16 ? b[o + 2 * k] | b[o + 2 * k + 1] << 8 : F.bits === 8 ? b[o + k] : ((b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> (10 * k)) & (k === 3 ? 3 : 1023);
const putChan = (F, b, o, k, v) => {
  if (F.bits === 32) for (let i = 0; i < 4; i++) b[o + 4 * k + i] = v >>> (8 * i); else if (F.bits === 16) { b[o + 2 * k] = v; b[o + 2 * k + 1] = v >> 8; } else if (F.bits === 8) b[o + k] = v;
  else { const x = ((k ? b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24 : 0) | v << (10 * k)) >>> 0; b[o] = x; b[o + 1] = x >>> 8; b[o + 2] = x >>> 16; b[o + 3] = x >>> 24; }
};
const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer), bitsToFloat = v => { U1[0] = v; return F1[0]; }, floatToBits = f => { F1[0] = f; return U1[0]; };
function halfToFloat(h) { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; if (e === 0) return s * m * 2 ** -24; if (e === 31) return m ? NaN : s * Infinity; return s * (1 + m / 1024) * 2 ** (e - 15); }
function floatToHalf(f) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, f); const x = b.getUint32(0), s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff; if (e <= 0) return s; if (e >= 31) return s | 0x7c00; return s | (e << 10) | (m >> 13); }
const DEC = new Map(), ENC = new Map();              // per format: every container value decoded, every half value encoded
const decTable = (key, F) => { let t = DEC.get(key); if (!t) { t = new Float64Array(F.bits === 16 ? 65536 : F.bits === 10 ? 1024 : 256); for (let i = 0; i < t.length; i++) t[i] = F.dec(i, 0); DEC.set(key, t); } return t; };
const encTable = (key, F) => { let t = ENC.get(key); if (!t) { t = new Uint16Array(65536); for (let i = 0; i < 65536; i++) t[i] = F.enc(halfToFloat(i), 0); ENC.set(key, t); } return t; };
// Sampler wrap modes (cmdbuf.xml): 0 clamp to edge, 1 repeat, 2 mirrored repeat, 3 clamp to border (r162), 5 mirrored clamp to edge. Until r157 0 was taken for repeat: with it the edges of a converted
// HEIC tile showed the opposite side's colour.
const wrapMode = w => { const v = Number(w & 7n); if (v > 3 && v !== 5) throw new Error('sampler wrap mode ' + v + ' not modelled'); return v; };
const wrapIndex = (i, n, m) => {
  if (m === 1) return ((i % n) + n) % n;
  if (m === 2) { const k = ((i % (2 * n)) + 2 * n) % (2 * n); return k < n ? k : 2 * n - 1 - k; }
  if (m === 3 && !(i >= 0 && i < n)) return -1;             // the border colour
  if (m === 5 && i < 0) i = -1 - i;
  return Math.max(0, Math.min(n - 1, i));
};
class G12Surface {
  // kind 'tex' (24-byte texture descriptor) or 'pbe'; mem: { bytes(va: bigint, n), write(va: bigint, Uint8Array) }
  constructor(mem, va, kind) {
    const b = mem.bytes(va, 24), q = o => b.slice(o, o + 8).reduceRight((v, x) => (v << 8n) | BigInt(x), 0n);
    const w0 = q(0), w1 = q(8), w2 = q(16);
    this.mem = mem; this.va = va; this.kind = kind; this.words = [w0, w1, w2];
    this.dim = Number(w0 & 0xfn); this.layout = Number((w0 >> 4n) & 3n); this.channels = Number((w0 >> 6n) & 0x3fn); this.type = Number((w0 >> 12n) & 7n);
    if (kind === 'tex') { const z = Number((w0 >> 15n) & 0xfffn); this.swz = [0, 1, 2, 3].map(c => (z >> (3 * c)) & 7); this.w = Number((w0 >> 27n) & 0x3fffn) + 1; this.h = Number((w0 >> 41n) & 0x3fffn) + 1; }
    else { const z = Number((w0 >> 15n) & 0xffn); this.swz = [0, 1, 2, 3].map(c => (z >> (2 * c)) & 3); this.w = Number((w0 >> 23n) & 0x3fffn) + 1; this.h = Number((w0 >> 37n) & 0x3fffn) + 1; }
    this.addr = kind === 'tex' ? ((w1 >> 2n) & 0xfffffffffn) << 4n : (w1 & 0xfffffffffn) << 4n;
    this.meta = kind === 'pbe' ? (w2 & 0xfffffffffn) << 4n : null;
    this.key = this.channels.toString(16) + ':' + this.type;
    // Mip levels (r165). Texture: first level at word 0 bits 55..58, last at 59..62 (G13 one higher, like its other fields). PBE: level at word 1 bits 36..39, number of levels - 1 at 40..43 (as G13).
    // Read from the blur kernel of 2.46e11, whose six launches read level n and write n + 1 of one 144x108 image. A surface object is one level: w, h and addr are that level's; level(n) gives the others.
    const tiled = (this.layout & 1) === 1, first = !tiled ? 0 : Number(kind === 'tex' ? w0 >> 55n & 15n : w1 >> 36n & 15n), last = kind === 'tex' && tiled ? Math.max(first, Number(w0 >> 59n & 15n)) : first;
    this.first = first; this.levels = last - first + 1; this.w0 = this.w; this.h0 = this.h; this.addr0 = this.addr;
    if (kind === 'tex' && this.key === '21:0' && this.layout === 0) { this.twoPlanes(w1, w2); return; }
    this.fmt = FORMATS[this.key];
    if (!this.fmt) throw new Error(`${kind} format channels 0x${this.channels.toString(16)} type ${this.type} not modelled (descriptor 0x${va.toString(16)}: ${w0.toString(16)} ${w1.toString(16)} ${w2.toString(16)})`);
    if (this.fmt.block) { this.blocks4(w1); if (first) this.toLevel(first); return; }
    // Bit 5 set (r157: values 2 and 3 of this field): seen on images that shaders write and that have no compression data (second address 0), linear with a row length or tiled. Bit 4 alone
    // says tiled. Tiled ones without compression get Mesa's tiles (layout.c); all seen so far were written and read by the GPU only.
    const plain = this.layout === 3;
    this.layout &= 1;
    // tiles: Mesa's 16 KB tiles, except 8 bytes/pixel: 32x32 (backboardd's 900x1792 BGRA10_XR target is allocated 928x1792x8
    // bytes with its metadata right after, which 64x32 tiles would overrun)
    const bpp = this.fmt.bpp, [tw, th] = bpp === 8 && !plain ? [32, 32] : MAXTILE[bpp] || [32, 32];
    this.tw = Math.min(tw, pot(this.w)); this.th = Math.min(th, pot(this.h)); this.tilesX = Math.ceil(this.w / this.tw);
    // linear: the row length, (bytes - 16) >> 4, at word 1 bits 46..62 of a texture and 44..60 of a PBE; the next bit is a flag (r163: set on a 182-pixel wide PBE whose texture says 768 bytes a row) (r152: both descriptors of one launch image say 3328 for 828 x 4)
    this.stride = this.layout === 0 ? (Number((w1 >> (kind === 'tex' ? 46n : 44n)) & 0x1ffffn) << 4) + 16 : 0;
    this.maxTile = [tw, th]; if (first) this.toLevel(first);
  }
  // Make this surface level n of its image. Offsets as in Mesa's ail_initialize_gpu_tiled (src/asahi/layout/layout.c): levels follow one another, each padded to 128 bytes; full tiles as long as the
  // level (halved without rounding) is at least a tile both ways, then power-of-two levels.
  toLevel(n) {
    const B = this.fmt.block || 1, bpp = this.fmt.bpp, [tw, th] = this.maxTile, up = x => Math.ceil(x / B), W = up(this.w0), H = up(this.h0), sx = Math.ceil(W / tw), sy = Math.ceil(H / th);
    let pl = 0; for (let w = B * W, h = B * H; up(w) >= tw && up(h) >= th; pl++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
    const small = (x, l) => B > 1 ? Math.max(1, pot(x) >> l) : l < pl ? 0 : Math.max(1, pot(Math.max(1, x >> pl)) >> (l - pl)); let off = 0;
    for (let l = 0; l < n; l++) {
      let el; if (l < pl) { const m = (1 << l) - 1, left = (sx & m) !== 0, bottom = (sy & m) !== 0; el = ((sx * sy >> 2 * l) + (left ? sy >> l : 0) + (bottom ? sx >> l : 0) + (left && bottom ? 1 : 0)) * tw * th; }
      else el = small(W, l) * small(H, l);
      off = Math.ceil((off + el * bpp) / 128) * 128;
    }
    this.addr = this.addr0 + BigInt(off); this.w = Math.max(1, this.w0 >> n); this.h = Math.max(1, this.h0 >> n); this.blocks = null;
    const w = up(this.w), h = up(this.h); this.tw = Math.min(tw, pot(w)); this.th = Math.min(th, pot(h)); this.tilesX = Math.ceil(w / this.tw);
    if (B > 1) { if (n < pl) { if (sx & ((1 << n) - 1)) this.tilesX = Math.ceil((w + 1) / this.tw); } else { this.tw = Math.min(tw, small(W, n)); this.th = Math.min(th, small(H, n)); this.tilesX = Math.ceil(w / this.tw); } }
  }
  // the n-th level this descriptor shows (0 = this object)
  level(n) {
    n = Math.max(0, Math.min(this.levels - 1, n)); if (!n) return this;
    const L = this.levelCache || (this.levelCache = []); if (!L[n]) { const S = Object.create(Object.getPrototypeOf(this)); Object.assign(S, this, { blocks: null, levelCache: null, levels: 1 }); if (this.fmt.block) S.blocks4(this.words[1]); S.toLevel(this.first + n); L[n] = S; }
    return L[n];
  }
  // sample() of an image with several levels at a level of detail. Sampler: lowest and highest LOD at bits 0..9 and 10..19 (6 bits of fraction), minify filter 25..26, mip filter 27..28 (0 none, 1 nearest, 2 linear).
  sampleLod(samplerWord, u, v, lod) {
    const sw = BigInt(samplerWord), mip = Number(sw >> 27n & 3n), lo = Number(sw & 1023n) / 64, hi = Number(sw >> 10n & 1023n) / 64;
    lod = Math.max(lo, Math.min(hi, Number.isNaN(lod) ? 0 : lod)); const word = lod > 0 ? sw & ~(3n << 23n) | (sw >> 25n & 3n) << 23n : sw;
    const at = n => { const S = this.level(n); return S.sample(word, u, v); };
    if (mip === 0 || lod <= 0) return at(0); if (mip === 1) return at(Math.round(lod));
    const n = Math.floor(lod), f = lod - n, a = at(n); if (!f || n + 1 >= this.levels) return a; const b = at(n + 1); return a.map((x, k) => x * (1 - f) + b[k] * f);
  }
  // Two-plane 4:2:0 video (r157, channels 0x21): Y at the first address, CbCr at half size at the second (word 2: address >> 4 in bits 0..35, row bytes / 16 - 1 from bit 36). The
  // sampler gives [Y, Cb, Cr, 1] and the swizzle orders them. Read from a 512x512 HEIC tile: 512 bytes a row in both planes, CbCr starting right behind Y's 512 rows.
  // Both planes are sampled at the same normalized position (chroma in the middle of its 2x2 pixels); where the hardware puts chroma is not known.
  twoPlanes(w1, w2) {
    const plane = (addr, stride, w, h, key) => Object.assign(Object.create(G12Surface.prototype), { mem: this.mem, kind: 'tex', layout: 0, swz: [0, 1, 2, 3], w, h, addr, stride, key, fmt: FORMATS[key] });
    const cw = (this.w + 1) >> 1, ch = (this.h + 1) >> 1;
    this.fmt = { bpp: 1, planes: 2 }; this.stride = (Number((w1 >> 46n) & 0x1ffffn) << 4) + 16;   // bit 63 is a flag of its own (G13 "Extended")
    this.luma = plane(this.addr, this.stride, this.w, this.h, '0:0'); this.chroma = plane((w2 & 0xfffffffffn) << 4n, (Number((w2 >> 36n) & 0x1ffffn) << 4) + 16, cw, ch, '5:0');
    const order = (y, c, out) => { const px = [y[0], c[0], c[1], 1]; for (let k = 0; k < 4; k++) { const z = this.swz[k]; out[k] = z < 4 ? px[z] : z === 4 ? 1 : 0; } return out; };
    this.read = (x, y) => order(this.luma.read(x, y), this.chroma.read(x >> 1, y >> 1), [0, 0, 0, 0]);
    this.sampler = sw => { if (wrapMode(BigInt(sw) >> 29n) === 3 || wrapMode(BigInt(sw) >> 32n) === 3) throw new Error('border colour of a two-plane image not modelled'); const pix = !!((BigInt(sw) >> 38n) & 1n), fy = this.luma.sampler(sw), fc = this.chroma.sampler(sw), a = [0, 0, 0, 0], b = [0, 0, 0, 0];
      return (u, v, out) => { fy(u, v, a); if (pix) fc(u / 2, v / 2, b); else fc(u, v, b); order(a, b, out); }; };
    this.sample = (sw, u, v) => { const out = [0, 0, 0, 0]; this.sampler(sw)(u, v, out); return out; };
  }
  // Block-compressed images: tiles of 16 KB (32x32 blocks), row by row. Inside a tile the lowest address bit is y, not x as in Mesa's G13 layout and as in the formats above: read from the
  // wallpaper itself, where only this order makes the picture continue across every block edge (tools/agx_cs_test.cjs has the check's idea). Whether A13 orders the other tiled formats
  // this way too is not known: so far the GPU both wrote and read them here, which cannot show it.
  blocks4(w1) {
    const n = this.fmt.block, bw = Math.ceil(this.w / n), bh = Math.ceil(this.h / n); this.layout &= 1;
    this.stride = this.layout === 0 ? (Number((w1 >> 46n) & 0x1ffffn) << 4) + 16 : 0; this.tw = Math.min(32, pot(bw)); this.th = Math.min(32, pot(bh)); this.tilesX = Math.ceil(bw / this.tw); this.maxTile = [32, 32];
    if (this.kind !== 'tex') throw new Error('a compressed image as a target');
    const cache = new Map(), swz = this.swz;
    const block = (x, y) => { const k = y * 65536 + x; let p = cache.get(k); if (!p) cache.set(k, p = decodeBlock(this.mem.bytes(this.addr + BigInt(this.blockOffset(x, y)), 16), 0, n, n)); return p; };
    this.read = (x, y) => { const p = block(Math.floor(x / n), Math.floor(y / n)), o = ((y % n) * n + x % n) * 4; return swz.map(z => z < 4 ? p[o + z] : z === 4 ? 1 : 0); };
    this.texels = (bx, by) => { const key = by * 1024 + bx, B = this.blocks || (this.blocks = new Map()); let t = B.get(key); if (t) return t; t = new Float64Array(4096);
      for (let y = 0; y < 32 && by * 32 + y < this.h; y++) for (let x = 0; x < 32 && bx * 32 + x < this.w; x++) { const c = this.read(bx * 32 + x, by * 32 + y); for (let k = 0; k < 4; k++) t[(y * 32 + x) * 4 + k] = c[k]; }
      B.set(key, t); return t; };
  }
  blockOffset(x, y) {
    if (this.layout === 0) return y * this.stride + x * 16;
    return ((Math.floor(y / this.th) * this.tilesX + Math.floor(x / this.tw)) * this.tw * this.th + tileIndex(y % this.th, x % this.tw, this.th, this.tw)) * 16;
  }
  offset(x, y) {
    const bpp = this.fmt.bpp;
    if (this.layout === 0) return y * this.stride + x * bpp;
    const tx = Math.floor(x / this.tw), ty = Math.floor(y / this.th);
    return ((ty * this.tilesX + tx) * this.tw * this.th + tileIndex(x % this.tw, y % this.th, this.tw, this.th)) * bpp;
  }
  read(x, y) {                                          // -> [r, g, b, a] floats
    const F = this.fmt, b = this.mem.bytes(this.addr + BigInt(this.offset(x, y)), F.bpp), n = F.order.length, ch = [0, 0, 0, 1];
    for (let k = 0; k < n; k++) ch[k] = F.dec(chan(F, b, 0, k), k);
    return this.swz.map(z => z < 4 ? ch[z] : z === 4 ? 1 : 0);
  }
  // Fast paths (same results as read / write / sample, checked by tools/agx_jit_test.cjs).
  // texels(bx, by): the 32x32 block at (32 bx, 32 by) decoded to doubles, r g b a per texel, kept for the life of this object
  // (one job: the CPU does not run meanwhile, and a job's own target is written through another object).
  texels(bx, by) {
    const key = by * 1024 + bx, B = this.blocks || (this.blocks = new Map()); let t = B.get(key); if (t) return t;
    const F = this.fmt, bpp = F.bpp, n = F.order.length, x0 = bx * 32, y0 = by * 32, nx = Math.min(32, this.w - x0), ny = Math.min(32, this.h - y0);
    t = new Float64Array(4096); const ch = [0, 0, 0, 1], dec = F.bits === 32 ? null : decTable(this.key, F);
    let buf, at;
    if (this.layout === 0) { const base = this.offset(x0, y0); buf = this.mem.bytes(this.addr + BigInt(base), (ny - 1) * this.stride + nx * bpp); at = (x, y) => y * this.stride + x * bpp; }
    else if (this.tw >= 32 && this.th >= 32) { buf = this.mem.bytes(this.addr + BigInt(this.offset(x0, y0)), 1024 * bpp); at = (x, y) => morton(x, y) * bpp; }   // a 32x32 block is contiguous in Morton order
    else { const base = this.offset(0, 0); buf = this.mem.bytes(this.addr + BigInt(base), this.tilesX * this.tw * Math.ceil(this.h / this.th) * this.th * bpp); at = (x, y) => this.offset(x0 + x, y0 + y); }
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const o = at(x, y), d = (y * 32 + x) * 4;
      for (let k = 0; k < n; k++) ch[k] = !dec ? F.dec(chan(F, buf, o, k), k) : F.bits === 10 ? (k === 3 ? F.dec(chan(F, buf, o, 3), 3) : dec[chan(F, buf, o, k)]) : dec[F.bits === 16 ? buf[o + 2 * k] | buf[o + 2 * k + 1] << 8 : buf[o + k]];
      for (let c = 0; c < 4; c++) { const z = this.swz[c]; t[d + c] = z < 4 ? ch[z] : z === 4 ? 1 : 0; }
    }
    B.set(key, t); return t;
  }
  // sampler(word) -> (u, v, out): sample() with the sampler word decoded once; out gets r g b a
  sampler(samplerWord) {
    if (wrapMode(BigInt(samplerWord) >> 29n) === 3 || wrapMode(BigInt(samplerWord) >> 32n) === 3) return (u, v, out) => { const r = this.sample(samplerWord, u, v); for (let k = 0; k < 4; k++) out[k] = r[k]; };
    const sw = BigInt(samplerWord), pix = !!((sw >> 38n) & 1n), linear = Number((sw >> 23n) & 3n) === 1, W = this.w, H = this.h;
    const wS = wrapMode(sw >> 29n), wT = wrapMode(sw >> 32n);
    const wrap = wrapIndex;
    const ok = Number.isFinite;
    if (!linear) return (u, v, out) => {
      if (!ok(u) || !ok(v)) { const r = this.sample(samplerWord, u, v); for (let k = 0; k < 4; k++) out[k] = r[k]; return; }
      const x = wrap(Math.floor(pix ? u : u * W), W, wS), y = wrap(Math.floor(pix ? v : v * H), H, wT), t = this.texels(x >> 5, y >> 5), o = ((y & 31) * 32 + (x & 31)) * 4;
      out[0] = t[o]; out[1] = t[o + 1]; out[2] = t[o + 2]; out[3] = t[o + 3];
    };
    return (u, v, out) => {
      if (!ok(u) || !ok(v)) { const r = this.sample(samplerWord, u, v); for (let k = 0; k < 4; k++) out[k] = r[k]; return; }
      const x = (pix ? u : u * W) - 0.5, y = (pix ? v : v * H) - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const xa = wrap(x0, W, wS), xb = wrap(x0 + 1, W, wS), ya = wrap(y0, H, wT), yb = wrap(y0 + 1, H, wT);
      const A = this.texels(xa >> 5, ya >> 5), B = this.texels(xb >> 5, ya >> 5), C = this.texels(xa >> 5, yb >> 5), D = this.texels(xb >> 5, yb >> 5);
      const a = ((ya & 31) * 32 + (xa & 31)) * 4, b = ((ya & 31) * 32 + (xb & 31)) * 4, c = ((yb & 31) * 32 + (xa & 31)) * 4, d = ((yb & 31) * 32 + (xb & 31)) * 4;
      for (let k = 0; k < 4; k++) out[k] = (A[a + k] * (1 - fx) + B[b + k] * fx) * (1 - fy) + (C[c + k] * (1 - fx) + D[d + k] * fx) * fy;
    };
  }
  // write a 32x32 block of half-float rgba colours (tile16[at + stride * (y * 32 + x) + c]); false if this surface has no contiguous 32x32 blocks
  writeHalfBlock(bx, by, tile16, at, stride) {
    const linear = this.layout === 0; if (this.fmt.bits === 32) return false; if (!linear && (this.tw < 32 || this.th < 32)) return false;
    const F = this.fmt, bpp = F.bpp, n = F.order.length, x0 = bx * 32, y0 = by * 32, nx = Math.min(32, this.w - x0), ny = Math.min(32, this.h - y0); if (nx <= 0 || ny <= 0) return true;
    const va = this.addr + BigInt(this.offset(x0, y0)), buf = linear || (nx === 32 && ny === 32) ? new Uint8Array(1024 * bpp) : this.mem.bytes(va, 1024 * bpp), enc = encTable(this.key, F), zero = F.enc(0, 0);
    const from = [-1, -1, -1, -1]; this.swz.forEach((z, c) => { if (z < 4 && from[z] < 0) from[z] = c; });   // a surface without alpha names channel 0 for it: the first colour that names a channel is the one stored
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const s = at + stride * (y * 32 + x), o = (linear ? y * 32 + x : morton(x, y)) * bpp;
      for (let k = 0; k < n; k++) { if (F.bits === 10 && k === 3) { putChan(F, buf, o, 3, from[3] < 0 ? 0 : F.enc(halfToFloat(tile16[s + from[3]]), 3)); continue; }
        const v = from[k] < 0 ? zero : enc[tile16[s + from[k]]]; if (F.bits === 16) { buf[o + 2 * k] = v; buf[o + 2 * k + 1] = v >> 8; } else if (F.bits === 8) buf[o + k] = v; else putChan(F, buf, o, k, v); }
    }
    if (linear) for (let y = 0; y < ny; y++) this.mem.write(va + BigInt(y * this.stride), buf.subarray(y * 32 * bpp, (y * 32 + nx) * bpp));
    else this.mem.write(va, buf);
    return true;
  }
  readUint(x, y) {                                     // four 32-bit integers through the swizzle (missing channels 0, 0, 1)
    const n = this.fmt.order.length, b = this.mem.bytes(this.addr + BigInt(this.offset(x, y)), 4 * n), ch = [0, 0, 0, 1];
    for (let k = 0; k < n; k++) ch[k] = (b[4 * k] | b[4 * k + 1] << 8 | b[4 * k + 2] << 16 | b[4 * k + 3] << 24) >>> 0;
    return this.swz.map(z => z < 4 ? ch[z] : z === 4 ? 1 : 0);
  }
  writeUint(x, y, v) {                                 // up to four 32-bit integers, stored as they are
    const n = this.fmt.order.length, out = new Uint8Array(4 * n); for (let k = 0; k < n; k++) { const z = this.swz.indexOf(k), w = z < 0 ? 0 : v[z]; for (let b = 0; b < 4; b++) out[4 * k + b] = w >>> (8 * b); }
    this.mem.write(this.addr + BigInt(this.offset(x, y)), out);
  }
  write(x, y, rgba) {
    const F = this.fmt, n = F.order.length, out = new Uint8Array(F.bpp), ch = [0, 0, 0, 0];
    for (let c = 3; c >= 0; c--) if (this.swz[c] < 4) ch[this.swz[c]] = rgba[c];
    for (let k = 0; k < n; k++) putChan(F, out, 0, k, F.enc(ch[k], k));
    this.mem.write(this.addr + BigInt(this.offset(x, y)), out);
  }
  // Border colour (sampler bits 55..56: transparent black, opaque black, opaque white, custom), through the image's swizzle, so that an image without alpha gives alpha 1 (Metal's clampToZero)
  border(sw) {
    const c = Number((sw >> 55n) & 3n); if (c === 3) throw new Error('custom border colour not modelled');
    const px = [[0, 0, 0, 0], [0, 0, 0, 1], [1, 1, 1, 1]][c]; return this.swz.map(z => z < 4 ? px[z] : z === 4 ? 1 : 0);
  }
  // an integer image read through a sampler (r162): only the nearest texel makes sense, and it comes back as it is
  sampleUint(samplerWord, u, v) {
    const sw = BigInt(samplerWord), pix = !!((sw >> 38n) & 1n); if ((sw >> 23n) & 15n) throw new Error('filtered read of an integer texture not modelled (sampler 0x' + sw.toString(16) + ')');
    const x = wrapIndex(Math.floor(pix ? u : u * this.w), this.w, wrapMode(sw >> 29n)), y = wrapIndex(Math.floor(pix ? v : v * this.h), this.h, wrapMode(sw >> 32n));
    return x < 0 || y < 0 ? this.border(sw) : this.readUint(x, y);
  }
  // sampler: G13 Sampler layout (Magnify 23..24, Minify 25..26, Wrap S 29..31, Wrap T 32..34, pixel coordinates bit 38)
  sample(samplerWord, u, v) {
    const sw = BigInt(samplerWord), pix = !!((sw >> 38n) & 1n), linear = Number((sw >> 23n) & 3n) === 1;
    const wrapS = wrapMode(sw >> 29n), wrapT = wrapMode(sw >> 32n);
    let x = pix ? u : u * this.w, y = pix ? v : v * this.h;
    const wrap = wrapIndex;
    const read = (i, j) => i < 0 || j < 0 ? this.border(sw) : this.read(i, j);
    if (!linear) return read(wrap(Math.floor(x), this.w, wrapS), wrap(Math.floor(y), this.h, wrapT));
    x -= 0.5; y -= 0.5; const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const t = (i, j) => read(wrap(i, this.w, wrapS), wrap(j, this.h, wrapT));
    const a = t(x0, y0), b = t(x0 + 1, y0), c = t(x0, y0 + 1), d = t(x0 + 1, y0 + 1);
    return a.map((_, k) => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
  }
}
module.exports.G12Surface = G12Surface;
module.exports.G12_FORMATS = FORMATS;
