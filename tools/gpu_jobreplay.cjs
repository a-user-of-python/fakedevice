// gpu_jobreplay.cjs <prefix.k> [kind:cmd ...]: restore a snapshot saved by gpu_jobsnap.cjs and run GPU commands on the emulated GPU
// (build/agx_draw.js) without running the CPU: the saved one, or the listed ones in order (kind vertex|draw, cmd = firmware VA, or cmdVA/recordVA as gpu_jobsnap saves it;
// a listed draw runs even without its TA job). RAW=<file> writes the last render target's bytes (width x height x 4, as in memory).
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1'; process.env.GFX_DRAW = '1';
const S = require('../build/snap.cjs'), fs = require('fs');
const base = process.argv[2], J = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
const m = S.machine(() => {}); m.restore(S.load(base + '.snap').snap);
const D = m.dev.gfxCpu.draw; D.fwPa(0n);
const list = process.argv.length > 3 ? process.argv.slice(3).map(a => a.split(':')) : [[J.kind, J.cmd]];
for (const [kind, cmd] of list) { const t0 = Date.now(); const [c, r] = cmd.split('/'); D[kind](r ? { cmd: BigInt(c), rec: BigInt(r) } : BigInt(c), true); console.log('ran', kind, cmd, 'in', Date.now() - t0, 'ms'); }
for (const l of D.history.slice(1)) console.log(l.slice(0, 3000));
if (process.env.RAW && D.last) { fs.writeFileSync(process.env.RAW, D.lastBytes()); console.log('wrote', process.env.RAW, D.last.width, 'x', D.last.height, 'rt 0x' + D.last.rt.toString(16)); }
