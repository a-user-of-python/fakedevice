// gfx_run.cjs: boot with the GPU coprocessor (build/coproc.js) attached and report how far Apple's GFX firmware gets.
//   CORE=wasm node tools/gfx_run.cjs [AP instruction cap, default 2e9]
// Env: GFX_START=1 starts the GPU core right after boot setup instead of waiting for the AP's RUN write to
// gfx-asc CPU_CONTROL; GFX_RATIO = GPU instructions per AP instruction; GFX_ONLY=n runs only the GPU core for
// n instructions (the AP is not run at all; needs GFX_START=1).
// Reports: coprocessor status/pc/EL/MMU, the first distinct dispatch PCs (as firmware VAs too), exceptions with
// ESR/ELR/FAR, and its MMIO accesses (all of which go to its own, unmodelled address space).
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs');
const cap = Number(process.argv[2] || 2e9);
let uart = '';
const logs = [];
const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const g = m.dev && m.dev.gfxCpu;
if (!g) { console.log('no GPU coprocessor (firmware absent or emu.js core)'); process.exit(0); }
const hex = v => v === undefined || v === null ? '-' : '0x' + BigInt(v).toString(16);
const va = pa => { const s = g.fw.segs.find(s => pa >= s.pa && pa < s.pa + s.size); return s ? hex(s.va + (pa - s.pa)) : '?'; };
// GFX_BP=<va or pa>: stop the GPU core before it executes that PC (then the dump below shows its state).
if (process.env.GFX_BP) { if (!g.running) g.start(); m.runCoproc(0, c => c.exports.krnl_set_bp(BigInt(process.env.GFX_BP))); }
const t0 = Date.now();
if (process.env.GFX_ONLY) {
  if (!g.running) g.start();
  let left = Number(process.env.GFX_ONLY);
  while (left > 0 && g.running) { const before = g.icount || 0; g.step(Math.min(left, 1e6)); left -= Math.max(1, (g.icount || 0) - before); }
} else {
  let next = 0;
  while (m.icount < cap && (m.status === 'ready' || m.status === 'wfi')) {
    m.run(2e6);
    if (m.icount >= next) { next = m.icount + 2e8; console.log('ap ic', m.icount, 'gpu', g.status, 'ic', g.icount, 'pc', hex(g.pc), 'uart', uart.length); }
  }
}
const tr = g.trace;
console.log('---- GPU coprocessor after', ((Date.now() - t0) / 1000).toFixed(1), 's ----');
console.log('status', g.status, 'running', g.running, 'started at AP ic', g.started, 'gpu icount', g.icount, 'pc', hex(g.pc), '(va', va(g.pc || 0n) + ')', 'EL', g.el, 'mmu', g.mmuOn, 'wfi wakeups', tr.wfis);
console.log('AP: ic', m.icount, 'status', m.status, 'krnl11#', uart.includes('krnl11#'));
console.log('first distinct dispatch PCs (' + tr.firstPcs.length + '):');
console.log(tr.firstPcs.slice(0, 200).map(p => hex(p) + '/' + va(p)).join(' '));
console.log('exceptions (' + tr.exc.length + '):');
for (const e of tr.exc) console.log('  #' + e.n, 'gpu ic', e.icount, 'pc', hex(e.pc), 'EL', e.el, 'ESR', hex(e.esr), 'ELR', hex(e.elr), '(va', va(e.elr || 0n) + ')', 'FAR', hex(e.far), 'VBAR', hex(e.vbar));
console.log('MMIO accesses (' + tr.mmio.length + ' logged):');
for (const a of tr.mmio.slice(0, 80)) console.log(' ', a[0], hex(a[1]), 'sz', a[2], 'val', hex(a[3]), 'gpu ic', a[4]);
const uniq = new Map(); for (const a of tr.mmio) uniq.set(a[0] + hex(a[1]), (uniq.get(a[0] + hex(a[1])) || 0) + 1);
console.log('distinct MMIO:', [...uniq].map(e => e.join('x')).join(' '));
if (g.hw) { console.log('---- AGX hw census (build/agx_hw.js) ----\n' + g.hw.census()); const mb = g.hw.blocks.find(b => b.sent); if (mb) console.log('firmware->AP messages (stand-in mailbox):', mb.sent.map(([d, e]) => 'ep ' + hex(e) + ' ' + hex(d)).join(', '));
  console.log('unclaimed MMIO:', [...m.coproc.mmioLog].map(e => e.join('x')).join(' ')); }
m.runCoproc(0, c => {
  console.log('GPU last dispatch PCs: ' + c.lastPcs(64).map(p => hex(p)).join(' '));
  console.log('GPU regs: ' + Array.from({ length: 31 }, (_, i) => 'x' + i + '=' + hex(c.regs[i])).join(' '));
  console.log('GPU d0..d17 (startup keeps its state in FP regs): ' + Array.from({ length: 18 }, (_, i) => 'd' + i + '=' + hex(c.getV(i) & ((1n << 64n) - 1n))).join(' '));
  console.log('GPU sysregs: ' + [...c.sysregs].map(([k, v]) => k + '=' + hex(v)).join(' '));
});
// GFX_DUMP=<image va>,<len>: hex dump of firmware memory (image VAs map linearly onto the carveout).
if (process.env.GFX_DUMP) {
  const [a, n] = process.env.GFX_DUMP.split(',').map(x => BigInt(x));
  const pa = g.fw.base + (a - g.fw.vbase);
  for (let o = 0n; o < n; o += 32n) console.log(hex(a + o) + ': ' + Array.from({ length: 4 }, (_, i) => m.readPhys(pa + o + BigInt(8 * i), 8).toString(16).padStart(16, '0')).join(' '));
}
