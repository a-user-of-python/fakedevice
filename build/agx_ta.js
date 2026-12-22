'use strict';
// AGX G12 vertex (TA) job front end (r139): the firmware's TA record -> VDM control stream -> vertex shader runs on
// build/agx_usc.js -> screen-space triangles with their fragment state, for the 3D job (build/agx_job.js) to shade.
// Read from capture 5 (gputest tri, one Metal draw of 3 vertices; STAGE5-LOG r139):
//   TA record +0x04 u32 GPU context index (3D record +0x04 the same; the context table entry the job runs in)
//   TA record +0x40 u64 tiler buffer (TVB) address; the 3D record of the same frame has it at +0x38
//   TA record +0x88 u64 VDM control stream;  +0xc8 u64 USC base (shader heap)
// VDM control stream: 32-bit words, block type in bits 29..31 (as G13 cmdbuf.xml):
//   type 2 VDM state: header bits 1/2/3 = vertex shader word 0 / pipeline word / vertex output counts present, then
//     one more word (zero in capture 5). Pipeline word: USC offset of the vertex pipeline | flags in the low 6 bits.
//   type 0 PPP state update: header bits 0..7 = address bits 32..39, bits 8..15 = size in words; next word address bits
//     0..31. The PPP block itself starts with a presence header; capture 5 shows each piece of state in its own block:
//       0x00800000 + 4 words: fragment shader (word 1 = fragment pipeline USC offset | flags, word 2 = varying bindings)
//       0x00000c00 + 9 words: 3 clip words, then viewport translate x, scale x, translate y, scale y, translate z, scale z
//     other blocks are kept as raw words (cull, depth/stencil, output select: not decoded, not needed for one triangle).
//   type 3 draw: header bits 8..11 primitive (6 in capture 5 = triangle list, the only one seen), bits 22..24 = index
//     count / instance count / start present; non-indexed draws only (header bits 0..7 = index buffer, 0 here).
//   type 6 / 7: end of stream (capture 5 ends with 0xc0000000).
// Vertex shader: one lane per vertex, vertex id in r5, instance id in r6 (Mesa convention, confirmed by capture 5's
// program selecting its constants on r5l); st_var writes output slots. Slots 0..3 = clip position (x, y, z, w), the rest
// varyings in slot order (capture 5: positions and colours come out exactly as the Metal source gives them).
// Varyings to coefficient registers (r167): the fourth word of the fragment state is the offset of a table, a header word (byte 1: number of coefficient registers, cf0 included) and one word a binding:
//   bits 0..1 components - 1, 2..4 how it changes over the triangle (0, 6, 2 = flat from vertex 0, 1, 2; 3 linear; 7 perspective), 5..7 source (0 varying, 1 depth, 2 point coordinate), 8..15 first
//   varying slot (from 1: slot n is vertex output 3 + n), 16..23 first coefficient register. As G13's (cmdbuf.xml CF binding) apart from slots from 1.
//   cf0 = 1/w. Until r167 cf n was taken to be output 3 + n, which holds for simple shaders; CoreAnimation's general one mixes the order
const { SimdGroup, bitsToF, halfToF } = require('./agx_usc.js');
const { parsePipeline, loadUniforms, program } = require('./agx_job.js');

const M40 = (1n << 40n) - 1n;
function u64(mem, va) { const b = mem.bytes(va, 8); let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; }
function u32m(mem, va) { const b = mem.bytes(va, 4); return (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0; }
function u32(buf, off) { return (buf[off] | buf[off + 1] << 8 | buf[off + 2] << 16 | buf[off + 3] << 24) >>> 0; }
const f32 = w => bitsToF(w);

function parseVdm(mem, va, maxWords = 65536) {
  const out = { vertex: null, outputs: null, ppp: [], draws: [], words: 0 };
  let p = va, state = { frag: null, viewport: null, raw: [] };
  const back = [];                                             // return addresses of links taken with the return bit
  for (let n = 0; n < maxWords; n++) {
    const h = u32m(mem, p), type = h >>> 29;
    if (type === 2) {
      const ws = []; const cnt = [1, 2, 3].filter(b => h & (1 << b)).length + 1;
      for (let i = 0; i < cnt; i++) ws.push(u32m(mem, p + BigInt(4 * (i + 1))));
      let i = 0;
      if (h & 2) out.vertexWord0 = ws[i++];
      if (h & 4) out.vertex = ws[i++];
      if (h & 8) out.outputs = ws[i++];
      p += BigInt(4 * (cnt + 1));
    } else if (type === 0) {
      const size = (h >>> 8) & 0xff, addr = (BigInt(h & 0xff) << 32n) | BigInt(u32m(mem, p + 4n));
      const ws = []; for (let i = 0; i < size; i++) ws.push(u32m(mem, addr + BigInt(4 * i)));
      const ph = ws[0];
      if (ph === 0x00800000 && size === 5) state.frag = { word0: ws[1], pipeline: ws[2], bindings: ws[3], word3: ws[4] };
      else if (ph === 0x00000c00 && size === 10) state.viewport = { clip: ws.slice(1, 4), tx: f32(ws[4]), sx: f32(ws[5]), ty: f32(ws[6]), sy: f32(ws[7]), tz: f32(ws[8]), sz: f32(ws[9]) };
      else state.raw.push({ addr, words: ws });
      out.ppp.push({ addr, size, header: ph });
      p += 8n;
    } else if (type === 3) {                                   // Index List (cmdbuf.xml): words follow in bit order
      const prim = (h >>> 8) & 0xff, idxSize = (h >>> 17) & 7, ws = [];
      let q = p + 4n; const next = () => { const w = u32m(mem, q); q += 4n; return w; };
      const index = (h >>> 21) & 1 ? (BigInt(h & 0xff) << 32n) | BigInt(next()) : null;
      const count = (h >>> 22) & 1 ? next() : 0, instances = (h >>> 23) & 1 ? next() : 1, start = (h >>> 24) & 1 ? next() : 0;
      if ((h >>> 25) & 1) { next(); next(); }
      if ((h >>> 26) & 1) throw new Error('indirect draw (VDM 0x' + h.toString(16) + ') not modelled');
      if ((h >>> 27) & 1) next();
      const indexBytes = (h >>> 20) & 1 ? next() * 4 : null;
      out.draws.push({ prim, count, instances, start, index, indexSize: index === null ? 0 : [1, 2, 4][idxSize] || 0, indexBytes,
        restart: !!((h >>> 16) & 1), vertex: out.vertex, state: { ...state, raw: state.raw.slice() } });
      p = q;
    } else if (type === 1) p = (h >>> 27) & 1 && back.length ? back.pop() : p + 4n;   // barrier (draws already run in order here); its Returns bit goes back to the linking stream
    else if (type === 4) {                                     // stream link (cmdbuf.xml): the stream goes on in another buffer
      if ((h >>> 28) & 1) back.push(p + 8n);
      p = (BigInt(h & 0xff) << 32n) | BigInt(u32m(mem, p + 4n));
    }
    else if (type === 6 || type === 7) { out.words = n + 1; return out; }
    else throw new Error('VDM word 0x' + h.toString(16) + ' (type ' + type + ') at 0x' + p.toString(16) + ' not understood');
  }
  throw new Error('VDM stream at 0x' + va.toString(16) + ' did not end');
}

/** The fragment stage's varying table: header (byte 1 = number of coefficient registers), then one word per entry until every register has one.
 * An entry names its first register itself, so the order is free; the one of register 0 is 1/w. */
function parseBindings(mem, va) {
  const n = u32m(mem, va) >>> 8 & 255, out = [], seen = new Set();
  for (let i = 0; seen.size < n; i++) {
    const w = u32m(mem, va + BigInt(4 + 4 * i)), b = { comps: (w & 3) + 1, shade: w >>> 2 & 7, source: w >>> 5 & 7, slot: w >>> 8 & 255, cf: w >>> 16 & 255 };
    const regs = Array.from({ length: b.comps }, (_, k) => b.cf + k);
    if (regs.some(r => r >= n || seen.has(r)) || w >>> 24 || ![0, 2, 3, 6, 7].includes(b.shade) || b.source > 2) throw new Error('varying binding 0x' + w.toString(16) + ' at 0x' + va.toString(16) + ' not understood');
    regs.forEach(r => seen.add(r)); if (b.cf) out.push(b);
  }
  return out;
}

// returns { ctx, tvb, usc, prims: [{ v: [{x, y, z, w, out}], frag: pipeline, fragWord }], stats }
function runVertexJob({ mem, record, log = () => {} }) {
  const R = { bytes: (va, n) => record.subarray(Number(va), Number(va) + n) };
  const ctx = u32(record, 4), tvb = u64(R, 0x40n) & M40, vdm = u64(R, 0x88n) & M40, usc = u64(R, 0xc8n) & M40;
  const s = parseVdm(mem, vdm);
  log(`TA job: context ${ctx}, VDM stream 0x${vdm.toString(16)} (${s.words} words, ${s.ppp.length} PPP blocks, ${s.draws.length} draw(s)), tiler buffer 0x${tvb.toString(16)}, USC 0x${usc.toString(16)}`);
  const prims = [], stats = { draws: 0, vertices: 0, prims: 0, culled: 0 };
  for (const d of s.draws) {
    if (![6, 9, 11].includes(d.prim)) throw new Error('primitive type ' + d.prim + ' not modelled (triangle list, strip and fan are)');
    if (!d.vertex) throw new Error('draw without a vertex pipeline');
    if (!d.state.frag) throw new Error('draw without fragment state');
    if (!d.state.viewport) throw new Error('draw without a viewport');
    const vp = parsePipeline(mem, usc + BigInt(d.vertex & ~0x3f)), fp = parsePipeline(mem, usc + BigInt(d.state.frag.pipeline & ~0x3f)), bind = parseBindings(mem, usc + BigInt((d.state.frag.bindings & ~3) >>> 0));
    const uni = new Uint16Array(512); loadUniforms(mem, vp, uni);
    if (vp.preshader) new SimdGroup({ code: mem.bytes(usc + BigInt(vp.preshader), 0x1000), mem, uniforms: uni, lanesActive: 1 }).run(1e5);   // writes uniforms, once per draw
    const code = program(mem, usc + BigInt(vp.shader)).code, V = d.viewport || d.state.viewport;
    log(`draw: ${d.count} vertices x${d.instances}, vertex shader +0x${vp.shader.toString(16)}, fragment shader +0x${fp.shader.toString(16)}, viewport scale ${V.sx},${V.sy} translate ${V.tx},${V.ty}`);
    // the vertex ids this draw uses: count consecutive ids from start, or (indexed) the index buffer's values + start
    let ids;
    if (d.index !== null) {
      if (!d.indexSize) throw new Error('index size code not modelled');
      const b = mem.bytes(d.index, d.count * d.indexSize); ids = new Array(d.count);
      for (let i = 0; i < d.count; i++) ids[i] = d.indexSize === 1 ? b[i] : d.indexSize === 2 ? b[2 * i] | b[2 * i + 1] << 8 : u32(b, 4 * i);
    } else ids = Array.from({ length: d.count }, (_, i) => d.start + i);
    const RESTART = d.indexSize === 1 ? 0xff : d.indexSize === 2 ? 0xffff : 0xffffffff;
    for (let inst = 0; inst < d.instances; inst++) {
      const uniq = [...new Set(ids.filter(x => !(d.restart && x === RESTART)))], shaded = new Map();
      for (let b = 0; b < uniq.length; b += 32) {
        const n = Math.min(32, uniq.length - b), outs = Array.from({ length: n }, () => []);
        const g = new SimdGroup({ code, mem, uniforms: uni.slice(), lanesActive: n >= 32 ? 0xffffffff : (1 << n) - 1,
          vary: (G, l, I) => { outs[l][I.srcs[1].value] = bitsToF(Number(G.read(l, I.srcs[0], 32))); } });
        for (let l = 0; l < n; l++) { const id = (uniq[b + l] + (d.index !== null ? d.start : 0)) >>> 0; g.regs[l][10] = id & 0xffff; g.regs[l][11] = id >>> 16; g.regs[l][12] = inst & 0xffff; g.regs[l][13] = inst >>> 16; }
        g.run(1e5); stats.vertices += n;
        for (let l = 0; l < n; l++) {
          const o = outs[l], [cx, cy, cz, cw] = [o[0] || 0, o[1] || 0, o[2] || 0, o[3] === undefined ? 1 : o[3]];
          shaded.set(uniq[b + l], cw > 0 ? { x: V.tx + V.sx * cx / cw, y: V.ty + V.sy * cy / cw, z: V.tz + V.sz * cz / cw, w: cw, out: o } : null);
        }
      }
      const tris = [];                                         // primitive assembly (restart splits strips and fans)
      let run = [];
      const flush = () => {
        if (d.prim === 6) for (let i = 0; i + 2 < run.length; i += 3) tris.push([run[i], run[i + 1], run[i + 2]]);
        else if (d.prim === 9) for (let i = 0; i + 2 < run.length; i++) tris.push(i & 1 ? [run[i + 1], run[i], run[i + 2]] : [run[i], run[i + 1], run[i + 2]]);
        else for (let i = 1; i + 1 < run.length; i++) tris.push([run[0], run[i], run[i + 1]]);
        run = [];
      };
      for (const id of ids) { if (d.restart && id === RESTART) flush(); else run.push(id); }
      flush();
      for (const t of tris) {
        const v = t.map(id => shaded.get(id));
        if (v.some(x => !x)) { stats.clipped = (stats.clipped || 0) + 1; continue; }   // w <= 0: clipping not modelled, dropped
        const area = (v[1].x - v[0].x) * (v[2].y - v[0].y) - (v[2].x - v[0].x) * (v[1].y - v[0].y);
        if (area === 0) { stats.culled++; continue; }
        prims.push({ v, frag: fp, bind, fragWord: d.state.frag, state: d.state }); stats.prims++;
      }
    }
    stats.draws++;
  }
  log(`TA job: ${stats.draws} draw(s), ${stats.vertices} vertices shaded, ${stats.prims} triangle(s) to the 3D job (${stats.culled} zero-area dropped)`);
  return { ctx, tvb, usc, prims, stats, vdm: s };
}

module.exports = { runVertexJob, parseVdm, parseBindings };
