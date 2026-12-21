// gpu_jobsnap.cjs <snap> <out-prefix> [maxIc] [n]: restore <snap> (env as the boot that made it), run with GPU drawing on, and the first
// <n> (default 2) times the firmware takes a GPU command off a ring, save <out-prefix>.<k>.snap just before the emulated GPU runs it,
// plus <out-prefix>.<k>.json = { kind: 'vertex'|'frag', cmd }. Replay offline with tools/gpu_jobreplay.cjs (seconds, no boot).
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1'; process.env.GFX_DRAW = '1';
const S = require('../build/snap.cjs'), fs = require('fs');
const [file, prefix, maxIc, nmax] = [process.argv[2], process.argv[3], Number(process.argv[4] || 1e11), Number(process.argv[5] || 2)];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); const s0 = S.load(file); m.restore(s0.snap); u = s0.uart || '';
const D = m.dev.gfxCpu.draw; let k = 0;
for (const kind of ['vertex', 'draw']) { const f = D[kind]; D[kind] = cmd => { if (k < nmax) { S.save(m, `${prefix}.${k}.snap`, u); fs.writeFileSync(`${prefix}.${k}.json`, JSON.stringify({ kind, cmd: '0x' + cmd.toString(16), ic: m.icount })); console.log('saved', k, kind, '0x' + cmd.toString(16), m.icount); k++; } return f(cmd); }; }
while (k < nmax && m.icount < maxIc && (m.status === 'ready' || m.status === 'wfi')) m.run(Number(process.env.SLICE || 6e6));
for (const l of D.history.slice(-10)) console.log(l.slice(0, 400));
