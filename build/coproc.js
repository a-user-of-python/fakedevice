"use strict";
// GPU coprocessor: Apple's GFX (AGX) ASC firmware running on a second emulated ARM64 core.
//
// The core (wasm/src/lib.rs CpuCtx, Machine::swap_ctx) keeps a second CPU context that shares physical
// RAM with the AP; build/wasm_machine.cjs routes that context's MMIO to its own device map (m.coproc.devices,
// the ASC CPU's address space) and runs it with m.runCoproc(n). This module:
//   1. loads the firmware the way iBoot preloads it (iop-gfx-nub has no-firmware-service): the Mach-O inside
//      the 'rkosftab' container, each segment at carveBase + (vmaddr - first vmaddr), zero-filled to vmsize,
//      into a DRAM carveout above the kernel's memSize (pack.gfxCoproc, addresses CHOSEN, see build/PACK.md);
//   2. holds the core in reset until the AP writes RUN (bit 4) to gfx-asc CPU_CONTROL (+0x44); the core then
//      starts at the LC_UNIXTHREAD pc translated to its physical load address, EL1, MMU off, x0 = bootArg;
//   3. time-slices it with the AP: after each AP run() the coprocessor gets ratio * (AP instructions run).
// With pack.gfxCoproc.realMailbox (or GFX_MBOX=1) the gfx-asc mailbox is a real FIFO pair between the AP and the
// firmware (wireMailbox below); otherwise the scripted model (pack.gfxModel) still answers the AP.
// The firmware is Apple's and is read only from the local, git-ignored path (Node) or handed in as bytes taken from the
// visitor's own IPSW (opts.gfxFirmware, the web page: nothing hosted); no firmware = no coprocessor.
// Works unchanged in the browser page: no Node Buffer methods, process/fs/path are optional.
const fs = require('fs'), path = require('path');
const ENV = (typeof process !== 'undefined' && process.env) || {};
const latin1 = u => { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
// IM4P (DER) -> payload; anything else is returned as is. The GFX firmware's IM4P is neither encrypted nor compressed.
function unwrapIm4p(b) {
  if (b[0] !== 0x30) return b;
  let p = 0;
  const tlv = () => { const tag = b[p++]; let len = b[p++]; if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = len * 256 + b[p++]; } const start = p; p += len; return { tag, start, end: p }; };
  const outer = tlv(); p = outer.start;
  const t = tlv(); if (latin1(b.subarray(t.start, t.end)) !== 'IM4P') return b;
  tlv(); tlv();                                                        // type fourcc, version string
  const pay = tlv(); if (pay.tag !== 0x04) throw new Error('IM4P payload not found');
  return b.subarray(pay.start, pay.end);
}

// rkosftab container: 'rkosftab' at 0x20, u32 count at 0x28, then 16-byte entries {tag, offset, size, 0} from 0x30.
function parseRkosftab(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length >= 0x30 && latin1(buf.subarray(0x20, 0x28)) === 'rkosftab') {
    const n = dv.getUint32(0x28, true), out = [];
    for (let i = 0; i < n; i++) {
      const e = 0x30 + 16 * i;
      out.push({ tag: latin1(buf.subarray(e, e + 4)), offset: dv.getUint32(e + 4, true), size: dv.getUint32(e + 8, true) });
    }
    return out;
  }
  return [{ tag: 'raw', offset: 0, size: buf.length }];
}

function parseMachO64(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0xfeedfacf) throw new Error('not a 64-bit Mach-O');
  const ncmds = dv.getUint32(16, true); let off = 32; const segs = []; let pc = null;
  for (let i = 0; i < ncmds; i++) {
    const cmd = dv.getUint32(off, true), sz = dv.getUint32(off + 4, true);
    if (cmd === 0x19) {                                                // LC_SEGMENT_64
      const name = latin1(buf.subarray(off + 8, off + 24)).replace(/\0+$/, '');
      segs.push({ name, vmaddr: dv.getBigUint64(off + 24, true), vmsize: dv.getBigUint64(off + 32, true),
        fileoff: Number(dv.getBigUint64(off + 40, true)), filesize: Number(dv.getBigUint64(off + 48, true)) });
    } else if (cmd === 0x5) {                                          // LC_UNIXTHREAD, ARM_THREAD_STATE64: x0..x28 fp lr sp pc cpsr
      pc = dv.getBigUint64(off + 16 + 32 * 8, true);
    }
    off += sz;
  }
  return { segs, pc };
}

// RTKit boot-argument table inside the image: records {fourcc stored byte-reversed, u32 len, value[len]} (e.g. 'PTPB'
// page-table physical base, 'PTPS' its size, 'RTSZ' runtime size), all zero as shipped; iBoot fills them in before
// starting the core (the startup reads them byte by byte). cfg.bootTags (pack, CHOSEN values) names the ones we fill;
// a value 'carve+0xN' is relative to carveBase. Records are found by tag, not by offset.
function patchBootTags(img, tags, base, log, segName) {
  const find = (key, from) => { for (let i = from; i + key.length <= img.length; i++) { let k = 0; while (k < key.length && img[i + k] === key[k]) k++; if (k === key.length) return i; } return -1; };
  for (const [tag, spec] of Object.entries(tags)) {
    const key = Array.from(tag.split('').reverse().join('')).map(c => c.charCodeAt(0));
    for (let at = find(key, 0); at >= 0; at = find(key, at + 1)) {
      const len = (img[at + 4] | img[at + 5] << 8 | img[at + 6] << 16 | img[at + 7] << 24) >>> 0; if (![1, 2, 4, 8].includes(len)) continue;
      const v = typeof spec === 'string' && spec.startsWith('carve+') ? base + BigInt(spec.slice(6)) : BigInt(spec);
      for (let i = 0; i < len; i++) img[at + 8 + i] = Number((v >> BigInt(8 * i)) & 0xFFn);
      log('gfx coproc: boot tag ' + tag + ' (' + segName + ' +0x' + at.toString(16) + ', ' + len + ' bytes) = 0x' + v.toString(16));
      break;
    }
  }
}

// Loads the firmware into RAM. Returns { entry (phys), segs: [{name, va, pa, size}], base } or null if absent.
function loadGfxFirmware(m, cfg, root, log = () => {}, bytes = null) {
  let buf, file = 'the IPSW';
  if (bytes) buf = unwrapIm4p(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  else {
    file = cfg.firmware.startsWith('/') || /^[A-Za-z]:/.test(cfg.firmware) ? cfg.firmware : path.join(root, cfg.firmware);
    if (!fs.existsSync(file)) { log('gfx coproc: no firmware at ' + file + ' (skipped)'); return null; }
    buf = new Uint8Array(fs.readFileSync(file));
  }
  const ent = parseRkosftab(buf).find(e => new DataView(buf.buffer, buf.byteOffset + e.offset, 4).getUint32(0, true) === 0xfeedfacf);
  if (!ent) throw new Error('no Mach-O in ' + file);
  const mo = buf.subarray(ent.offset, ent.offset + ent.size);
  const { segs, pc } = parseMachO64(mo);
  const load = segs.filter(s => s.vmsize > 0n && s.name !== '__PAGEZERO');
  const vbase = load.reduce((a, s) => (s.vmaddr < a ? s.vmaddr : a), load[0].vmaddr);
  const base = BigInt(cfg.carveBase), limit = base + BigInt(cfg.carveSize);
  const out = [];
  for (const s of load) {
    const pa = base + (s.vmaddr - vbase);
    if (pa + s.vmsize > limit) throw new Error('segment ' + s.name + ' does not fit the carveout');
    const img = new Uint8Array(Number(s.vmsize));                       // zero fill past filesize (bss)
    img.set(mo.subarray(s.fileoff, s.fileoff + Math.min(s.filesize, Number(s.vmsize))));
    // GFX_TAGS='GptB=0x913000000,PplB=0x913004000' overrides/extends the pack's boot tags (experiments).
    const envTags = Object.fromEntries((ENV.GFX_TAGS || '').split(',').filter(Boolean).map(t => t.split('=')));
    patchBootTags(img, Object.assign({}, cfg.bootTags || {}, envTags), base, log, s.name);
    m.loadBytes(pa, img);
    out.push({ name: s.name, va: s.vmaddr, pa, size: s.vmsize });
  }
  const entry = base + (pc - vbase);
  log('gfx coproc: firmware ' + file.split(/[\\/]/).pop() + ' loaded, ' + out.map(s => s.name + ' va 0x' + s.va.toString(16) + ' -> pa 0x' + s.pa.toString(16) + ' +0x' + s.size.toString(16)).join(', ') + '; entry pa 0x' + entry.toString(16));
  return { entry, segs: out, base, vbase };
}

function attachGfxCoproc(m, asc, pack, opts = {}, log = () => {}) {
  const cfg = pack.gfxCoproc, root = typeof __dirname === 'string' && __dirname !== '.' ? path.join(__dirname, '..') : '.';
  if (!m.coproc || !m.runCoproc) return null;                         // the emu.js core has no second context
  const fw = loadGfxFirmware(m, cfg, root, log, opts.gfxFirmware);
  if (!fw) return null;
  const ratio = Number(ENV.GFX_RATIO || cfg.ratio || 1);
  const trace = { mmio: [], firstPcs: [], exc: [], wfis: 0 };
  const g = { fw, running: false, started: 0, icount: 0, status: 'reset', cpuControl: 0n, trace, slices: 0 };
  const MAXLOG = 4096;
  g.hw = require('./agx_hw.js').attachAgxHw(m, pack, log);           // the GPU hardware the firmware drives
  m.coproc.onMmio = (rw, addr, size, val, d) => {
    if (trace.mmio.length < MAXLOG) trace.mmio.push([rw, addr, size, val, g.icount, d ? d.name : null]);
  };
  asc.cpuControl = () => g.cpuControl | (g.running ? 0x10n : 0n);
  asc.onCpuControl = (val) => {
    g.cpuControl = val & ~0x10n;
    // End the AP slice at power-on, as for a mailbox message: otherwise the AP can go idle in the same slice and jump over the 20 s it gives the
    // firmware to say hello, before the firmware has run at all ("GFX not started?", waitForAccelerator; whether it did depended on the slice size).
    if ((val & 0x10n) && !g.running) { start(); if (m.hostStop) m.hostStop(); } else if (!(val & 0x10n) && g.running) { g.running = false; g.status = 'halted-by-ap'; }
  };
  function start() {
    m.resetCoproc();
    m.runCoproc(0, c => {                                              // set the reset state while the context is live
      if (cfg.midr || ENV.GFX_MIDR) c.sysregs.set('3,0,0,0,0', BigInt(ENV.GFX_MIDR || cfg.midr));   // the core's identity (startup panics on an unknown part)
      c.pc = fw.entry; c.regs[0] = BigInt(cfg.bootArg || 0); c.sp = 0n;
      c.exports.krnl_set_state(0, 1n); c.exports.krnl_set_state(1, 1n); c.exports.krnl_set_state(3, 0x3C0n); c.exports.krnl_set_state(4, 0n);
    });
    g.running = true; g.started = m.icount; g.status = 'ready';
    log('gfx coproc: RUN at AP icount ' + m.icount + ', pc 0x' + fw.entry.toString(16));
  }
  g.start = start;
  // r126: the firmware's scheduler runs on the physical timer CNTP (fw va 0x30d18..0x30d2c arms it: TVAL 0x5dc0 = 1 ms, CTL = 1; the handler at
  // 0x30e08 clears CTL and calls the kernel timer callback). The core only has CNTV, so the tick never came and every fw thread that sleeps or
  // waits on a deadline stayed asleep (the job was consumed, then nothing ran). Model (opt-in GFX_TIMER=1 or pack gfxCoproc.timer): the ASC's
  // local interrupt controller reports the expiry as event type 7 number 0 (0x70000, the irq id the firmware registers for the handler at
  // 0x30e08) through +0x81c, as an ordinary level IRQ; firmware time advances while it idles in WFI by the AP time that passed.
  const timer = g.timer = { on: !!(cfg.timer || ENV.GFX_TIMER === '1'), armed: false, due: 0, pending: false, ctl: 0, tval: 0, vt: 0, fired: 0 };
  const timerPoll = () => {
    if (!timer.on) return;
    if (!(timer.ctl & 1)) { timer.armed = false; return; }
    const tpi = Number(m.exports.krnl_get_state(11)) || 1, tpd = Number(m.exports.krnl_get_state(16)) || 1;
    if (!timer.armed) { timer.armed = true; timer.due = timer.vt + Math.max(1, timer.tval) * tpd / tpi; }
    else if (!timer.pending && timer.vt >= timer.due) { timer.pending = true; timer.fired++; g.hw.refresh(); g.kick = true; }
  };
  g.hw.timerEvent = () => { if (!timer.pending) return false; timer.pending = false; timer.armed = false; g.hw.refresh(); return true; };
  g.hw.timerPending = () => timer.on && timer.pending;
  let lastExc = 0;
  // The GPU's processor uses page tables that iOS edits. On hardware iOS's TLBI ...OS (outer shareable) reaches it too; here the two CPU contexts have a TLB each and the AP's
  // TLBI only empties its own. So the firmware starts with an empty one whenever the AP has run (r157). A page that iOS mapped again at an old firmware address was
  // otherwise read at its old place: a firmware data abort at 0xffffffa000698138, and a compute queue whose index block at 0xffffffa000698000 never moved.
  let apRan = true;
  g.step = n => {
    if (!g.running) return 'idle';
    if (apRan) { apRan = false; m.runCoproc(0, c => c.exports.krnl_flush_tlb()); }
    let st = m.runCoproc(n, c => {
      g.icount = c.icount; g.pc = c.pc;
      const ex = c.exceptions;
      if (ex !== lastExc) {
        if (trace.exc.length < 64) trace.exc.push({ n: ex, icount: c.icount, pc: c.pc, el: c.curEl,
          esr: c.sysregs.get('3,0,5,2,0'), elr: c.sysregs.get('3,0,4,0,1'), far: c.sysregs.get('3,0,6,0,0'), vbar: c.sysregs.get('3,0,12,0,0') });
        lastExc = ex;
      }
      if (trace.firstPcs.length < 2048) for (const p of c.lastPcs(64)) if (trace.firstPcs.length < 2048 && trace.firstPcs[trace.firstPcs.length - 1] !== p) trace.firstPcs.push(p);
      g.mmuOn = c.mmuOn; g.el = c.curEl;
      if (timer.on) { timer.ctl = Number(c.sysregs.get('3,3,14,2,1') || 0n); timer.tval = Number((c.sysregs.get('3,3,14,2,0') || 0n) & 0x7fffffffn); timer.vt = Number(c.icount) + Number(c.exports.krnl_get_state(7)); }
    });
    timerPoll();
    g.slices++; g.status = st; trace.wfis = m.coproc.wfis || 0;
    if (st === 'halted' || st === 'trap' || st === 'undefined') { g.running = false; log('gfx coproc: stopped (' + st + ') at pc 0x' + (g.pc || 0n).toString(16)); }
    return st;
  };
  // Time slicing: wrap run() (outermost, after attachDevices' tick wrapper).
  const apRun0 = m.run.bind(m), apRun = max => { apRan = true; return apRun0(max); }, BURST = Number(cfg.burst || 5e6), IDLE_CAP = Number(cfg.idleCap || 5e7);
  m.run = max => {
    if (!g.running) {
      let st = apRun(max);
      if (g.running) {                                                 // just powered on: it runs until it idles, then the AP goes on
        if (m.__hostStopped) { m.__hostStopped = false; m.resume(); st = m.status; }
        for (let burst = 0; g.running && g.status === 'ready' && burst < BURST; burst += 100000) g.step(100000);
      }
      return st;
    }
    // A busy GPU core runs ahead until it idles (WFI) or a burst cap, before the AP slice: the AP's WFI/idle-loop skip
    // jumps guest time to its next timer deadline in one instruction, so a core paced only by AP instructions starved
    // while the AP slept on a firmware deadline (r93: RTBuddy's 20 s HELLO wait expired before the HELLO was sent).
    for (let burst = 0; g.running && g.status === 'ready' && burst < BURST; burst += 100000) g.step(100000);
    // While the GPU core is busy, an AP WFI/idle loop must not jump guest time to its next deadline in one
    // instruction (r96: the whole system idled waiting on the GPU, and the skip went straight to the 20 s
    // AGXArmFirmwareMapper timeout with the firmware never stepped). no_skip (core state 17) makes it stop with
    // wfi instead; the GPU then runs until it idles (or IDLE_CAP), and only then may the AP skip.
    const busy = () => g.running && g.status === 'ready';
    m.exports.krnl_set_state(17, busy() ? 1n : 0n);
    const before = m.icount; let st = apRun(max);
    if (g.beforeStep) g.beforeStep();                                  // r141: GPU-side observers see what the AP queued before the firmware runs
    if (st === 'wfi' && busy()) {
      for (let burst = 0; busy() && burst < IDLE_CAP; burst += 100000) g.step(100000);
      m.exports.krnl_set_state(17, busy() ? 1n : 0n);
      m.resume(); st = m.status;                                       // re-executes the WFI: skips only if the GPU is idle now
    }
    m.exports.krnl_set_state(17, 0n);
    if (timer.on && g.running && g.status === 'wfi' && (timer.ctl & 1)) {   // idle firmware: its clock keeps running with the AP's
      const adv = Math.max(m.icount - before, 1000) * ratio;
      m.runCoproc(0, c => { c.exports.krnl_set_state(7, c.exports.krnl_get_state(7) + BigInt(Math.floor(adv))); timer.vt = Number(c.icount) + Number(c.exports.krnl_get_state(7)); });
      timerPoll();
    }
    const kicked = g.kick;
    if (kicked) { g.kick = false; if (m.__hostStopped) { m.__hostStopped = false; m.resume(); st = m.status; } g.step(100000); }
    const ran = Math.max(m.icount - before, 1000);                    // an AP in WFI still lets the GPU run
    for (let burst = 0; g.running && g.status === 'ready' && burst < BURST; burst += 100000) g.step(100000);
    g.step(Math.floor(ran * ratio));
    return st;
  };
  if (cfg.realMailbox || ENV.GFX_MBOX === '1' || opts.gfxMbox) g.mbox = wireMailbox(m, asc, pack, g, opts.aic, log);
  // Save/restore (wasm_machine snapshot): the coprocessor's CPU state is in the core's memory; this is the JS side.
  const GK = ['running', 'started', 'icount', 'status', 'cpuControl', 'slices', 'kick', 'pc', 'mmuOn', 'el'];
  (m.snapExtras = m.snapExtras || []).push({ name: 'gfxCoproc',
    snapshot: () => ({ g: Object.fromEntries(GK.map(k => [k, g[k]])), timer: { ...timer }, lastExc, wfis: m.coproc.wfis || 0, mbox: g.mbox ? g.mbox.snapshot() : null }),
    restore: s => { for (const k of GK) g[k] = s.g[k]; if (s.timer) Object.assign(timer, s.timer, { on: timer.on }); lastExc = s.lastExc; m.coproc.wfis = s.wfis; if (s.mbox && g.mbox) g.mbox.restore(s.mbox); } });
  if (opts.gfxStartNow || ENV.GFX_START === '1') start();    // debug: start without waiting for the AP's RUN write
  // r138: GPU drawing: run each fragment job's own clear/load and end-of-tile shader programs (build/agx_draw.js). Page switch
  // "GPU drawing" (opts.gpuDraw), GFX_DRAW=1 in Node. Needs the real mailbox (the firmware takes jobs only through it).
  if (opts.gpuDraw !== undefined ? opts.gpuDraw : ENV.GFX_DRAW === '1') {
    if (g.mbox) g.draw = require('./agx_draw.js').attachGpuDraw(m, g, { log }); else log('gpu draw: needs the real mailbox (gfxMbox); off');
  }
  // r143: job completion raised by the GPU hardware model once a job is drawn (build/agx_hw.js attachJobCompletion). Always on with GPU drawing (opts.gpuHwJob === false / GFX_HWJOB=0 only for tests).
  if ((opts.gpuHwJob !== undefined ? opts.gpuHwJob : ENV.GFX_HWJOB !== '0') && g.draw && g.hw) g.hwJobs = require('./agx_hw.js').attachJobCompletion(m, g, { log });
  // Display thread: show the GPU-drawn screen-sized render target in the page framebuffer (labelled "GPU render target", not scanout). build/gpu_present.js. Always on with GPU drawing (opts.gpuPresent === false / GFX_PRESENT=0 turn it off for tests).
  if ((opts.gpuPresent !== undefined ? opts.gpuPresent : ENV.GFX_PRESENT !== '0') && g.draw) g.present = require('./gpu_present.js').attachGpuPresent(m, g, { log });
  return g;
}

// Real ASC mailbox between the AP and the firmware (pack.gfxCoproc.realMailbox, or GFX_MBOX=1), replacing the scripted
// gfxModel transport. Two hardware FIFOs, each seen from both sides (AP at asc+0x8000, IOP at +0x4000 in the firmware's
// own map, cfg.iopMboxBase): A2I (ctrl +0x108, push +0x800/+0x808, pop +0x810/+0x818) and I2A (ctrl +0x10c, push
// +0x820/+0x828, pop +0x830/+0x838). The firmware's driver reads these offsets from its own tables (literal pools at
// image va 0x45458/0x461b0). A push happens on the write of the high word, a pop on the read of the high word.
// Ctrl bits as m1n1 hw/asc.py R_MBOX_CTRL: FIFOCNT 23:20, OVERFLOW 18, EMPTY 17, FULL 16, ENABLE 0 (r/w).
// AP side: I2A not empty raises the gfx-asc mailbox IRQ (pack gfxModel.mailboxIrq). IOP side: mask set +0x100,
// mask clear +0x104 (the firmware clears 0x10 at init, sets 0x11/0x1100 around critical sections); bit 4 = A2I not
// empty, bit 12 = I2A empty (the send path unmasks 0x1000 while its outbox is full). Masked at reset.
// CPU_STATUS (+0x48, m1n1): RUNNING 0, STOPPED 1, IRQ_NOT_PEND 2, FIQ_NOT_PEND 3, IDLE 5.
function wireMailbox(m, asc, pack, g, aic, log) {
  const cfg = pack.gfxCoproc, gm = pack.gfxModel || {}, DEPTH = 4;
  const A2I_CTRL = gm.a2iCtrl ?? 0x8110, I2A_CTRL = gm.i2aCtrl ?? 0x8114, irq = gm.mailboxIrq;
  const mk = () => ({ q: [], lo: 0n, en: 0n, ovf: false });
  const a2i = mk(), i2a = mk(); let mask = 0xFFFFFFFFn;
  const st = { log: [], a2iCount: 0, i2aCount: 0 };
  const L = (...e) => { st.log.push(e); if (st.log.length > 4096) st.log.splice(0, 2048); };
  const ctrl = f => BigInt(Math.min(f.q.length, 15)) << 20n | (f.ovf ? 1n << 18n : 0n) | (f.q.length ? 0n : 1n << 17n) | (f.q.length >= DEPTH ? 1n << 16n : 0n) | f.en;
  // IOP-side interrupt: the ASC's local interrupt controller (build/agx_hw.js 'gfx-asc' block) reports mailbox events
  // through its event register +0x81c as type 4 (bits 18:16; the firmware's dispatcher at image va 0x36dbc treats
  // type 4 apart from HW irqs, type 1, and does not unmask it through +0xa80). Number n selects the source, each with a
  // bit in the mailbox mask (set +0x100 / clear +0x104); found by delivering each n with the firmware waiting (r89):
  //   n 0: A2I not empty, mask bit 4  (the firmware drains the inbox, then clears mask 0x10 again)
  //   n 1: A2I empty,     mask bit 0  (unexpected for it: it sets mask 0x1)
  //   n 2: I2A not full,  mask bit 12 (its send path clears 0x1000 while the outbox is full)
  //   n 3: I2A empty,     mask bit 8  (unexpected: it sets mask 0x100)
  // Reading the event masks the source it returns (as the AP's AIC does), so a level source cannot re-enter before
  // the firmware has run its handler; the firmware unmasks it when done.
  const SRC = [[0x10n, () => a2i.q.length > 0], [0x1n, () => !a2i.q.length], [0x1000n, () => i2a.q.length < DEPTH], [0x100n, () => !i2a.q.length]];
  const nextEvent = () => { for (let n = 0; n < 4; n++) if (!(mask & SRC[n][0]) && SRC[n][1]()) return n; return -1; };
  const update = () => {
    if (aic && irq !== undefined) aic.raise(irq, i2a.q.length ? 1 : 0);
    m.setCoprocIrq(nextEvent() >= 0);
  };
  const ascLocal = g.hw && g.hw.blocks.find(b => b.name === 'gfx-asc');
  if (ascLocal) {
    const rd = ascLocal.rd.bind(ascLocal);
    ascLocal.rd = (off, sz) => {
      if (off !== 0x81c) return rd(off, sz);
      const n = nextEvent(); if (n < 0) return rd(off, sz);
      mask |= SRC[n][0]; update(); L('iop-event', n);
      return (4n << 16n) | BigInt(n);
    };
  } else log('gfx coproc: no gfx-asc local block; the firmware gets no mailbox interrupts');
  // st.pushed: every message either side put into its FIFO, in order (build/gpu_probe.js counts the firmware's sends from here; not part of the snapshot)
  st.pushed = []; st.nPushed = 0;
  const push = (f, hi, who) => { if (f.q.length >= DEPTH) { f.ovf = true; L(who, 'overflow'); return; } f.q.push([f.lo, hi]); L(who, f.lo.toString(16), hi.toString(16)); st.pushed.push([who, hi]); st.nPushed++; if (st.pushed.length > 4096) st.pushed.splice(0, 2048); update(); };
  const pop = (f, rec) => { const e = f.q[0]; if (!e) return [0n, 0n]; if (rec) { f.q.shift(); update(); } return e; };
  // AP side (replaces the scripted model's registers on these offsets; the rest of the window stays as it was).
  aic && irq !== undefined && aic.raise(irq, 0);
  asc.q.length = 0;                                                    // drop the scripted model's HELLO
  const apRead = asc.read.bind(asc), apWrite = asc.write.bind(asc);
  asc.read = (off, sz) => {
    const o = Number(off);
    if (o === A2I_CTRL) return ctrl(a2i);
    if (o === I2A_CTRL) return ctrl(i2a);
    if (o === 0x8830) return pop(i2a, false)[0];
    if (o === 0x8838) { const n = BigInt(Math.min(i2a.q.length, 15)); const e = pop(i2a, true); if (n) st.i2aCount++; return e[1] | (n << 52n); }
    if (o === 0x48) return g.running ? 0x1n | 0x8n | (m.coproc.irqPin ? 0n : 0x4n) : 0x2n | 0xCn;
    return apRead(off, sz);
  };
  asc.write = (off, val, sz) => {
    const o = Number(off); val = BigInt(val);
    if (o === A2I_CTRL) { a2i.en = val & 1n; return; }
    if (o === I2A_CTRL) { i2a.en = val & 1n; return; }
    if (o === 0x8800) { a2i.lo = val; return; }
    if (o === 0x8808) { st.a2iCount++; push(a2i, val, 'a2i'); if (m.hostStop) { g.kick = true; m.hostStop(); } return; }   // end the AP slice: the firmware answers before the AP can idle-skip to its deadline
    return apWrite(off, val, sz);
  };
  asc.pending = () => false;
  // IOP side, in the firmware's own address space; first in the map so it shadows any fallback stub (build/agx_hw.js).
  const base = BigInt(cfg.iopMboxBase || '0x206404000');
  m.coproc.devices.unshift({ name: 'gfx-asc-iop-mbox', base, size: 0x1000n,
    read(off) {
      const o = Number(off);
      if (o === 0x100 || o === 0x104) return mask;
      if (o === 0x108) return ctrl(a2i);
      if (o === 0x10c) return ctrl(i2a);
      if (o === 0x810) return pop(a2i, false)[0];
      if (o === 0x818) return pop(a2i, true)[1];
      return 0n;
    },
    write(off, val) {
      const o = Number(off); val = BigInt(val);
      if (o === 0x100) { mask |= val; update(); } else if (o === 0x104) { mask &= ~val; update(); }
      else if (o === 0x108) a2i.en = val & 1n; else if (o === 0x10c) i2a.en = val & 1n;
      else if (o === 0x820) i2a.lo = val; else if (o === 0x828) push(i2a, val, 'i2a');
    } });
  log('gfx coproc: real ASC mailbox wired (AP ctrl 0x' + A2I_CTRL.toString(16) + '/0x' + I2A_CTRL.toString(16) + ', IOP at 0x' + base.toString(16) + ')');
  const fifo = f => ({ q: f.q.map(e => e.slice()), lo: f.lo, en: f.en, ovf: f.ovf });
  const unfifo = (f, s) => { f.q = s.q.map(e => e.slice()); f.lo = s.lo; f.en = s.en; f.ovf = s.ovf; };
  return Object.assign(st, { a2i, i2a, getMask: () => mask,
    snapshot: () => ({ a2i: fifo(a2i), i2a: fifo(i2a), mask, a2iCount: st.a2iCount, i2aCount: st.i2aCount }),
    restore: s => { unfifo(a2i, s.a2i); unfifo(i2a, s.i2a); mask = s.mask; st.a2iCount = s.a2iCount; st.i2aCount = s.i2aCount; update(); } });
}

module.exports = { unwrapIm4p, attachGfxCoproc, loadGfxFirmware, parseRkosftab, parseMachO64 };
