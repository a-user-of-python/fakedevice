'use strict';
// AGX G12 fragment (3D) job front end (r138): turns the firmware's 3D job record into shader runs on build/agx_usc.js.
//   record +0x1b0  u64  USC base (GPU VA of the shader heap; TA record +0xc8 holds the same)
//   record +0x88   u32  background (load/clear) pipeline = USC base + (v & ~0x3f)   (+0x80 = 0xffff8002 next to it)
//   record +0x3c4  u32  end-of-tile (store) pipeline   = USC base + (v & ~0x3f)
//   record +0xb0/+0xb4  framebuffer width / height;  +0x4c = 0x00040004 read as tiles across / down (64/4 = 16 px tiles)
// A pipeline is a list of 8-byte USC control words (G13 cmdbuf.xml start/size/address bit layout, G12 tag values):
//   tag 0x17 texture (start bits 8..15, count bits 20..25, address (v>>26)<<2), tag 0x13 sampler (same),
//   tag 0x03 uniform (start half bits 8..15, size halves bits 20..25, address (v>>26)<<2),
//   tag 0x1f shader (fragment) or 0x2f (vertex, capture 5): code offset from USC base in bits 32..63 with the low 6 bits
//   flags (r139: programs start 64-byte aligned in the heap; capture 5's triangle fragment program is at +0x28240 and its
//   word says 0x28251), then the preshader word: tag 0x01 with code offset in bits 48..63 (0 = none), or tag 0x00 / 0x02
//   (none; 0x02 seen after the vertex shader word). The list ends after the preshader word.
// Run order per job: preshader once (it writes uniforms), background program per pixel into a tile buffer (st_tile),
// end-of-tile program once per tile (imgwblk copies the tile buffer block into the render target texture).
// Everything above was read from capture 4 (gputest clear, STAGE5-LOG r138). Unverified: tile size (16 vs 32),
// the G12 texture descriptor beyond width/height/address, twiddled layout of the target, the compression metadata
// page the descriptor's third word points at, and what the hardware does with more than one pixel format.
const { SimdGroup, halfToF, bitsToF } = require('./agx_usc.js');
const morton = (x, y) => { let r = 0; for (let i = 0; i < 16; i++) r |= ((x >> i) & 1) << (2 * i) | ((y >> i) & 1) << (2 * i + 1); return r >>> 0; };   // as agx_tex.js

const M40 = (1n << 40n) - 1n;
// mem: { bytes(va: bigint, n) -> Uint8Array (zeros where unmapped), write(va: bigint, Uint8Array) }
function u64(mem, va) { const b = mem.bytes(va, 8); let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; }
function u32(buf, off) { return (buf[off] | buf[off + 1] << 8 | buf[off + 2] << 16 | buf[off + 3] << 24) >>> 0; }

function parsePipeline(mem, va, max = 16) {
  const p = { va, uniforms: [], textures: [], samplers: [], shader: null, preshader: null, words: [] };
  for (let i = 0; i < max; i++) {
    const v = u64(mem, va + BigInt(8 * i)), tag = Number(v & 0xffn); p.words.push(v);
    const start = Number((v >> 8n) & 0xffn), size = Number((v >> 20n) & 0x3fn), addr = ((v >> 26n) << 2n) & M40;
    if (tag === 0x03) p.uniforms.push({ start, size, addr });
    else if (tag === 0x17) p.textures.push({ start, count: size, addr });
    else if (tag === 0x13) p.samplers.push({ start, count: size, addr });
    else if (tag === 0x1f || tag === 0x2f) { p.shader = Number((v >> 32n) & 0xffffffc0n); p.shaderTag = tag; p.shaderFlags = Number((v >> 32n) & 0x3fn); }
    else if (p.shader !== null && (tag === 0x01 || tag === 0x00 || tag === 0x02)) { const c = Number((v >> 48n) & 0xffffn); p.preshader = tag === 1 && c ? (p.shader & ~0xffff) | c : null; break; }   // r139: 16-bit field, same 64 KB window as the shader (capture 5: shader +0x28440, field 0x8480, program at +0x28480)
    else throw new Error('USC word 0x' + v.toString(16) + ' (tag 0x' + tag.toString(16) + ') at 0x' + (va + BigInt(8 * i)).toString(16) + ' not understood');
  }
  if (p.shader === null) throw new Error('pipeline at 0x' + va.toString(16) + ' has no shader word');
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
function setupTriangle(t) {
  let [a, b, c] = t.v; if (edgeF(a, b, c.x, c.y) < 0) [b, c] = [c, b];          // both windings drawn (cull mode not decoded)
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const plane = (f0, f1, f2) => { const A = ((f1 - f0) * (c.y - a.y) - (f2 - f0) * (b.y - a.y)) / det, B = ((f2 - f0) * (b.x - a.x) - (f1 - f0) * (c.x - a.x)) / det; return { a: A, b: B, c: f0 - A * a.x - B * a.y }; };
  const nOut = Math.max(a.out.length, b.out.length, c.out.length), persp = [plane(1 / a.w, 1 / b.w, 1 / c.w)], lin = [plane(1, 1, 1)];
  for (let k = 4; k < nOut; k++) { const g = v => v.out[k] || 0; persp.push(plane(g(a) / a.w, g(b) / b.w, g(c) / c.w)); lin.push(plane(g(a), g(b), g(c))); }
  const covers = (x, y) => { const e0 = edgeF(b, c, x, y), e1 = edgeF(c, a, x, y), e2 = edgeF(a, b, x, y);
    return (e0 > 0 || (e0 === 0 && topLeft(b, c))) && (e1 > 0 || (e1 === 0 && topLeft(c, a))) && (e2 > 0 || (e2 === 0 && topLeft(a, b))); };
  return { a, b, c, persp, lin, covers, x0: Math.min(a.x, b.x, c.x), x1: Math.max(a.x, b.x, c.x), y0: Math.min(a.y, b.y, c.y), y1: Math.max(a.y, b.y, c.y) };
}

// prims: triangles from build/agx_ta.js runVertexJob (same tiler buffer); each is shaded with its own fragment pipeline
// after the background program and before the end-of-tile program, in submission order, per tile (as a tile-based GPU).
function runFragmentJob({ mem, record, rtFormat = 'bgra8', layout = 'twiddled', tileSize, log = () => {}, prims = [] }) {
  const usc = u64({ bytes: (va, n) => record.subarray(Number(va), Number(va) + n) }, 0x1b0n);
  const width = u32(record, 0xb0), height = u32(record, 0xb4);
  const tilesX = u32(record, 0x4c) & 0xffff, tilesY = u32(record, 0x4c) >>> 16;
  const T = tileSize || (tilesX ? Math.ceil(width / tilesX) : 32);
  const bg = parsePipeline(mem, usc + BigInt(u32(record, 0x88) & ~0x3f));
  const eot = parsePipeline(mem, usc + BigInt(u32(record, 0x3c4) & ~0x3f));
  log(`3D job: ${width}x${height}, ${T}px tiles (${tilesX}x${tilesY}), USC 0x${usc.toString(16)}, background shader +0x${bg.shader.toString(16)}` +
    (bg.preshader ? ` preshader +0x${bg.preshader.toString(16)}` : '') + `, end-of-tile shader +0x${eot.shader.toString(16)}`);
  const code = off => mem.bytes(usc + BigInt(off), 0x400);
  const stats = { preshader: 0, bgGroups: 0, eotGroups: 0, blocks: 0, pixels: 0 };

  // background: shared uniforms, preshader once
  const bgUni = new Uint16Array(512); loadUniforms(mem, bg, bgUni);
  if (bg.preshader) { const g = new SimdGroup({ code: code(bg.preshader), mem, uniforms: bgUni, lanesActive: 1 }); g.run(1e5); stats.preshader++; }
  const eotUni = new Uint16Array(512); loadUniforms(mem, eot, eotUni);
  const textures = eot.textures.flatMap(t => Array.from({ length: t.count }, (_, k) => parseTexture(mem, t.addr + BigInt(24 * k))));
  for (const t of textures) log(`render target texture: ${t.width}x${t.height} at 0x${t.addr.toString(16)} (descriptor 0x${t.va.toString(16)}, low bits 0x${t.low.toString(16)}, second address 0x${t.meta.toString(16)})`);

  const tris = prims.map(t => {
    const st = setupTriangle(t), fp = t.frag, uni = new Uint16Array(512); loadUniforms(mem, fp, uni);
    if (fp.preshader) { const g = new SimdGroup({ code: code(fp.preshader), mem, uniforms: uni, lanesActive: 1 }); g.run(1e5); stats.preshader++; }
    return { ...st, code: mem.bytes(usc + BigInt(fp.shader), 0x1000), uni };
  });
  stats.fragGroups = 0; stats.fragPixels = 0;
  const TB = 16;                                            // tile buffer bytes per pixel (st_tile offsets are in bytes)
  for (let ty = 0; ty * T < height; ty++) for (let tx = 0; tx * T < width; tx++) {
    const tb = new Uint8Array(T * T * TB);
    const tileHook = row => (G, l, I) => {
      const st = I.name === 'st_tile', r = st ? I.srcs[0] : I.dests[0], fmt = I.mods.format;
      if (fmt !== 'u8norm') throw new Error('tile format ' + fmt + ' not modelled');
      const comps = typeof I.mods.mask === 'string' && I.mods.mask !== 'none' ? I.mods.mask.length : 4;
      const base = (row * T + l) * TB + (I.imms.offset || 0);
      for (let k = 0; k < comps; k++) {
        const reg = { kind: 'reg', value: r.value + k * (r.size32 ? 2 : 1), size32: r.size32 };
        if (st) { const f = r.size32 ? bitsToF(Number(G.read(l, reg, 32))) : halfToF(Number(G.read(l, reg, 16))); tb[base + k] = Math.round(Math.min(1, Math.max(0, f)) * 255); }
        else G.write(l, reg, BigInt(Math.round(tb[base + k] / 255 * 1024)));   // ld_tile not used by the clear job
      }
    };
    for (let row = 0; row < T; row++) {
      const py = ty * T + row; if (py >= height) break;
      const lanes = Math.min(T, width - tx * T), mask = lanes >= 32 ? 0xffffffff : (1 << lanes) - 1;
      const g = new SimdGroup({ code: code(bg.shader), mem, uniforms: bgUni.slice(), lanesActive: mask, tile: tileHook(row),
        sr: (name, l) => name === 'thread_in_grid_x' ? tx * T + l : name === 'thread_in_grid_y' ? py : 0 });
      g.run(1e5); stats.bgGroups++;
    }
    for (const t of tris) {                                  // triangles binned to this tile, in order
      if (t.x1 < tx * T || t.x0 > (tx + 1) * T || t.y1 < ty * T || t.y0 > (ty + 1) * T) continue;
      for (let row = 0; row < T; row++) {
        const py = ty * T + row; if (py >= height) break;
        let mask = 0; for (let i = 0; i < T && tx * T + i < width; i++) if (t.covers(tx * T + i + 0.5, py + 0.5)) mask |= 1 << i;
        if (!mask) continue;
        const g = new SimdGroup({ code: t.code, mem, uniforms: t.uni.slice(), lanesActive: mask >>> 0, tile: tileHook(row),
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
        g.run(1e5); stats.fragGroups++; for (let m = mask; m; m &= m - 1) stats.fragPixels++;
      }
    }
    const g = new SimdGroup({ code: code(eot.shader), mem, uniforms: eotUni.slice(), lanesActive: 1,
      block: (G, l, I) => {                                  // imgwblk: srcs[0] = tile buffer byte offset, srcs[2] = texture
        if (I.mods.explicit_coords) throw new Error('imgwblk with explicit coordinates not modelled');
        const off = Number(G.read(l, I.srcs[0], 16)), t = textures[I.srcs[2].value];
        if (!t) throw new Error('imgwblk texture ' + I.srcs[2].value + ' not bound');
        for (let row = 0; row < T; row++) for (let i = 0; i < T; i++) {
          const x = tx * T + i, y = ty * T + row; if (x >= t.width || y >= t.height) continue;
          const s = (row * T + i) * TB + off, px = Uint8Array.of(tb[s], tb[s + 1], tb[s + 2], tb[s + 3]);
          const out = rtFormat === 'bgra8' ? Uint8Array.of(px[2], px[1], px[0], px[3]) : px;
          const o = layout === 'linear' ? (y * t.width + x) * 4 : (Math.floor(y / 64) * Math.ceil(t.width / 64) + Math.floor(x / 64)) * 64 * 64 * 4 + morton(x % 64, y % 64) * 4;
          mem.write(t.addr + BigInt(o), out); stats.pixels++;
        }
        stats.blocks++;
      } });
    g.run(1e5); stats.eotGroups++;
  }
  log(`ran preshader x${stats.preshader}, background x${stats.bgGroups} groups, ${tris.length} triangle(s): fragment x${stats.fragGroups} groups / ${stats.fragPixels} pixels, end-of-tile x${stats.eotGroups}, ${stats.blocks} block stores, ${stats.pixels} pixels written`);
  return { width, height, tile: T, bg, eot, textures, stats };
}

module.exports = { runFragmentJob, parsePipeline, parseTexture, morton };
