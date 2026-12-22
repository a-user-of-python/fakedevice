"use strict";
// AGX (G12P, A13 / t8030) GPU hardware model, as seen from the GFX ASC firmware running on the emulated
// coprocessor (build/coproc.js). The firmware's MMIO goes to m.coproc.devices (its own address space); this module
// registers devices there for the blocks the firmware touches and keeps a per-block access census.
//
// Address map (physical, firmware's view = SoC physical; from the N104 ADT, arm-io ranges child 0 -> 0x200000000):
//   0x204000000 +0x100000  sgx reg[0]   GPU core control (asahi regs.rs: FAULT_INFO @ +0x17030)
//   0x204d00000 +0x20000   sgx reg[1]   GPU ID block (asahi: ID_VERSION @ sgx+0xd04000, CORE_MASK @ sgx+0xd01500)
//   0x206000000 +0x400000  gfx-local    NOT in the ADT; the firmware touches +0x51838, +0x120008/10, +0x150000.
//                                       On M1 this range is the start of 'sgx' (0x206000000); on A13 sgx moved to
//                                       0x204000000, so this is the GPU subsystem's coprocessor-side control block.
//   0x206400000 +0x4000    gfx-asc reg[0] ASC control, coprocessor side: CPU control/status, a mini interrupt
//                                       controller (AIC-style MASK_SET +0xa00.. / MASK_CLR +0xa80..), timer regs +0xc00..
//   0x206404000 +0x4000    ASC mailbox, coprocessor side (A2I ctrl +0x108, A2I msg +0x810/+0x818; bits as m1n1
//                                       asc.py R_MBOX_CTRL: EMPTY 17, FULL 16). Owned by the coproc mailbox code; this
//                                       module only supplies an EMPTY-FIFO stand-in if nothing else claims the page.
// Semantics are hardware behaviour (reset values, set/clear registers, status that follows control), never firmware
// patches. Unknown registers are plain read/write storage with reset value 0 and are counted in the census.
// Hypotheses and A13-vs-M1 differences: build/AGX-HW.md, build/STAGE5-LOG.md (r88).

const hex = v => '0x' + BigInt(v).toString(16);

class Block {
  constructor(name, base, size) {
    this.name = name; this.base = BigInt(base); this.size = BigInt(size);
    this.regs = new Map(); this.census = new Map();   // off -> {r, w, last}
  }
  note(rw, off, val) {
    let c = this.census.get(off); if (!c) this.census.set(off, c = { r: 0, w: 0, last: 0n });
    c[rw]++; c.last = val;
  }
  snapshot() { return { regs: [...this.regs], mask: this.mask ? this.mask.slice() : null, sent: this.sent ? this.sent.slice() : null }; }
  restore(s) { this.regs = new Map(s.regs); if (s.mask && this.mask) this.mask = s.mask.slice(); if (s.sent && this.sent) this.sent = s.sent.slice(); }
  get(off) { return this.regs.get(off) || 0n; }
  set(off, v) { this.regs.set(off, BigInt.asUintN(64, BigInt(v))); }
  rd(off) { return this.get(off); }                 // overridden per block
  wr(off, v) { this.set(off, v); }
  read(off, size) { const v = this.rd(Number(off), size); this.note('r', Number(off), v); return v; }
  write(off, val, size) { this.note('w', Number(off), val); this.wr(Number(off), BigInt(val), size); }
}

// ASC control, coprocessor side. +0x40/+0x400/+0x80c: configuration written once at startup (plain storage).
// +0xa00..+0xa0c MASK_SET[4], +0xa80..+0xa8c MASK_CLR[4]: like the AP's AIC (MASK_SET 0x4100 / MASK_CLR 0x4180, 0x80
// apart); the firmware masks all 128 sources then unmasks bits 5..8 of word 3. Reads of either return the mask.
// Reset: all sources masked (the firmware writes the set side first, so the reset value is not observable yet).
// +0xc00/+0xc04/+0xc18: timer/IRQ-routing config; plain storage.
class AscLocal extends Block {
  constructor(base) { super('gfx-asc', base, 0x4000); this.mask = [0xffffffffn, 0xffffffffn, 0xffffffffn, 0xffffffffn]; this.hwSrc = []; this.onChange = () => {}; }
  // Hardware interrupt sources (r123): hwSrc[n]() is the level of source n. The event register (+0x81c) reports an unmasked
  // pending source as type 1, number n, and masks it as the AP's AIC does; the firmware unmasks it when its handler is done.
  hwEvent() { for (let n = 0; n < this.hwSrc.length; n++) if (this.hwSrc[n] && this.unmasked(n) && this.hwSrc[n]()) return n; return -1; }
  rd(off) {
    if (off === 0x81c && this.timerEvent && this.timerEvent()) return 7n << 16n;   // physical-timer expiry (r126, coproc.js g.timer)
    if (off === 0x81c) { const n = this.hwEvent(); if (n >= 0) { this.mask[n >> 5] |= 1n << BigInt(n & 31); this.onChange(); return (1n << 16n) | BigInt(n); } }
    if (off >= 0xa00 && off < 0xa10) return this.mask[(off - 0xa00) >> 2];
    if (off >= 0xa80 && off < 0xa90) return this.mask[(off - 0xa80) >> 2];
    return this.get(off);
  }
  wr(off, v) {
    v &= 0xffffffffn;
    if (off >= 0xa00 && off < 0xa10) { const i = (off - 0xa00) >> 2; this.mask[i] |= v; this.onChange(); return; }
    if (off >= 0xa80 && off < 0xa90) { const i = (off - 0xa80) >> 2; this.mask[i] &= ~v; this.onChange(); return; }
    this.set(off, v);
  }
  unmasked(irq) { return !((this.mask[irq >> 5] >> BigInt(irq & 31)) & 1n); }
}

// Mailbox stand-in: an A2I FIFO with nothing in it (EMPTY set) and an I2A FIFO that is never full. Messages the
// firmware sends (I2A message at +0x820 data / +0x828 endpoint, ctrl +0x10c; the coprocessor-side mirror of the AP's
// OUTBOX at +0x8830/+0x8838) are recorded, not answered. Observed first send: 0x0010_0000_000b_000b on ep 0 = RTKit
// HELLO (type 1, versions 11..11) -- the firmware's init finished and it is waiting for the AP's HELLO_ACK.
class MboxEmpty extends Block {
  constructor(base) { super('gfx-asc-mbox(stand-in)', base, 0x4000); this.sent = []; }
  rd(off) {
    if (off === 0x108 || off === 0x10c || off === 0x110 || off === 0x114) return this.get(off) | (1n << 17n);
    return this.get(off);
  }
  wr(off, v) {
    if (off === 0x828) { this.set(off, v); this.sent.push([this.get(0x820), v]); return; }
    this.set(off, v);
  }
}

// sgx ID block (reg[1], = sgx+0xd00000 on M1). ID_VERSION [31:24] gen (G13 = 4, so G12 = 3 by extrapolation,
// HYPOTHESIS), [23:16] variant (P = 1), [15:8] revision (B1 = 0x11 CHOSEN). A13: 4 cores in 1 cluster (Apple spec).
class SgxId extends Block {
  constructor(base) {
    super('sgx-id', base, 0x20000);
    this.set(0x4000, 0x03011100n);               // ID_VERSION
    this.set(0x4010, 4n);                        // ID_COUNTS_1: cores per cluster
    this.set(0x4014, 1n << 16n);                 // ID_COUNTS_2: GP count 1 (HYPOTHESIS)
    this.set(0x401c, (1n << 12n) | 1n);          // ID_CLUSTERS: 1. Bits 3:0 (r143): unit count the firmware loops over (fw 0x16774) to build its vertex slots, two per unit; 0 left the
                                                 // vertex pipe without slots, so no job ever started. 1 = the smallest working value, not read from a real A13 (HYPOTHESIS).
    this.set(0x1500, 0xfn);                      // CORE_MASK_0: cores 0..3 present
  }
  // +0x1000: GPU power/perf-state request register (r119). The firmware writes (state | 0x10) and polls until the low 5
  // bits read back equal to `state`, with a ~1 ms CNTPCT deadline (fw va 0xffffff8000022a64..0x22b18): bit 4 is a
  // request flag that the hardware clears when the transition is done, bits 3:0 hold the current state. Plain
  // storage kept bit 4 set forever. Hardware semantics: the transition completes at once here.
  wr(off, v) {
    this.set(off, off === 0x1000 ? BigInt(v) & ~0x10n : v);
    // +0x1401c bit 0 (r123): power-up/GPU-ready request. The hardware answers with GPU interrupt status bit 35 (sgx +0x10a08) and the
    // firmware's interrupt 0; the firmware's handler clears the request (writes 0), which drops the status. Without it the firmware waits
    // in WFI forever after the AP's first command doorbell (found by injecting each status bit, r123).
    if (off === 0x1401c && this.hw) {
      // one-shot budget (GFX_IRQ_MAX, default 1): the firmware's own handler power-cycles the GPU and writes 1401c = 1 again, which would
      // otherwise re-raise the interrupt forever; state lives in regs (0x1fff0 pending, 0x1fff8 count) so snapshots keep it.
      const max = BigInt((typeof process !== 'undefined' && process.env && process.env.GFX_IRQ_MAX) || 1);
      if ((BigInt(v) & 1n) && this.get(0x1fff8) < max) { this.set(0x1fff0, 1n); this.set(0x1fff8, this.get(0x1fff8) + 1n); }
      if (!(BigInt(v) & 1n)) this.set(0x1fff0, 0n);
      this.hw.refresh();
    }
  }
}

// sgx reg[0]: GPU core control. FAULT_INFO (+0x17030) reads 0 (no fault) until a UAT fault model exists.
// GPU interrupt status banks (r129, from the firmware's reader fw 0x20e70 and its acknowledge at fw 0x2d544): main status +0x10a08
// (ANDed with the enable mask the firmware also writes to +0x10a00), acknowledged by writing the bits back to +0x10a10. Seven
// status bits have a 32-bit sub-status register (status at S, acknowledge at S+8) that the firmware reads only when the bit is set;
// the sub values are bitmasks the scheduler turns into slot indices (fw 0x177dc..0x17808, rbit/clz). Bits 2/10/11/17 make the
// firmware run its scheduler (fw 0x2d5b4 -> 0x174b0), bits 3/4/5 go through fw 0xb934. Which bit is TA / 3D / CP is NOT known yet.
const SUB_STATUS = { 17: 0x10ac8, 10: 0x10a98, 11: 0x10aa8, 2: 0x10a38, 3: 0x10a48, 4: 0x10a58, 5: 0x10a68 };
const SUB_ACK = new Map(Object.values(SUB_STATUS).map(o => [o + 8, o]));
const START = { 0x10100: ['ta', 0x100e8], 0x10040: ['3d', 0x100e0], 0x10180: ['cp', 0x100f0] };   // start register -> pipe, slot register (compute: r157)
const POSTED = 0xffff0;   // posted (not yet acknowledged) main status bits; kept in regs so snapshots carry it
class Sgx extends Block {
  constructor(base) { super('sgx', base, 0x100000); }
  // +0x16870 (r119): command register. The firmware (fw va 0xffffff800000ed84..0xedc4) writes 3 and polls bit 0 until it
  // clears (~250 us CNTPCT deadline): bit 0 is a busy flag the hardware drops when the command is done.
  wr(off, v) {
    v = BigInt(v);
    if (START[off] && (v & 1n) && this.hw && this.hw.onKick) this.hw.onKick(START[off][0], Number(this.get(START[off][1]) & 0x1fn));   // r143, see attachJobCompletion
    if (off === 0x10a10 && this.hw && this.hw.irqModel) { this.set(POSTED, this.get(POSTED) & ~v); this.set(off, v); this.hw.refresh(); return; }   // r129: write-1-to-clear
    if (SUB_ACK.has(off) && this.hw && this.hw.irqModel) { const s = SUB_ACK.get(off); this.set(s, this.get(s) & ~(v & 0xffffffffn)); this.set(off, v); return; }
    // +0x14ce0 (r143): busy flag the firmware sets with bit 0 and polls until the hardware drops it (fw 0xbdf0..0xbe08, ~30 tick deadline); same
    // convention as +0x16870: the operation completes at once.
    // +0x16860 (r143): request register (value = 1 | id << 8) of a request/acknowledge handshake the firmware runs in fw 0x23190..0x231f0: it writes the request
    // and polls +0x16868 bit 0 (30 tick deadline). The hardware accepts the request at once: ack bit 0 set.
    if (off === 0x16860 && (v & 1n)) this.set(0x16868, this.get(0x16868) | 1n);
    this.set(off, (off === 0x16870 || off === 0x16878 || off === 0x14ce0) ? v & ~1n : v);
  }
  rd(off) { return off === 0x10a08 && this.hw && this.hw.irqModel ? this.hw.irqStatus : this.get(off); }   // GPU interrupt status (fw handler at va 0x...20e70)
  // r129: a hardware unit reports an event: set main status bit `bit` and OR `subMask` into its sub-status register.
  post(bit, subMask = 0n) {
    bit = Number(bit);
    if (subMask && SUB_STATUS[bit] === undefined) throw new Error('status bit ' + bit + ' has no sub-status register');
    if (subMask) this.set(SUB_STATUS[bit], this.get(SUB_STATUS[bit]) | BigInt(subMask));
    this.set(POSTED, this.get(POSTED) | (1n << BigInt(bit)));
    if (this.hw) this.hw.refresh();
  }
}

// GPU-local block 0x206000000. +0x150000: 64-bit control written as read-modify-write (bit 44 observed);
// +0x120008/+0x120010 and +0x51838: read once at startup (ID/fuse-like). Plain storage until the firmware shows
// a dependency (a poll) on one of them.
class GfxLocal extends Block { constructor(base) { super('gfx-local', base, 0x400000); } }

function attachAgxHw(m, pack, log = () => {}) {
  const cfg = (pack && pack.agxHw) || {};
  const B = n => BigInt(cfg[n] || 0);
  const blocks = [
    new AscLocal(B('ascBase') || 0x206400000n),
    new GfxLocal(B('gfxLocalBase') || 0x206000000n),
    new Sgx(B('sgxBase') || 0x204000000n),
    new SgxId(B('sgxIdBase') || 0x204d00000n),
  ];
  const mbox = new MboxEmpty((B('ascBase') || 0x206400000n) + 0x4000n);
  for (const b of blocks) m.coproc.devices.push(b);
  // The mailbox page belongs to the coproc mailbox code; the stand-in goes last so any device registered for it
  // earlier wins, and is skipped entirely if one already covers it.
  if (!m.coproc.devices.some(d => mbox.base >= d.base && mbox.base < d.base + d.size)) { m.coproc.devices.push(mbox); blocks.push(mbox); }
  const hw = {
    blocks,
    census() {
      const out = [];
      for (const b of blocks) {
        if (!b.census.size) continue;
        out.push(b.name + ' @' + hex(b.base) + ':');
        for (const [off, c] of [...b.census].sort((a, b) => a[0] - b[0])) out.push('  +' + off.toString(16).padStart(6, '0') + ' r' + c.r + ' w' + c.w + ' last ' + hex(c.last));
      }
      return out.join('\n');
    },
  };
  Object.defineProperty(hw, 'irqStatus', { get: () => (blocks[3].get(0x1fff0) << 35n) | blocks[2].get(POSTED) });   // derived: survives snapshot/restore (r129: | posted unit events)
  const asc = blocks[0], sgxIdBlk = blocks[3], sgxBlk = blocks[2];
  // Opt-in (pack.agxHw.irqModel or GFX_IRQ=1): with it the firmware gets past its power-up wait and then runs without finishing the
  // submitted job (nothing executes it yet), so a Metal command buffer hangs instead of failing with 'Discarded' (r123).
  hw.irqModel = !!cfg.irqModel || (typeof process !== 'undefined' && process.env && process.env.GFX_IRQ === '1');
  if (hw.irqModel) asc.hwSrc[0] = () => hw.irqStatus !== 0n;
  sgxIdBlk.hw = hw; sgxBlk.hw = hw;
  hw.postStatus = (bit, subMask) => sgxBlk.post(bit, subMask);   // r129: completion-event injection point (needs irqModel)
  // Switch the irq model on or off after attach (the page has no GFX_IRQ env; build/gpu_probe.js turns it on for its probe only).
  hw.setIrqModel = on => { hw.irqModel = !!on; asc.hwSrc[0] = on ? () => hw.irqStatus !== 0n : undefined; hw.refresh && hw.refresh(); };
  // The coprocessor's IRQ line is shared with the mailbox code, which sets it from its own state: keep its value and OR ours in.
  let mbLine = false; const baseIrq = m.setCoprocIrq.bind(m);
  hw.pending = () => asc.hwEvent() >= 0 || !!(hw.timerPending && hw.timerPending());
  asc.timerEvent = () => !!(hw.timerEvent && hw.timerEvent());
  m.setCoprocIrq = v => { mbLine = !!v; baseIrq(mbLine || hw.pending()); };
  asc.onChange = () => baseIrq(mbLine || hw.pending());
  hw.refresh = () => asc.onChange();
  log('agx hw: ' + blocks.map(b => b.name + '@' + hex(b.base)).join(' '));
  return hw;
}

// Job completion (r143, on with GPU drawing). What the firmware does, found by tracing it (build/GPU-WAIT.md): it programs a job, writing the hardware slot to +0x100e8 (vertex) or
// +0x100e0 (3D), and starts it with a last write of 1 to +0x10100 (vertex) or +0x10040 (3D). When the job is finished the hardware sets that slot's bit in the unit's sub-status register
// and raises the main status bit: vertex = bit 2 (+0x10a38), 3D = bit 10 (+0x10a98). Only the matching bank and slot bit make the firmware retire the job; it then writes the stamps,
// starts the 3D job and messages the AP by itself. This model raises only those two registers, and only for a job the emulated GPU (build/agx_draw.js) has really finished: a job
// that was not drawn stays unfinished. Both sides take jobs in order per pipe, so the n-th start belongs to the n-th job.
// Compute (r157): start +0x10180, slot +0x100f0, done = main status bit 17 (+0x10ac8). Of the scheduler's other bits, 11 does nothing for a started compute job; 17 makes the
// firmware write the job's completion values.
const DONE_BIT = { ta: 2, '3d': 10, cp: 17 }, KINDS = ['ta', '3d', 'cp'];
// 3D status, bit 0: the render ran to its end. The firmware reads it after the 3D event (fw 0x18ac4): clear means the render was paused part way, and it saves +0x16908/+0x168d8 to resume
// it later and blocks the job's queue (fw 0x1b2dc); set means finished, and it writes the job's completion values.
const RENDER_DONE = 0x16038;
function attachJobCompletion(m, g, opts = {}) {
  const hw = g.hw, d = g.draw, sgx = hw.blocks.find(b => b.name === 'sgx'), log = s => { d.history.push(s); if (d.history.length > 100) d.history.shift(); if (opts.log) opts.log(s); };
  const st = { kicks: { ta: 0, '3d': 0, cp: 0 }, done: { ta: 0, '3d': 0, cp: 0 }, stuck: { ta: 0, '3d': 0, cp: 0 }, waiting: { ta: [], '3d': [], cp: [] } };
  // GPU speed: a finished 3D job is reported after a time that grows with the pixels it shaded (GPU_COST virtual instructions each), like a slow real
  // GPU. Without it a frame costs the guest nothing, so backboardd animates at 60 frames per guest second and the host spends over 90 % of its time drawing.
  const GPU_COST = Number(opts.gpuCost !== undefined ? opts.gpuCost : (typeof process !== 'undefined' && process.env && process.env.GFX_COST) || 100), busy = [];
  const now3d = () => m.vtime !== undefined ? Number(m.vtime) : m.icount;
  st.busy = busy;
  const raise3d = slot => { sgx.set(RENDER_DONE, sgx.get(RENDER_DONE) | 1n); raise('3d', slot); };
  const raise = (kind, slot) => { st.done[kind]++; hw.postStatus(DONE_BIT[kind], 1n << BigInt(slot)); if (st.done[kind] <= 20) log(`gpu hw: ${kind} job in slot ${slot} finished: status bit ${DONE_BIT[kind]} raised`); };
  const results = { ta: [], '3d': [], cp: [] }, seen = { taOk: 0, taBad: 0, ok: 0, bad: 0, cpOk: 0, cpBad: 0 };
  hw.setIrqModel(true);
  hw.onKick = (kind, slot) => { if (kind === '3d') sgx.set(RENDER_DONE, sgx.get(RENDER_DONE) & ~1n); st.kicks[kind]++; st.waiting[kind].push(slot); if (st.kicks[kind] <= 20) log(`gpu hw: ${kind} job started in slot ${slot}`); };
  const take = () => {
    const taOk = d.taJobs - d.taFailed, now = { taOk, taBad: d.taFailed, ok: d.drawn, bad: d.failed + d.skipped, cpOk: d.cpJobs - d.cpFailed, cpBad: d.cpFailed };
    for (; seen.taOk < now.taOk; seen.taOk++) results.ta.push(true);
    for (; seen.taBad < now.taBad; seen.taBad++) results.ta.push(false);
    for (; seen.ok < now.ok; seen.ok++) results['3d'].push(true);
    for (; seen.bad < now.bad; seen.bad++) results['3d'].push(false);
    for (; seen.cpOk < now.cpOk; seen.cpOk++) results.cp.push(true);
    for (; seen.cpBad < now.cpBad; seen.cpBad++) results.cp.push(false);
    for (const kind of KINDS) while (st.waiting[kind].length && results[kind].length) {
      const slot = st.waiting[kind].shift();
      if (!results[kind].shift()) { st.stuck[kind]++; log(`gpu hw: ${kind} job in slot ${slot} was not drawn: no completion raised`); continue; }
      const S = kind === '3d' && d.last ? d.last.stats : null, cost = S ? ((S.fragPixels || 0) + S.pixels) * GPU_COST : 0;
      if (cost) busy.push({ slot, at: Math.max(now3d(), busy.length ? busy[busy.length - 1].at : 0) + cost }); else if (kind === '3d') raise3d(slot); else raise(kind, slot);
    }
  };
  (m.snapExtras = m.snapExtras || []).push({ name: 'gpuHwJobs',
    snapshot: () => ({ kicks: { ...st.kicks }, done: { ...st.done }, stuck: { ...st.stuck }, ta: st.waiting.ta.slice(), frag: st.waiting['3d'].slice(), rTa: results.ta.slice(), r3d: results['3d'].slice(), cp: st.waiting.cp.slice(), rCp: results.cp.slice(), seen: { ...seen }, busy: busy.map(b => [b.slot, b.at]) }),
    restore: x => { Object.assign(st.kicks, x.kicks); Object.assign(st.done, x.done); Object.assign(st.stuck, x.stuck); st.waiting.ta = x.ta.slice(); st.waiting['3d'] = x.frag.slice(); results.ta = x.rTa.slice(); results['3d'] = x.r3d.slice(); st.waiting.cp = (x.cp || []).slice(); results.cp = (x.rCp || []).slice();
      Object.assign(seen, x.seen); busy.length = 0; for (const [slot, at] of x.busy) busy.push({ slot, at }); } });
  const run0 = m.run.bind(m);
  m.run = max => { const s = run0(max); take(); while (busy.length && busy[0].at <= now3d()) raise3d(busy.shift().slot); return s; };   // after agx_draw's own poll, which wraps m.run before this
  return st;
}

module.exports = { attachAgxHw, attachJobCompletion, Block, AscLocal, MboxEmpty, SgxId, Sgx, SUB_STATUS };
