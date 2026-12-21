// gfx_injsub.cjs <snap> [+delta] [bits] [masks]: the r129 GPU-completion probe (build/gpu_probe.js, shared with the web page's
// backdoor command `gpuprobe`) on a boot snapshot, e.g. runs/pre_commit.snap from tools/gfx_precommit.cjs (its UART already shows
// "gt: commit"), or a krnl11# shell snapshot (the probe then types `gputest clear` itself). Runs +delta (default 3e8) past the
// snapshot, then a baseline, the default cases of build/gpu_probe.js (or each given status bit x sub-status mask, default masks 1,2,4,8), APRUN (default
// 2e8) instructions each. The irq model and ASC timer are switched on for the probe only.
// r129 fix: GPU-side VA reads now run inside runCoproc; reading them from the AP context disturbed the AP (it trapped at 0 after
// the first case), so rows from the earlier version of this tool are not evidence.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX ?? '1';
const S = require('../build/snap.cjs'), { gpuProbe } = require('../build/gpu_probe.js');
const [snapPath, deltaS, bitsS, masksS] = process.argv.slice(2);
if (!snapPath) { console.log('usage: node tools/gfx_injsub.cjs <snap> [+delta] [bits] [masks]'); process.exit(2); }
const st = S.load(snapPath); let u = st.uart || ''; const m = S.machine(c => u += String.fromCharCode(c)); m.restore(st.snap);
gpuProbe(m, { uart: () => u, log: l => console.log(l), pause: () => new Promise(r => setImmediate(r)),
  atDelta: Number(String(deltaS || '+3e8').replace(/^\+/, '')), apRun: Number(process.env.APRUN || 2e8),
  bits: bitsS ? bitsS.split(',').map(Number) : undefined, masks: masksS ? masksS.split(',').map(Number) : undefined,
  header: ['gfx_injsub: ' + snapPath.split('/').pop() + ', Wasm core, GFX_MBOX=' + process.env.GFX_MBOX + ', OVERLAY=' + (process.env.OVERLAY ? process.env.OVERLAY.split('/').pop() : 'default')] })
  .catch(e => { console.log('ERROR', e.stack); process.exit(1); });
