'use strict';
// Pixel-side job executor (r129). make(m, opts) returns a runJob(job) for build/agx_cp.js (GFX_JOB=1 wires it in coproc.js).
// job.rd/wr take fw VAs (0xffffffa0_xxxxxxxx). GPU user VAs (0x15_xxxxxxxx) are walked through the UAT tables here:
// TTBAT at PA 0x913000000 (qword per context, ttbr|1); 3 levels of 16 KB tables, L0 bits 36-46, L1 25-35, L2 14-24, PTE addr bits 14-49 (verified r129 on the gputest snapshot: ttbr 0x868760000 maps 0x1500298000 -> PA 0x87ba50000).
// UNVERIFIED (inferred from one job): render target GPU VA = job+0x38, 64x64 at job+0xb0, clear = job+0x80 low dword 0xffff8002 read as bytes (R,G,B,A)=(02?,80,ff,ff) vs expected (0,0x80,0xff,0xff).
const TTBAT = 0x913000000n, M14 = 0x3fffn;
function make(m, opts = {}) {
  const log = (typeof process !== 'undefined' && process.env && process.env.GFX_JOBLOG) ? (s => console.log(s)) : (opts.log || (() => {}));
  const rdp = (p, n = 8) => BigInt(m.readPhys(p, n) || 0);
  const walk = (ttbr, va) => { let t = ttbr; for (const sh of [36n, 25n, 14n]) { const e = rdp(t + ((va >> sh) & 0x7ffn) * 8n); if (!(e & 1n)) return null; t = e & 0xfffffffffc000n; } return t | (va & M14); };
  const ctxs = () => { const o = []; for (let i = 0; i < 64; i++) { const e = rdp(TTBAT + BigInt(i * 8)); if (e & 1n) o.push(e & 0xfffffffffc000n); } return o; };
  const gpuPa = va => { for (const t of ctxs()) { const p = walk(t, BigInt(va)); if (p !== null) return p; } return null; };
  const gpuRd = (va, n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) { const p = gpuPa(BigInt(va) + BigInt(i)); b[i] = p === null ? 0 : Number(rdp(p, 1)); } return b; };
  const gpuWr1 = (va, v) => { const p = gpuPa(va); if (p === null) return false; m.writePhys(p, BigInt(v), 1); return true; };
  function runJob(job) {
    const q = (o, n = 8) => job.rd(job.cmdVA + BigInt(o), n);
    const dump = []; for (let o = 0; o < 0x60; o += 8) dump.push(o.toString(16) + ':' + (q(o) ?? 0n).toString(16));
    log('job: ' + job.kind + ' cmd ' + job.cmdVA.toString(16) + ' ' + dump.join(' '));
    const inner = q(0x18);
    if (inner) { const d2 = []; for (let o = 0; o < 0x100; o += 8) { const v = job.rd(inner + BigInt(o)); if (v) d2.push(o.toString(16) + ':' + v.toString(16)); } log('  inner ' + inner.toString(16) + ' ' + d2.join(' ')); }
    return false;   // decode not wired yet
  }
  runJob.gpuPa = gpuPa; runJob.gpuRd = gpuRd; runJob.gpuWr1 = gpuWr1; runJob.ctxs = ctxs;
  return runJob;
}
module.exports = { make };
