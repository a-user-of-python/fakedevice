'use strict';
// AGX G12 compute jobs (r157): the firmware's compute record -> its control stream -> kernels run on the emulated shader core (build/agx_usc.js).
//   record +0x00 u32 3 (job type), +0x08 u32 GPU context, +0x70 u64 control stream, +0x80 u64 USC base (shader heap), +0x220 u64 end of the stream
// The stream is a list of CDM words as in Mesa's build/agx/cmdbuf.xml; the G12 job read here (VideoToolbox's YCbCr to BGRA kernel, which SpringBoard's
// wallpaper goes through) fits it without a change: launch = {word 0, pipeline, global size x y z in threads, threadgroup size x y z}, then a barrier and the end.
// Kernels run group by group, 32 threads at a time, and launches one after another, so barriers in the stream have nothing to wait for. Inside a threadgroup
// (r165) every SIMD group runs up to the next `barrier` instruction before any goes on, and all of them share its 64 KB of threadgroup memory. Indirect launches are not modelled: they throw, and the job is then reported as failed and never as done.
const { SimdGroup } = require('./agx_usc.js');
const { parsePipeline, loadUniforms, samplerFor, tileAccess, storeTexel, program } = require('./agx_job.js');
const { G12Surface } = require('./agx_tex.js');

const word = (mem, va) => { const b = mem.bytes(va, 4); return (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0; };
function parseCdm(mem, va, maxWords = 65536) {
  const out = { launches: [], barriers: 0 }, back = []; let p = va;
  for (let n = 0; n < maxWords; n++) {
    const h = word(mem, p), type = h >>> 29;
    if (type === 0) {
      const mode = (h >>> 27) & 3; if (mode) throw new Error('indirect compute launch (mode ' + mode + ') not modelled');
      const w = []; for (let i = 0; i < 7; i++) w.push(word(mem, p + BigInt(4 * (i + 1))));
      out.launches.push({ pipeline: w[0] & ~0x3f, global: w.slice(1, 4), local: w.slice(4, 7) }); p += 32n;
    } else if (type === 1) {
      if ((h >>> 28) & 1) back.push(p + 8n);
      p = (BigInt(h & 0xff) << 32n) | BigInt(word(mem, p + 4n));
    } else if (type === 2) return out;
    else if (type === 3) { out.barriers++; p = (h >>> 27) & 1 && back.length ? back.pop() : p + 4n; }
    else if (type === 4 && back.length) p = back.pop();
    else throw new Error('CDM word 0x' + h.toString(16) + ' at 0x' + p.toString(16) + ' not understood');
  }
  throw new Error('CDM stream at 0x' + va.toString(16) + ' did not end');
}

function runComputeJob({ mem, record, log = () => {} }) {
  const u64 = o => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(record[o + i]); return v; };
  const usc = u64(0x80), cdm = parseCdm(mem, u64(0x70)), stats = { launches: 0, threads: 0, groups: 0, imageWrites: 0 };
  for (const L of cdm.launches) {
    const pl = parsePipeline(mem, usc + BigInt(L.pipeline >>> 0)), uni = new Uint16Array(512); loadUniforms(mem, pl, uni);
    const [gx, gy, gz] = L.global, [lx, ly, lz] = L.local; if (!lx || !ly || !lz) throw new Error('threadgroup size ' + L.local.join('x'));
    log(`compute: ${gx}x${gy}x${gz} threads in ${lx}x${ly}x${lz} groups, shader +0x${pl.shader.toString(16)}` + (pl.preshader ? ` preshader +0x${pl.preshader.toString(16)}` : ''));
    if (pl.preshader) { const g = new SimdGroup({ code: mem.bytes(usc + BigInt(pl.preshader), 0x1000), mem, uniforms: uni, lanesActive: 1 }); g.run(1e5); g.release(); }
    const code = program(mem, usc + BigInt(pl.shader)).code, sampler = samplerFor(mem, pl), images = new Map();
    const image = i => {
      let S = images.get(i); if (S) return S;
      for (const t of pl.textures) if (i >= t.start && i < t.start + t.count) S = new G12Surface(mem, t.addr + BigInt(24 * (i - t.start)), 'pbe');
      if (!S) throw new Error('image ' + i + ' not bound'); images.set(i, S); return S;
    };
    const imageWrite = (G, l, I) => {                          // imgw: srcs = colour (4 registers), heap, image, coordinates, level
      const [data, , ts, coord, lod] = I.srcs;
      if (I.mods.dim !== '2d' || ts.kind !== 'ts' || (lod.kind === 'imm' && lod.value) || coord.lu) throw new Error('image write form not modelled');
      const S = image(ts.value), F = G.regs[l], at = (r, k) => r.size32 ? (F[r.value + 2 * k] | F[r.value + 2 * k + 1] << 16) >>> 0 : F[r.value + k];
      const x = at(coord, 0), y = at(coord, 1); if (x >= S.w || y >= S.h) return;                       // writes outside the image are dropped
      if (S.fmt.uint) S.writeUint(x, y, [0, 1, 2, 3].map(k => at(data, k)));
      else S.write(x, y, [0, 1, 2, 3].map(k => G.readF(l, { kind: 'reg', value: data.value + k * (data.size32 ? 2 : 1), size32: data.size32 })));
      stats.imageWrites++;
    };
    // Tile memory in a kernel (r163): every thread leaves its texel there with st_tile at a position of its own, then one thread copies the block into an image. The block store's source is the offset in
    // tile memory (16 bits) followed by the block's size: width in bits 12..17 and height in bits 22..27 of the next two registers; the position is two 32-bit coordinates.
    // The store's offset field says 64 where the block store reads at 0: taken as a mark of a kernel's tile memory, because a pixel has no more than 64 bytes there and the copy would otherwise copy nothing.
    const T = 32, TB = 128; let tb = null, tile = null;
    const tileMem = (G, l, I) => { if (!tb) { tb = new Uint8Array(T * T * TB); tile = tileAccess(tb, T, TB)(0); } if (!I.mods.explicit_coords) throw new Error(I.name + ' without a position in a kernel'); tile(G, l, I.imms.offset & 64 ? Object.assign({}, I, { imms: { offset: I.imms.offset & 63 } }) : I); };
    const blockStore = (G, l, I) => {
      const [data, , ts, coord] = I.srcs, F = G.regs[l]; if (!tb || !I.mods.explicit_coords || !I.mods.sized || !coord.size32 || ts.kind !== 'ts' || I.mods.dim !== '2d') throw new Error('block store form not modelled in a kernel');
      const off = F[data.value], size = (F[data.value + 1] | F[data.value + 2] << 16) >>> 0, w = size >>> 12 & 63, h = size >>> 22 & 63, at = k => (F[coord.value + 2 * k] | F[coord.value + 2 * k + 1] << 16) >>> 0;
      if (w > T || h > T) throw new Error('block store of ' + w + 'x' + h); const S = image(ts.value), x0 = at(0), y0 = at(1);
      for (let y = 0; y < h && y0 + y < S.h; y++) for (let x = 0; x < w && x0 + x < S.w; x++) { storeTexel(S, I.mods.format, tb, (y * T + x) * TB + off, x0 + x, y0 + y); stats.imageWrites++; }
    };
    for (let z0 = 0; z0 < gz; z0 += lz) for (let y0 = 0; y0 < gy; y0 += ly) for (let x0 = 0; x0 < gx; x0 += lx) {
      const nx = Math.min(lx, gx - x0), ny = Math.min(ly, gy - y0), nz = Math.min(lz, gz - z0), total = nx * ny * nz, local = new Uint8Array(65536); let waiting = []; if (tb) tb.fill(0);   // the last groups of a grid can be smaller
      for (let s = 0; s < total; s += 32) {
        const n = Math.min(32, total - s), px = l => (s + l) % nx, py = l => Math.floor((s + l) / nx) % ny, pz = l => Math.floor((s + l) / (nx * ny));
        const sr = (name, l) => {
          switch (name) {
            case 'thread_in_grid_x': return x0 + px(l); case 'thread_in_grid_y': return y0 + py(l); case 'thread_in_grid_z': return z0 + pz(l);
            case 'thread_in_threadgroup_x': return px(l); case 'thread_in_threadgroup_y': return py(l); case 'thread_in_threadgroup_z': return pz(l);
            case 'threadgroup_in_grid_x': return x0 / lx; case 'threadgroup_in_grid_y': return y0 / ly; case 'threadgroup_in_grid_z': return z0 / lz;
            case 'threads_per_threadgroup_x': return nx; case 'threads_per_threadgroup_y': return ny; case 'threads_per_threadgroup_z': return nz;
            case 'dispatch_threads_per_threadgroup_x': return lx; case 'dispatch_threads_per_threadgroup_y': return ly; case 'dispatch_threads_per_threadgroup_z': return lz;
            case 'thread_index_in_threadgroup': return s + l; case 'thread_index_in_simdgroup': return l; case 'simdgroup_index_in_threadgroup': return s / 32;
          }
          throw new Error('system register ' + name + ' not modelled for compute');
        };
        const g = new SimdGroup({ code, mem, uniforms: uni.slice(), lanesActive: n >= 32 ? 0xffffffff : (1 << n) - 1, sr, sample: sampler.lane, groupHooks: { sample: sampler.group }, imageWrite, tile: tileMem, block: blockStore, local });
        waiting.push(g); stats.groups++; stats.threads += n;
      }
      while (waiting.length) waiting = waiting.filter(g => { const r = g.run(1e6); if (r === 'steps') throw new Error('kernel did not end'); if (r === 'stop') g.release(); return r === 'barrier'; });
    }
    stats.launches++;
  }
  log(`compute: ran ${stats.launches} launch(es), ${stats.threads} threads, ${stats.imageWrites} image writes`);
  return stats;
}
module.exports = { runComputeJob, parseCdm };
