// gpu_jobshaders.cjs <prefix.k> vertexCmd fragCmd: from a gpu_jobsnap.cjs snapshot, print the frame's VDM draws and PPP state and
// disassemble every shader the frame names (vertex, fragment, background, end-of-tile, preshaders), with pipeline words.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1'; process.env.GFX_DRAW = '1';
const S = require('../build/snap.cjs'), fs = require('fs'), { disasm } = require('../build/agx_isa.js');
const { parseVdm } = require('../build/agx_ta.js'), { parsePipeline, parseTexture } = require('../build/agx_job.js');
const [base, vcmd, fcmd] = process.argv.slice(2);
const m = S.machine(() => {}); m.restore(S.load(base + '.snap').snap);
const D = m.dev.gfxCpu.draw; D.fwPa(0n);
const J = a => { if (!a) return null; const [c, r] = a.split('/'); return r ? { cmd: BigInt(c), rec: BigInt(r) } : BigInt(c); };   // cmd or cmd/record as gpu_jobsnap saves
const mems = D.debugMem(J(vcmd), J(fcmd));
const { mem, ta, rec3d, usc } = mems;
const hex = v => '0x' + v.toString(16);
const pipe = (name, off) => { try { const p = parsePipeline(mem, usc + BigInt(off & ~0x3f)); console.log(`\n== ${name} pipeline +${hex(off)}: words ${p.words.map(hex).join(' ')}`);
  for (const [k, o] of [['shader', p.shader], ['preshader', p.preshader]]) if (o !== null) { console.log(`-- ${k} +${hex(o)}`); console.log(disasm(mem.bytes(usc + BigInt(o), 0x800), 0, 0x800).split('\n').slice(0, Number(process.env.LINES || 80)).join('\n')); }
  for (const t of p.textures) for (let k = 0; k < t.count; k++) { const d = mem.bytes(t.addr + BigInt(24 * k), 24); console.log(`texture ${t.start + k} @${hex(t.addr + BigInt(24 * k))}: ${Buffer.from(d).toString('hex')}`); }
  for (const t of p.samplers) for (let k = 0; k < t.count; k++) { const d = mem.bytes(t.addr + BigInt(8 * k), 8); console.log(`sampler ${t.start + k}: ${Buffer.from(d).toString('hex')}`); }
  for (const u of p.uniforms) console.log(`uniforms ${u.start}..${u.start + u.size - 1} @${hex(u.addr)}: ${Buffer.from(mem.bytes(u.addr, u.size * 2)).toString('hex')}`);
  return p; } catch (e) { console.log(`== ${name} +${hex(off)}: ${e.message}`); } };
if (ta) { const s = parseVdm(mem, mems.vdm); console.log('VDM', hex(mems.vdm), s.words, 'words; vertex pipeline', hex(s.vertex || 0));
  for (const p of s.ppp) console.log('PPP', hex(p.addr), 'size', p.size, 'header', hex(p.header), Buffer.from(mem.bytes(p.addr, p.size * 4)).toString('hex'));
  s.draws.forEach((d, i) => { console.log(`draw ${i}: prim ${d.prim} count ${d.count} inst ${d.instances} start ${d.start} index ${d.index === null ? '-' : hex(d.index)} size ${d.indexSize} vertex ${hex(d.vertex)} frag ${d.state.frag ? hex(d.state.frag.pipeline) : '-'} viewport ${JSON.stringify(d.state.viewport)}`);
    if (d.index !== null) console.log('  indices', Array.from(mem.bytes(d.index, Math.min(d.count, 32) * d.indexSize)).join(','));
    pipe(`draw ${i} vertex`, d.vertex); if (d.state.frag) pipe(`draw ${i} fragment`, d.state.frag.pipeline); });
}
if (rec3d) { const u = (o) => rec3d[o] | rec3d[o + 1] << 8 | rec3d[o + 2] << 16 | rec3d[o + 3] << 24;
  console.log('\n3D record words:', Array.from({ length: 0x100 }, (_, i) => (u(4 * i) >>> 0).toString(16)).join(' '));
  pipe('background', u(0x88)); pipe('end-of-tile', u(0x3c4)); pipe('load', u(0x640)); }
