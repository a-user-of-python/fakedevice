// gfx_injsub.cjs <snap> <atIc|+delta> [bits] [masks]  (r129 probe; atIc may be '+N', N instructions past the snapshot; needs a boot snapshot, e.g. runs/pre_commit.snap from tools/gfx_precommit.cjs)
// Restore, run the AP to atIc with GFX_IRQ=1 so the firmware has consumed the job and idles, save a temp snapshot, then for each
// GPU status bit (default 2,10,11,17,3,4,5) and sub-status mask (default 1,2,4,8) post the event through build/agx_hw.js
// hw.postStatus(bit, mask) (status +0x10a08 bit + sub-status register, write-1-to-clear acks, firmware irq 0x10000) and run the AP for
// APRUN instructions (default 2e8). Reports per case: the firmware's stamp-retire counter (fw va 0xb3390, incremented by the retire
// function fw 0x1b008), the TA/3D stamp objects (+0x30/+0x40, r126 VAs), firmware MMIO writes, firmware->AP mailbox sends and new UART text.
// r126's tools/gfx_injbits.cjs posted the main bit only (sub-status 0), so the scheduler saw no finished slot; this probe adds the mask.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = '1'; process.env.GFX_IRQ = '1'; process.env.GFX_TIMER = process.env.GFX_TIMER ?? '1'; process.env.GFX_IRQ_MAX = '1';
const S = require('../build/snap.cjs');
const [snapPath, atIcS, bitsS, masksS] = process.argv.slice(2);
if (!snapPath || !atIcS) { console.log('usage: node tools/gfx_injsub.cjs <snap> <atIc> [bits] [masks]'); process.exit(2); }
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); m.restore(S.load(snapPath).snap);
const atIc = atIcS.startsWith('+') ? m.icount + Number(atIcS.slice(1)) : Number(atIcS);
console.log('snapshot ic', m.icount, '-> run to', atIc);
while (m.icount < atIc && (m.status === 'ready' || m.status === 'wfi')) m.run(1e6);
console.log('at ic', m.icount, 'status', m.status, '| uart tail', JSON.stringify(u.slice(-300)));
const tmp = '/tmp/injsub.snap'; S.save(m, tmp, u);
const hx = v => v === null || v === undefined ? '-' : '0x' + BigInt(v).toString(16);
const bits = (bitsS || '2,10,11,17,3,4,5').split(',').map(Number);
const masks = (masksS || '1,2,4,8').split(',').map(x => BigInt(x));
const APRUN = Number(process.env.APRUN || 2e8);
// A baseline case (no event posted) runs first, so each row can be compared with what happens anyway.
const cases = [[null, 0n]]; for (const bit of bits) for (const mask of masks) cases.push([bit, mask]);
for (const [bit, mask] of cases) {
  const st = S.load(tmp); m.restore(st.snap); const u0 = u = st.uart || '';
  const g = m.dev.gfxCpu, hw = g.hw;
  const fwrd = (va, n = 8) => m.readPhys(g.fw.base + (BigInt(va) - g.fw.vbase), n);
  let vrd = () => null; m.runCoproc(0, c => { vrd = (va, n = 8) => { const p = BigInt.asUintN(64, BigInt(c.exports.krnl_debug_va2pa(BigInt.asUintN(64, BigInt(va))))); return p === (1n << 64n) - 1n ? null : m.readPhys(p, n); }; });
  const stamps = () => [0xffffffa000008000n, 0xffffffa00000a860n].map(o => hx(vrd(o + 0x30n)) + '/' + hx(vrd(o + 0x40n))).join(' ');
  const r0 = fwrd(0xffffff80000b3390n, 4), s0 = stamps();
  const mb = hw.blocks.find(b => b.sent), sent0 = mb ? mb.sent.length : 0;
  const w = []; const old = m.coproc.onMmio; m.coproc.onMmio = (rw, a, sz, v, d) => { if (rw === 'w' || rw === 1) w.push(hx(a) + '=' + hx(v)); if (old) old(rw, a, sz, v, d); };
  if (bit !== null) hw.postStatus(bit, mask);
  const T = m.icount + APRUN; while (m.icount < T && (m.status === 'ready' || m.status === 'wfi')) m.run(1e6);
  m.coproc.onMmio = old;
  console.log(bit === null ? 'baseline (nothing posted)' : 'bit ' + bit, 'mask', hx(mask), '| retire count', hx(r0), '->', hx(fwrd(0xffffff80000b3390n, 4)), '| stamps', s0, '->', stamps(),
    '| status left', hx(hw.irqStatus), '| fw mmio writes', w.length, w.slice(0, 6).join(' '), '| fw->AP msgs', mb ? mb.sent.length - sent0 : '-',
    '| new uart', JSON.stringify(u.slice(u0.length).slice(-200)));
}
