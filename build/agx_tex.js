'use strict';
// AGX texture fetch for the shader interpreter's smpf/smpi hook: a 24-byte Texture descriptor (agx_genxml 'Texture')
// plus an 8-byte Sampler; 2D level 0; layouts Linear (Stride) and Twiddled (tiles from Mesa ail_get_max_tile_size,
// Morton order inside a tile, tiles row-major); formats R8G8B8A8 / B8G8R8A8-swizzled unorm via the descriptor swizzle;
// nearest or linear filtering, clamp/repeat wrap. Unverified on G12: tile size for images smaller than one tile
// (approximated by the power-of-two size), sRGB decode, compression (rejected).
const { unpack } = require('./agx_genxml.js');
const MAXTILE = { 1: [128, 128], 2: [128, 64], 4: [64, 64], 8: [64, 32], 16: [32, 32] };
const BPP = { R8: 1, R8G8: 2, R16: 2, R5G6B5: 2, R8G8B8A8: 4, R10G10B10A2: 4, R32: 4, R16G16: 4 };
const morton = (x, y) => { let r = 0; for (let i = 0; i < 16; i++) r |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); return r >>> 0; };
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
    return ((ty * this.tilesX + tx) * this.tw * this.th + morton(x % this.tw, y % this.th)) * this.bpp;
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
