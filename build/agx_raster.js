'use strict';
// AGX tiler + fragment pipeline (items 2 and 4 of the GPU plan; AGX-HW.md S4/S6), format-agnostic core:
//   bin screen-space triangles into 32x32 tiles -> per tile: background (clear) -> for each binned triangle, rasterize
//   with edge functions (top-left rule), run the fragment shader on build/agx_usc.js one 32-pixel row at a time
//   (lane = pixel, live mask = coverage), iter/ldcf read plane-equation varyings (one cf = one scalar varying),
//   st_tile/ld_tile access the tile buffer -> end of tile: store the tile buffer to the render target.
// The command-stream front end (VDM/PDM words -> these calls) needs captured G12 command buffers (r101/g10) and is not
// here yet; this module is what it will drive.
const { SimdGroup, halfToF, fToHalf, bitsToF, fToBits } = require('./agx_usc.js');

const TILE = 32;

// cf plane equations for a triangle: for each scalar varying, value(x, y) = a*x + b*y + c (screen space, linear).
// Perspective-correct iteration (iterproj) would divide by interpolated 1/w; flat triangles use w = 1.
function planes(tri, nVar) {
  const [p0, p1, p2] = tri.v;
  const det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
  const out = [];
  for (let k = 0; k < nVar; k++) {
    const f0 = p0.var[k], f1 = p1.var[k], f2 = p2.var[k];
    const a = ((f1 - f0) * (p2.y - p0.y) - (f2 - f0) * (p1.y - p0.y)) / det;
    const b = ((f2 - f0) * (p1.x - p0.x) - (f1 - f0) * (p2.x - p0.x)) / det;
    out.push({ a, b, c: f0 - a * p0.x - b * p0.y });
  }
  return out;
}

const edge = (a, b, x, y) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
const topLeft = (a, b) => (a.y === b.y && b.x < a.x) || b.y > a.y;   // for counter-clockwise in y-down after orient

// formats in the tile buffer / render target (bytes per pixel and pack/unpack from per-component floats)
const FMT = {
  u8norm: { size: 1, pack: f => Math.round(Math.min(1, Math.max(0, f)) * 255), unpack: v => v / 255 },
  f16: { size: 2, pack: f => fToHalf(f), unpack: v => halfToF(v) },
  i32: { size: 4, pack: f => f >>> 0, unpack: v => v },
};

class Raster {
  // rt: { width, height, data: Uint8Array (stride*height), stride, format: 'bgra8' | 'rgba8' }
  constructor({ rt, frag, uniforms, clear = [0, 0, 0, 1], tileBytes = 8, mem }) {
    this.rt = rt; this.frag = frag; this.uniforms = uniforms; this.clear = clear; this.tileBytes = tileBytes; this.mem = mem;
    this.stats = { tiles: 0, prims: 0, groups: 0, pixels: 0 };
  }
  draw(tris) {
    const { width, height } = this.rt;
    const tw = Math.ceil(width / TILE), th = Math.ceil(height / TILE);
    const bins = Array.from({ length: tw * th }, () => []);
    for (const t of tris) {                                          // tiler: bin by bounding box
      let [a, b, c] = t.v; if (edge(a, b, c.x, c.y) < 0) { t.v = [a, c, b]; [a, b, c] = t.v; }   // orient CCW (y down: positive area)
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x) / TILE)), x1 = Math.min(tw - 1, Math.floor(Math.max(a.x, b.x, c.x) / TILE));
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y) / TILE)), y1 = Math.min(th - 1, Math.floor(Math.max(a.y, b.y, c.y) / TILE));
      t.planes = planes(t, t.v[0].var.length);
      for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) bins[ty * tw + tx].push(t);
      this.stats.prims++;
    }
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) this.tile(tx, ty, bins[ty * tw + tx]);
  }
  tile(tx, ty, prims) {
    this.stats.tiles++;
    const tb = new Uint8Array(TILE * TILE * this.tileBytes);           // tile buffer, background = clear colour
    for (let i = 0; i < TILE * TILE; i++) this.clear.forEach((f, k) => { tb[i * this.tileBytes + k] = FMT.u8norm.pack(f); });
    for (const t of prims) {
      const [a, b, c] = t.v;
      for (let row = 0; row < TILE; row++) {
        const py = ty * TILE + row; if (py >= this.rt.height) break;
        let mask = 0;
        for (let i = 0; i < TILE; i++) {
          const px = tx * TILE + i; if (px >= this.rt.width) break;
          const x = px + 0.5, y = py + 0.5;
          const e0 = edge(b, c, x, y), e1 = edge(c, a, x, y), e2 = edge(a, b, x, y);
          const inside = (e0 > 0 || (e0 === 0 && topLeft(b, c))) && (e1 > 0 || (e1 === 0 && topLeft(c, a))) && (e2 > 0 || (e2 === 0 && topLeft(a, b)));
          if (inside) mask |= 1 << i;
        }
        if (!mask) continue;
        this.stats.groups++; this.stats.pixels += popcount(mask);
        const g = new SimdGroup({ code: this.frag, mem: this.mem, uniforms: this.uniforms, lanesActive: mask,
          sr: (name, l) => name === 'thread_in_grid_x' ? tx * TILE + l : name === 'thread_in_grid_y' ? py : 0,
          varyings: (G, l, I) => {
            const d = I.dests[0], cf = I.srcs[0].value, n = d.count || 1, x = tx * TILE + l + 0.5, y = py + 0.5;
            for (let k = 0; k < n; k++) {
              const p = t.planes[cf + k]; const v = p ? p.a * x + p.b * y + p.c : 0;
              G.writeF(l, { kind: 'reg', value: d.value + k * (d.size32 ? 2 : 1), size32: d.size32 }, v);
            }
          },
          tile: (G, l, I) => {
            const st = I.name === 'st_tile', r = st ? I.srcs[0] : I.dests[0], fmt = FMT[I.mods.format] || FMT.u8norm;
            const comps = typeof I.mods.mask === 'string' && I.mods.mask !== 'none' ? I.mods.mask.length : 4;
            const base = (row * TILE + l) * this.tileBytes + (I.imms.offset || 0);
            for (let k = 0; k < comps; k++) {
              const reg = { kind: 'reg', value: r.value + k * (r.size32 ? 2 : 1), size32: r.size32 };
              const at = base + k * fmt.size;
              if (st) { const f = r.size32 ? bitsToF(Number(G.read(l, reg, 32))) : halfToF(Number(G.read(l, reg, 16))); writeLE(tb, at, fmt.size, fmt.pack(f)); }
              else { const f = fmt.unpack(readLE(tb, at, fmt.size)); G.write(l, reg, r.size32 ? BigInt(fToBits(f)) : BigInt(fToHalf(f))); }
            }
          } });
        // AGX fragment lanes start with r0l = 0 (all live lanes executing)
        g.run(1e5);
      }
    }
    this.endOfTile(tx, ty, tb);
  }
  endOfTile(tx, ty, tb) {                                              // store tile (RGBA8 in tile buffer) to the RT
    const { width, height, data, stride, format } = this.rt;
    for (let row = 0; row < TILE; row++) {
      const py = ty * TILE + row; if (py >= height) break;
      for (let i = 0; i < TILE; i++) {
        const px = tx * TILE + i; if (px >= width) break;
        const s = (row * TILE + i) * this.tileBytes, d = py * stride + px * 4;
        if (format === 'bgra8') { data[d] = tb[s + 2]; data[d + 1] = tb[s + 1]; data[d + 2] = tb[s]; data[d + 3] = tb[s + 3]; }
        else for (let k = 0; k < 4; k++) data[d + k] = tb[s + k];
      }
    }
  }
}
function popcount(m) { let n = 0; while (m) { n += m & 1; m >>>= 1; } return n; }
function writeLE(b, at, n, v) { for (let i = 0; i < n; i++) b[at + i] = (v >>> (8 * i)) & 255; }
function readLE(b, at, n) { let v = 0; for (let i = n - 1; i >= 0; i--) v = (v * 256) + b[at + i]; return v; }

module.exports = { Raster, TILE, planes };
