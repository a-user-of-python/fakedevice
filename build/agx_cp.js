'use strict';
// GPU command-processor stand-in (r128). The firmware consumes the TA (vertex) and 3D (fragment) commands the AP queued, dispatches them
// internally and then waits for the GPU hardware, which is not modelled. This module watches the 12 pipe channels (4 pipes x {vtx, frag, comp};
// fw global S = *(fw va 0xb2660), pair i at S+16*i: state ptr, ring ptr; state word 0 = rptr, +0x10 = wptr) and, when the firmware's rptr
// advances, builds a job {pipe, kind, cmdVA} and calls opts.runJob(job). runJob is the plug-in point for the pixel work (VDM/PDM front end +
// shader execution, build/agx_raster.js): it may read/write guest memory through job.rd/job.wr (fw virtual addresses, 0xffffffa0_xxxxxxxx shared
// region) and returns true if the job ran. After it returns, complete(job) writes the completion marker. UNVERIFIED: which stamp field the
// firmware polls and which event wakes it (see STAGE5-LOG r127); the defaults below are the values the commands name (stamp object
// at cmd+0, value 0x3d at cmd+0x48), written to stamp +0x30/+0x40, then the firmware is nudged (timer tick if GFX_TIMER, doorbell 0x08/0x09).
// Enable: GFX_CP=1 (or opts.cp). Hook: attachCp(m, hw, {runJob(job){...}, stampOffs:[0x30,0x40], log}).
const FF = (1n << 64n) - 1n;
function attachCp(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const ENV = (typeof process !== 'undefined' && process.env) || {};
  const stampOffs = opts.stampOffs || (ENV.GFX_CP_OFFS ? ENV.GFX_CP_OFFS.split(',').map(Number) : [0x30, 0x40]);
  const stride = BigInt(opts.ringStride || ENV.GFX_CP_STRIDE || 24);
  const gAddr = BigInt(opts.sAddr || '0xffffff80000b2660');
  const names = ['vtx', 'frag', 'comp'];
  const last = new Map(); const jobs = [];
  const pa = va => { let o = null; m.runCoproc(0, c => { const p = BigInt.asUintN(64, BigInt(c.exports.krnl_debug_va2pa(BigInt.asUintN(64, va)))); if (p !== FF) o = p; }); return o; };
  const rd = (va, n = 8) => { const p = pa(va); return p === null ? null : m.readPhys(p, n); };
  const wr = (va, v, n = 8) => { const p = pa(va); if (p === null) return false; m.writePhys(p, BigInt(v), n); return true; };
  function poll() {
    if (!g.running) return;
    const S = rd(gAddr); if (!S) return;
    for (let i = 0; i < 12; i++) {
      const st = rd(S + BigInt(16 * i)), ring = rd(S + BigInt(16 * i + 8)); if (!st || !ring) continue;
      const rptr = Number(rd(st, 4) ?? 0n), wptr = Number(rd(st + 0x10n, 4) ?? 0n);
      const prev = last.has(i) ? last.get(i) : 0; last.set(i, rptr);
      for (let k = prev; k !== rptr && k < prev + 8; k = (k + 1) & 0xff) {          // entries the firmware consumed since the last poll
        const e = ring + BigInt(k) * stride, lo = rd(e + 4n, 4), hi = rd(e + 8n, 4);
        if (lo === null || hi === null) continue;
        jobs.push({ pipe: i / 3 | 0, kind: names[i % 3], index: k, entryVA: e, cmdVA: (hi << 32n) | lo, rd, wr, wptr });
      }
    }
    while (jobs.length) { const j = jobs.shift(); let ran = false; try { ran = opts.runJob ? opts.runJob(j) : false; } catch (err) { log('cp: runJob: ' + err.message); }
      complete(j, ran); }
  }
  function complete(j, ran) {
    const stamp = rd(j.cmdVA); const val = rd(j.cmdVA + 0x48n, 4);
    log('cp: job pipe ' + j.pipe + ' ' + j.kind + ' cmd 0x' + j.cmdVA.toString(16) + ' stamp 0x' + (stamp || 0n).toString(16) + ' value 0x' + (val || 0n).toString(16) + ' ran ' + ran);
    if (stamp) for (const o of stampOffs) wr(stamp + BigInt(o), val || 0n, 8);
    j.completed = true; cp.completed++;
    g.kick = true; g.hw && g.hw.refresh && g.hw.refresh();
  }
  const cp = { poll, jobs, completed: 0, rd, wr, pa };
  const run0 = m.run.bind(m);
  m.run = max => { const st = run0(max); poll(); return st; };
  return cp;
}
module.exports = { attachCp };
