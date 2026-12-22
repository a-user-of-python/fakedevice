"use strict";
/*
 * Fake hardware blocks for FakeDevice, attached to a machine by the boot chain.
 * Every address comes from the translator pack. The models are behaviour-level
 * references written from mainline Linux drivers (irq-apple-aic.c,
 * apple-mailbox.c, apple-rtkit, apple nvme) and qemu-t8030; no Apple code.
 *
 * Each device: { name, base, size, read(off, size), write(off, val, size),
 *                snapshot(), restore(s) }.
 */

// ---------------- AIC (Apple Interrupt Controller) ----------------
// Layout (AIC1, as on t8103/t8030):
//   0x0004 INFO (bits 15:0 = number of HW IRQs)   0x2000 WHOAMI
//   0x2004 EVENT: read returns (type << 16 | irq) and auto-masks it; 0 = none.
//          type 1 = HW, type 4 = IPI (irq 1 = other, 2 = self)
//   0x2008 IPI_SEND  0x200C IPI_ACK  0x2024 IPI_MASK_SET  0x2028 IPI_MASK_CLR
//   0x3000 + 4n TARGET_CPU[n]
//   0x4000 SW_SET  0x4080 SW_CLR  0x4100 MASK_SET  0x4180 MASK_CLR  0x4200 HW_STATE
//          (one bit per IRQ, 32 IRQs per word)
function makeAIC(m, base, size, nIrq, log) {
  const words = Math.ceil(nIrq / 32);
  const st = {
    mask: new Uint32Array(words).fill(0xFFFFFFFF),   // every IRQ masked at reset
    sw: new Uint32Array(words), hw: new Uint32Array(words),
    target: new Uint32Array(nIrq),
    ipiPending: 0, ipiMask: 3,                        // bit0 other, bit1 self
  };
  const unknown = new Map();
  function pendingHw() {
    for (let w = 0; w < words; w++) {
      const p = (st.sw[w] | st.hw[w]) & ~st.mask[w];
      if (p) return w * 32 + (31 - Math.clz32(p & -p));
    }
    return -1;
  }
  function update() { m.setIrqPin(pendingHw() >= 0 || (st.ipiPending & ~st.ipiMask) !== 0); }
  const dev = {
    name: "aic", base, size, st,
    unknown,
    raise(irq, level) {                                // device models drive HW lines
      const w = irq >> 5, b = 1 << (irq & 31);
      if (level) st.hw[w] |= b; else st.hw[w] &= ~b;
      update();
    },
    reads: 0, writes: 0,
    read(off) {
      off = Number(off); dev.reads++; dev.rh = dev.rh || new Map(); dev.rh.set(off.toString(16), (dev.rh.get(off.toString(16)) || 0) + 1);
      if (off === 0x0004) return BigInt(nIrq);
      if (off === 0x2000) return 0n;                    // WHOAMI: cpu 0
      if (off === 0x2004) {                             // EVENT (+ auto-mask)
        const ipi = st.ipiPending & ~st.ipiMask;
        if (ipi) { const which = ipi & 1 ? 1 : 2; st.ipiMask |= which; update(); return BigInt((4 << 16) | which); }
        const irq = pendingHw();
        if (irq < 0) return 0n;
        st.mask[irq >> 5] |= 1 << (irq & 31); update(); dev.ev = dev.ev || new Map(); dev.ev.set(irq, (dev.ev.get(irq) || 0) + 1);
        return BigInt((1 << 16) | irq);
      }
      if (off === 0x2024 || off === 0x2028) return BigInt(st.ipiMask);
      if (off >= 0x3000 && off < 0x3000 + 4 * nIrq) return BigInt(st.target[(off - 0x3000) >> 2]);
      const bank = (b0) => (off - b0) >> 2;
      if (off >= 0x4000 && off < 0x4000 + 4 * words) return BigInt(st.sw[bank(0x4000)] >>> 0);
      if (off >= 0x4100 && off < 0x4100 + 4 * words) return BigInt(st.mask[bank(0x4100)] >>> 0);
      if (off >= 0x4180 && off < 0x4180 + 4 * words) return BigInt(st.mask[bank(0x4180)] >>> 0);
      if (off >= 0x4200 && off < 0x4200 + 4 * words) return BigInt(st.hw[bank(0x4200)] >>> 0);
      unknown.set("r" + off.toString(16), (unknown.get("r" + off.toString(16)) || 0) + 1);
      return 0n;
    },
    write(off, val) {
      off = Number(off); dev.writes++; const v = Number(val & 0xFFFFFFFFn) >>> 0;
      dev.wh = dev.wh || new Map(); const hk = (off >> 4 << 4).toString(16); dev.wh.set(hk, (dev.wh.get(hk) || 0) + 1); if (!dev.wl) dev.wl = []; if (dev.wl.length < 4096 && (off >= 0x4000 || (off >= 0x3600 && off < 0x3700))) dev.wl.push(off.toString(16) + '=' + v.toString(16));
      if (off === 0x2008) { if (v & 0x80000000) st.ipiPending |= 2; if (v & 1) st.ipiPending |= 1; update(); return; }   // IPI_SEND (self / other: one CPU)
      if (off === 0x200C) { st.ipiPending &= ~((v & 1 ? 1 : 0) | (v & 0x80000000 ? 2 : 0)); update(); return; }
      if (off === 0x2024) { st.ipiMask |= (v & 1 ? 1 : 0) | (v & 0x80000000 ? 2 : 0); update(); return; }
      if (off === 0x2028) { st.ipiMask &= ~((v & 1 ? 1 : 0) | (v & 0x80000000 ? 2 : 0)); update(); return; }
      if (off >= 0x3000 && off < 0x3000 + 4 * nIrq) { st.target[(off - 0x3000) >> 2] = v; return; }
      const bank = (b0) => (off - b0) >> 2;
      if (off >= 0x4000 && off < 0x4000 + 4 * words) { st.sw[bank(0x4000)] |= v; update(); return; }
      if (off >= 0x4080 && off < 0x4080 + 4 * words) { st.sw[bank(0x4080)] &= ~v; update(); return; }
      if (off >= 0x4100 && off < 0x4100 + 4 * words) { st.mask[bank(0x4100)] |= v; update(); return; }
      if (off >= 0x4180 && off < 0x4180 + 4 * words) { st.mask[bank(0x4180)] &= ~v; update(); return; }
      unknown.set("w" + off.toString(16), (unknown.get("w" + off.toString(16)) || 0) + 1);
    },
    snapshot() { return { mask: st.mask.slice(), sw: st.sw.slice(), hw: st.hw.slice(), target: st.target.slice(), ipiPending: st.ipiPending, ipiMask: st.ipiMask }; },
    restore(s) { const fit = (dst, src) => dst.set(src.subarray(0, dst.length)); fit(st.mask, s.mask); fit(st.sw, s.sw); fit(st.hw, s.hw); fit(st.target, s.target); st.ipiPending = s.ipiPending; st.ipiMask = s.ipiMask; update(); },
  };
  return dev;
}

// Generic logging window: records every access to a region we have not modelled yet,
// so the kernel's own accesses tell us what the next model must implement.
// selfClear: {offset: mask} bits the hardware clears on its own once the action they start completes (soft resets,
// "go" bits); the write lands and the bits read back as 0, i.e. the action finished instantly.
function makeLogged(name, base, size, initial, selfClear) {
  const regs = new Map(Object.entries(initial || {}).map(([k, v]) => [Number(k), BigInt(v)]));
  const sc = new Map(Object.entries(selfClear || {}).map(([k, v]) => [Number(k), BigInt(v)]));
  const log = [];
  return {
    name, base, size, log, regs,
    read(off, sz) { const o = Number(off); const v = regs.get(o) || 0n; if (log.length < 4096) log.push(["r", o, sz, v]); return v; },
    write(off, val, sz) { const o = Number(off); if (log.length < 4096) log.push(["w", o, sz, val]); if (sc.has(o)) val &= ~sc.get(o); regs.set(o, val); },
    snapshot() { return { regs: [...regs], log: log.slice() }; },
    restore(s) { regs.clear(); for (const [k, v] of Object.entries(initial || {})) regs.set(Number(k), BigInt(v)); for (const [k, v] of s.regs) regs.set(k, v); log.length = 0; log.push(...s.log); },
  };
}

// PMGR (power manager). Power-state registers: software writes the TARGET state in bits 3:0
// and polls the ACTUAL state in bits 7:4 (Asahi/m1n1 pmgr documentation). The block settles
// immediately: a written value reads back with ACTUAL = TARGET. Unwritten registers read 0.
// One model spans every pmgr reg window; accesses are counted per window for diagnosis.
// Logs keep their newest entries and drop a whole block at a time (amortized O(1); shift() per entry was O(n) on
// every polled register access).
function makePmgr(name, windows, resetValues = {}) {
  const reset = new Map(Object.entries(resetValues).map(([k, v]) => [BigInt(k), BigInt(v)]));
  const regs = new Map(); const counts = new Map(); const log = [];
  const lo = windows.reduce((a, w) => w[0] < a ? w[0] : a, windows[0][0]);
  const hi = windows.reduce((a, w) => w[0] + w[1] > a ? w[0] + w[1] : a, 0n);
  const inWin = a => windows.some(([b, z]) => a >= b && a < b + z);
  return {
    name, base: lo, size: hi - lo, regs, counts, log, claims: inWin,
    read(off, sz) {
      const a = lo + BigInt(off); if (!inWin(a)) return 0n;
      if (!regs.has(a) && reset.has(a)) { const r0 = reset.get(a); counts.set(a, (counts.get(a) || 0) + 1); log.push(['r', Number(a), sz, r0]); if (log.length > 8192) log.splice(0, 4096); return r0; }
      const v = regs.get(a) || 0n;
      const r = (v & ~0xF0n) | ((v & 0xFn) << 4n);
      counts.set(a, (counts.get(a) || 0) + 1); log.push(['r', Number(a), sz, r]); if (log.length > 8192) log.splice(0, 4096);
      return r;
    },
    write(off, val, sz) {
      const a = lo + BigInt(off); if (!inWin(a)) return;
      regs.set(a, val); counts.set(a, (counts.get(a) || 0) + 1); log.push(['w', Number(a), sz, val]); if (log.length > 8192) log.splice(0, 4096);
    },
    snapshot() { return { regs: [...regs] }; },
    restore(s) { regs.clear(); for (const [k, v] of s.regs) regs.set(k, v); },
  };
}


// ---------------- ASC IOP (ANS2) with RTKit, played by the emulator (frontier 49) ----------------
// iBoot leaves the ANS IOP running (auto-boot). The emulator is the IOP: there is no firmware.
// ASC registers (mainline apple-mailbox / apple-rtkit, behaviour reference only):
//   +0x44 CPU_CONTROL (bit 4 RUN; reads as running)
//   mailbox at +0x8000: A2I_CTRL +0x110, I2A_CTRL +0x114 (bit16 FULL, bit17 EMPTY),
//   A2I_SEND0/1 +0x800/+0x808, I2A_RECV0/1 +0x830/+0x838 (reading RECV1 pops).
// RTKit management endpoint 0, type in msg bits 59:52: HELLO 1 / HELLO_REPLY 2 / STARTEP 5 /
// SET_IOP_PWR 6 / IOP_PWR_ACK 7 / EPMAP 8 / AP_PWR 0xb. The I2A-not-empty line is a level IRQ.
function makeAscIop(m, aic, base, size, irq, opts = {}) {
  const q = [];                                  // IOP -> AP messages: [msg, ep]
  const log = []; const regs = new Map();
  const appEps = opts.appEps || [0x20, 0x21];
  const st = { shook: false, pendingPwr: null };   // RTKit handshake state
  // Control-register offsets (pack data): ascwrap-v2 polls 0x810c, one generation below M1's 0x8110/0x8114.
  const A2I_CTRL = opts.a2iCtrl ?? 0x8110, I2A_CTRL = opts.i2aCtrl ?? 0x8114;
  const L = (...a) => { log.push(a); if (log.length > 8192) log.splice(0, 4096); };
  const T = (type, rest = 0n) => (BigInt(type) << 52n) | rest;
  const push = (msg, ep) => { q.push([msg, BigInt(ep)]); L('i2a', msg.toString(16), ep); aic.raise(irq, 1); };
  // In-flight replies: an IOP answers some time after the AP's send returns, never inside it (AppleSEPKeyStore arms
  // its wait after sendMessage; a reply delivered within the send is a lost wakeup). pushLater holds a frame for
  // `delay` instructions; attachDevices' run wrapper ticks the device while one is pending.
  const later = [];
  const pushLater = (msg, ep, delay = 2000) => later.push([msg, ep, Number(m.icount) + delay]);
  if (opts.helloAtReset !== false) push(T(1, (11n << 16n) | 11n), 0);       // pending HELLO (min 11, max 11)
  function ap2iop(msg, ep) {
    L('a2i', msg.toString(16), Number(ep));
    if (opts.raw) { opts.onApp(msg, ep, push, pushLater); return; }                      // SEP: not RTKit — the endpoint is byte 0 of the message itself
    if (ep !== 0n) { if (opts.onApp) opts.onApp(msg, ep, push, pushLater); return; }   // app endpoints: the node's application model, if any
    const type = Number((msg >> 52n) & 0xFFn);
    if (type === 8) {                                                         // EPMAP reply (final): handshake complete
      if ((msg >> 51n) & 1n) {
        st.shook = true;
        if (st.pendingPwr !== null) { push(T(7, st.pendingPwr), 0); st.pendingPwr = null; }   // deferred SET_IOP_PWR ack
        else if (opts.pwrAckAfterEpmap !== false) push(T(7, 0x20n), 0);                       // IOP reports power ON (H-PWRACK)
      }
    }
    else if (type === 2) {                                                    // HELLO_REPLY -> EPMAP
      let bitmap = 0n; for (const e of appEps) bitmap |= 1n << BigInt(e - 32);
      push(T(8, (1n << 51n) | (1n << 32n) | bitmap), 0);                      // base 1 (eps 32..63), LAST
    } else if (type === 6) {                                                  // IOP power state: acked at once once the
      if (st.shook) push(T(7, msg & 0xFFFFn), 0);                             // handshake is done; during it the ack waits
      else st.pendingPwr = msg & 0xFFFFn;                                     // for the final EPMAP reply (the AP's queue
    }                                                                         // runs PWR_ACK -> status 8 before EPMAP's roll call)
    else if (type === 0xb) { push(T(0xb, msg & 0xFFFFn), 0); if (opts.onApPwr) opts.onApPwr(push, pushLater); }   // AP power state ack (then the app model's first word, if any)
    else if (type === 3) push(T(4, msg & ((1n << 52n) - 1n)), 0);              // management ping -> ping ack, payload echoed (r6)
  }
  const dev = {
    name: "asc-iop", base, size, log, q, st,
    read(off) {
      off = Number(off);
      let v = 0n;
      if (off === 0x44) v = dev.cpuControl ? dev.cpuControl() : 0x10n;   // a real coprocessor behind it (build/coproc.js) reports its own state
      else if (off === A2I_CTRL) v = (1n << 17n) | ((regs.get(off) || 0n) & 1n);                        // inbox: empty (consumed at once)
      else if (off === I2A_CTRL) v = (q.length ? BigInt(Math.min(q.length, 15)) << 20n : (1n << 17n)) | ((regs.get(off) || 0n) & 1n);   // outbox: count 23:20, EMPTY 17, enable 0 (AppleA7IOP read path)
      else if (off === 0x8830) v = q.length ? q[0][0] : 0n;
      else if (off === 0x8838) { v = q.length ? (q[0][1] | (BigInt(Math.min(q.length, 15)) << 52n)) : 0n; if (q.length) { q.shift(); if (!q.length) aic.raise(irq, 0); } }   // RECV1: ep | remaining count in bits 55:52 (word-3 bits 23:20)
      else v = regs.get(off) || 0n;
      L('r', off.toString(16), v.toString(16)); return v;
    },
    write(off, val) {
      off = Number(off); L('w', off.toString(16), val.toString(16)); const was = regs.get(off) || 0n; regs.set(off, val);
      if (off === 0x44 && dev.onCpuControl) dev.onCpuControl(val, was);                      // CPU_CONTROL write (RUN = bit 4)
      if (off === I2A_CTRL && (val & 1n) && !(was & 1n) && opts.onEnable) opts.onEnable(push);   // AP starts listening (sepOS)
      if (off === 0x8808) ap2iop(regs.get(0x8800) || 0n, val);
    },
    pending() { return later.length > 0; },
    tick(ic) { for (let i = 0; i < later.length;) { if (Number(ic) >= later[i][2]) { const [msg, ep] = later.splice(i, 1)[0]; push(msg, ep); } else i++; } },
    push, pushLater,                                                    // host-side injection of an IOP -> AP message (hardware buttons, probes)
    afterRestore() { aic.raise(irq, q.length ? 1 : 0); },
    snapshot() { return { q: q.slice(), regs: [...regs], st: Object.assign({}, st), later: later.slice(), app: opts.onApp && opts.onApp.snapshot ? opts.onApp.snapshot() : null }; },
    restore(s) { if (s.app && opts.onApp && opts.onApp.restore) opts.onApp.restore(s.app); q.length = 0; q.push(...s.q); later.length = 0; if (s.later) later.push(...s.later); if (s.st) Object.assign(st, s.st); regs.clear(); for (const [k, v] of s.regs) regs.set(k, v); aic.raise(irq, q.length ? 1 : 0); },
  };
  return dev;
}

// ---------------- PMP application endpoint (behavioural) ----------------
// ApplePMP (ApplePMP-387) dispatch, from its message handler: type = bits 55:52, subtype = bits 51:48.
// Type 0 is bring-up: sub 0 READY (IOP -> AP; low word = config: bits 3:0 < 3, 7:4 < 5, 10:8 extra buffers,
// bit 11 flag), sub 1 INIT_MEMORY (AP -> IOP; bits 47:0 = buffer IOVA), sub 2 INIT_MEMORY_ACK (IOP -> AP; requires
// the READY state). ApplePMP publishes its pmp_control function only after the ack, and PMGR's power-gate path
// (function-pmp_control) sleeps until then. The model sends READY once the AP has set its power state.
function pmpApp(cfg, lg, m, replyDelay = 0) {
  const ep = BigInt(cfg.ep ?? 0x20), ready = BigInt(cfg.readyWord ?? 0);
  const fn = (msg, e, push0, pushLater) => {
    // replyDelay (buttons model on): a reply pushed inside the guest's own send is a lost wakeup (see pushLater), so defer it.
    const push = replyDelay && pushLater ? (m2, e2) => pushLater(m2, e2, replyDelay) : push0;
    lg.push(['a2i', msg.toString(16), Number(e)]);
    const type = (msg >> 52n) & 0xFn, sub = (msg >> 48n) & 0xFn;
    if (e === ep && type === 0n && sub === 1n) { writeTables(msg & 0xFFFFFFFFFFFFn); push(2n << 48n, ep); lg.push(['i2a', (2n << 48n).toString(16), Number(ep)]); }
    // type 6 = sampling of the modem's power (AppleFermiumBTM, r164): sub 0 starts it (bit 32 and a period) or stops it (all zero), sub 1 confirms (IOP -> AP, 0x9093fbc), sub 2 carries
    // a sample. Until it is confirmed the power manager (ApplePPM) keeps its lock, and CommCenter hangs in its first power budget request. No samples: the modem is silent.
    if (e === ep && type === 6n && sub === 0n) { push(0x61n << 48n, e); lg.push(['i2a', (0x61n << 48n).toString(16), Number(e)]); }
    // type 2 = command (ApplePMP 0x9095ab4): bits 51:44 cmd, 43:40 slot, 39:32 id, 31:16 / 15:0 args.
    // The kernel accepts a reply whose cmd field is cmd+1 with slot and id echoed, low 16 bits non-zero
    // (status), and for cmd 10 bits 31:16 non-zero too (0x9095b70..0x9095be0). Args are echoed, status 1.
    // Cmds 14..16 are fire-and-forget (0x90959e4: no pending slot, no wait); a reply to them panics
    // ApplePMP (_messageHandler REQUIRE _pmCommandPending[domain]), so they get none.
    const cmd = (msg >> 44n) & 0xFFn;
    if (type === 2n && !(cmd >= 14n && cmd <= 16n)) {
      let r = (msg & ~(0xFFn << 44n)) | (((cmd + 1n) & 0xFFn) << 44n);
      if ((r & 0xFFFFn) === 0n) r |= 1n;
      if (cmd === 10n && ((r >> 16n) & 0xFFFFn) === 0n) r |= 1n << 16n;
      push(r, e); lg.push(['i2a', r.toString(16), Number(e)]);
    }
  };
  // ApplePMP (0x9094b40) reads two descriptor tables the firmware leaves in the shared buffer at +0x4000:
  // 4 x 44-byte entries (name at +0, three 12-byte sub-entries at +8) then 32 x 24-byte entries at +0xb0.
  // A non-empty name counts the entry; commands address entry indexes (0x9095a10/0x9095a24 bounds), so with
  // none every command fails. Names come from the pack (cfg.tables, CHOSEN labels, not Apple data).
  function writeTables(iova) {
    const t = cfg.tables; if (!t || !m) return;
    const pa = dartPA(iova + 0x4000n); if (pa === null) { lg.push(['tables-no-dart', iova.toString(16)]); return; }
    const put = (a, str, max) => { for (let i = 0; i < max; i++) m.writePhys(a + BigInt(i), BigInt(i < str.length ? str.charCodeAt(i) : 0), 1); };
    (t.groups || []).slice(0, 4).forEach((g, i) => { const b = pa + BigInt(i * 44); put(b, g.name, 8); (g.subs || []).slice(0, 3).forEach((n, j) => put(b + 8n + BigInt(j * 12), n, 12)); });
    (t.entries || []).slice(0, 32).forEach((n, i) => put(pa + 0xb0n + BigInt(i * 24), n, 24));
    lg.push(['tables', pa.toString(16)]);
  }
  // dart-pmp (t8020 layout): SID 0 TTBR at +0x200, or +0 as in the SEP model; (PA >> 12) | valid bit 31.
  function dartPA(iova) {
    const d = m.dev && (m.dev['dart-pmp#0']); if (!d) return null;
    let ttbr = BigInt(d.regs.get(0x200) || 0n); if (!(ttbr & 0x80000000n)) ttbr = BigInt(d.regs.get(0) || 0n);
    if (!(ttbr & 0x80000000n)) return null;
    const l1 = (ttbr & 0x7ffffffn) << 12n;
    const e1 = m.readPhys(l1 + ((iova >> 25n) & 0x7ffn) * 8n, 8); if (!(e1 & 1n)) return null;
    const e2 = m.readPhys((e1 & 0xFFFFFFC000n) + ((iova >> 14n) & 0x7ffn) * 8n, 8); if (!(e2 & 1n)) return null;
    return (e2 & 0xFFFFFFC000n) | (iova & 0x3fffn);
  }
  let sent = false;
  fn.snapshot = () => ({ sent }); fn.restore = s => { sent = s.sent; };
  fn.onApPwr = (push, pushLater) => { if (sent) return; sent = true; pushLater(ready, ep, cfg.readyDelay ?? 2000000); lg.push(['i2a-later', ready.toString(16), Number(ep)]); };
  return fn;
}

// ---------------- sepOS (behavioural) ----------------
// On a cold boot this kernel never boots the SEP itself (bootSEP runs only on hibernate/sleep wake):
// iBoot has already started sepOS, and AppleSEPManager just enables the mailbox and listens.
// Messages are raw u64, not RTKit: byte0 = endpoint, byte1 = tag, byte2 = opcode, byte3 = param,
// bits 63:32 = data. Discovery (EP 0xFD, AppleSEPDiscovery::_msgReceived): opcode 0 advertise_ep
// (param = endpoint id, data = name, first character in the most significant byte; the kernel
// exposes nub "sep-endpoint,<name>"), opcode 1 advertise_ep_ools (param = id, data bytes =
// ool in min/max, out min/max pages). cfg.endpoints (pack data) lists what sepOS advertises.
// SHA-256 (FIPS 180-4), synchronous, for the SEP model's keystore codec checksum (Node and the page alike).
// P-256 (secp256r1), for the SEP model's refkeys (the kernel imports refkey "pub" as a compact P-256 key, 0x…9053888).
const P256 = { p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
  b: 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn,
  gx: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, gy: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n };
function p256mul(k, X = P256.gx, Y = P256.gy) {   // affine double-and-add; returns [x, y] or null (infinity)
  const p = P256.p, md = v => ((v % p) + p) % p;
  const inv = v => { let r = 1n, b = md(v), e = p - 2n; while (e) { if (e & 1n) r = r * b % p; b = b * b % p; e >>= 1n; } return r; };
  const add = (A, B) => {
    if (!A) return B; if (!B) return A;
    if (A[0] === B[0] && md(A[1] + B[1]) === 0n) return null;
    const l = A[0] === B[0] ? md(3n * A[0] * A[0] - 3n) * inv(2n * A[1]) % p : md(B[1] - A[1]) * inv(B[0] - A[0]) % p;
    const x = md(l * l - A[0] - B[0]); return [x, md(l * (A[0] - x) - A[1])];
  };
  let R = null, Q = [X, Y];
  for (k = ((k % P256.n) + P256.n) % P256.n; k; k >>= 1n) { if (k & 1n) R = add(R, Q); Q = add(Q, Q); }
  return R;
}
const be32 = v => { const o = new Uint8Array(32); for (let i = 31; i >= 0; i--) { o[i] = Number(v & 0xFFn); v >>= 8n; } return o; };
const fromBE = b => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
function sha256(msg) {
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const n = msg.length, tot = ((n + 9 + 63) >> 6) << 6, b = new Uint8Array(tot); b.set(msg); b[n] = 0x80;
  const dv = new DataView(b.buffer); dv.setUint32(tot - 4, (n * 8) >>> 0); dv.setUint32(tot - 8, Math.floor(n / 0x20000000));
  const w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < tot; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], c = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) >>> 0; }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), od = new DataView(out.buffer); for (let i = 0; i < 8; i++) od.setUint32(i * 4, H[i]); return out;
}

function sepOS(cfg, lg, m, pack) {
  const st = { advertised: false, rom: { status: 1, img4: null } };
  // The model's own state, for the page (HANDOFF-DEBUG-CORE §5). Only what this model actually knows: it has no keybag
  // and answers sks with framing-only echo replies, so no session is claimed as established.
  const state = { booted: false, romStatus: 1, endpoints: (cfg.endpoints || []).map(e => ({ id: e.id, name: e.name, state: 'down', requests: 0 })),
    session: { established: false, kind: 'none' }, keybag: { status: 'no-bag' }, lastSks: '' };
  const coreEvent = (k, t) => { try { if (typeof createMachine !== 'undefined' && createMachine.onEvent) createMachine.onEvent(k, t); } catch (e) {} };
  const mk = (ep, op, param, data, tag = 0) => (BigInt(data >>> 0) << 32n) | (BigInt(param & 0xFF) << 24n) | (BigInt(op & 0xFF) << 16n) | (BigInt(tag & 0xFF) << 8n) | BigInt(ep & 0xFF);
  const fourcc = n => { const t = (n + '    ').slice(0, 4); return ((t.charCodeAt(0) << 24) | (t.charCodeAt(1) << 16) | (t.charCodeAt(2) << 8) | t.charCodeAt(3)) >>> 0; };
  const L = (...e) => { lg.push(e); if (lg.length > 16384) lg.splice(0, 8192); };
  const send = (push, ep, op, param, data, tag) => { L('i2a', ep, op, param, (data >>> 0).toString(16)); push(mk(ep, op, param, data, tag), 0); };
  function advertise(push) {
    if (st.advertised) return; st.advertised = true;
    for (const e of state.endpoints) e.state = 'discovered';
    coreEvent('sep', 'sepOS advertised ' + state.endpoints.length + ' endpoints');
    for (const e of cfg.endpoints || []) {
      send(push, 0xFD, 0, e.id, fourcc(e.name));
      const o = e.ools || [0, 0, 0, 0];
      send(push, 0xFD, 1, e.id, (o[0] & 0xFF) | ((o[1] & 0xFF) << 8) | ((o[2] & 0xFF) << 16) | ((o[3] & 0xFF) << 24));
    }
  }
  // SEPROM bootstrap (EP 0xFF, AppleSEPBooter / _bootAction 0x…8c0e690): every AP request opcode N is answered with
  // opcode N + 100 (101 ping, 102 status, 103/104 nonce data, 105 Tz0 accepted, 106 IMG4 accepted, 107 SEPART
  // accepted, 108 resumed); 202/255 = ROM panic. Opcode 6 (boot IMG4) carries the image's physical page number in
  // bits 63:32: the ROM model reads the IMG4 from memory and verifies it — IM4M signed by the model's signing root
  // (the same root tools/author_sepimg4.py issues with), ECID = /chosen unique-chip-id, sepi DGST = SHA-384(IM4P).
  function der(b, o) {   // -> { tag bytes, start of content, end }
    let p = o, t0 = b[p++]; if ((t0 & 0x1f) === 0x1f) while (b[p++] & 0x80);
    let len = b[p++]; if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = len * 256 + b[p++]; }
    return { tag: t0, c: p, end: p + len };
  }
  function verifyImg4(img) {
    let crypto; try { crypto = require('crypto'); } catch (e) { return 'unverifiable (no crypto)'; }
    const top = der(img, 0); let p = top.c;
    const ia5 = der(img, p); if (String.fromCharCode(...img.subarray(ia5.c, ia5.end)) !== 'IMG4') return 'not IMG4';
    const im4p = der(img, ia5.end), ctx = der(img, im4p.end); if (ctx.tag !== 0xa0) return 'no IM4M';
    const im4m = der(img, ctx.c); let q = im4m.c;
    q = der(img, q).end; q = der(img, q).end;                    // "IM4M", version
    const manb = der(img, q), sig = der(img, manb.end);
    const manbBytes = img.subarray(q, manb.end), sigBytes = img.subarray(sig.c, sig.end);
    const ecidHex = ((pack.chosenEnv || []).find(e => e.name === 'unique-chip-id') || {}).hex || '';
    const ecidBE = Buffer.from(ecidHex, 'hex').reverse();
    const root = crypto.createHash('sha384').update(Buffer.concat([Buffer.from('krnl11 model signing root: '), ecidBE])).digest();
    const mac = crypto.createHmac('sha384', root).update(manbBytes).digest();
    if (!mac.equals(Buffer.from(sigBytes))) return 'bad IM4M signature';
    const dg = crypto.createHash('sha384').update(img.subarray(im4p.c - (im4p.c - im4p.c), im4p.end)).digest();
    const want = crypto.createHash('sha384').update(img.subarray(ia5.end, im4p.end)).digest();
    if (Buffer.from(manbBytes).indexOf(want) < 0) return 'sepi DGST mismatch';
    if (Buffer.from(manbBytes).indexOf(Buffer.from(ecidBE.subarray(ecidBE.findIndex(x => x)))) < 0) return 'ECID mismatch';
    return 'ok';
  }
  function readImg4(pa) {
    const hdr = new Uint8Array(8); for (let i = 0; i < 8; i++) hdr[i] = Number(m.readPhys(pa + BigInt(i), 1));
    const t = der(hdr, 0), n = t.end; if (hdr[0] !== 0x30 || n > 0x2000000) return null;
    const out = new Uint8Array(n); for (let i = 0; i < n; i += 8) { const v = m.readPhys(pa + BigInt(i), 8); for (let k = 0; k < 8 && i + k < n; k++) out[i + k] = Number((v >> BigInt(8 * k)) & 0xFFn); }
    return out;
  }
  function rom(op, param, data, tag, push) {
    const reply = (rop, rdata = 0, rparam = 0) => send(push, 0xFF, rop, rparam, rdata, tag);
    if (op === 1) return reply(101);
    if (op === 2) return reply(102, st.rom.status);
    if (op === 6) {
      // data = the image's page in the SEP's (DART) address space; the DART maps it onto the SEPFW region the kernel
      // copied the image into (/chosen/memory-map/SEPFW), so the model reads it there (DART walk not modelled).
      const iova = BigInt(data >>> 0) << 12n, pa = m.sepfwRegion ? m.sepfwRegion.addr : iova, img = readImg4(pa);
      const v = img ? verifyImg4(img) : 'unreadable';
      L('rom-img4', 'iova 0x' + iova.toString(16), 'pa 0x' + pa.toString(16), img ? img.length : 0, v); st.rom.img4 = { pa, size: img ? img.length : 0, verdict: v };
      if (v === 'ok' || v.startsWith('unverifiable')) { st.rom.status = 3; state.romStatus = 3; coreEvent('sep', 'SEP ROM accepted IMG4 (' + v + ')'); return reply(106); }
      return reply(202);
    }
    if (op === 5) { st.rom.status = 2; state.romStatus = 2; L('rom-tz0', param, data.toString(16)); return reply(105); }   // Tz0 configured
    if (op >= 3 && op <= 8) return reply(op + 100);
    L('rom-unknown-op', op);
  }
  // Control endpoint (EP 0, AppleSEPControl): a tagged request is answered by one frame with the same tag; the
  // kernel copies the reply over its request (0x…8c0d01c) and reads byte 3 as the status (0 = success) and the
  // data word as the result. Ops 2/3 = OOL in/out address, 4/5 = OOL in/out size (param = endpoint, data =
  // address page / bytes), 20 = get security mode. The per-endpoint buffers are kept as sepOS state.
  st.ool = {};
  function control(op, param, data, tag, push) {
    let res = 0;
    if (op >= 2 && op <= 5) { const o = st.ool[param] || (st.ool[param] = {}); o[['inAddr', 'outAddr', 'inSize', 'outSize'][op - 2]] = data; }
    else if (op === 20) res = (cfg.securityMode ?? 1) & 0xFF;
    else L('ctl-op', op, param, data.toString(16));
    send(push, 0, op, 0, res, tag);
  }
  // SEP DART (dart-sep, t8020 layout): register 0x200 holds the SID 0 page-table base ((PA >> 12) | valid bit 31). Until r149 the CPU core
  // miscomputed the driver's register offsets and the base arrived at +0; the JS core was not corrected, so +0 stays as the second choice;
  // two levels, 16 KiB pages: L1 index = iova[35:25], L2 index = iova[24:14], entry PA = entry & ~0x3fff (bit 0 valid).
  function dartPA(iova) {
    const dart = m.dev && m.dev['dart-sep#0']; if (!dart) return null;
    let ttbr = BigInt(dart.regs.get(0x200) || 0n); if (!(ttbr & 0x80000000n)) ttbr = BigInt(dart.regs.get(0) || 0n);
    if (!(ttbr & 0x80000000n)) return null;
    iova = BigInt(iova); const l1 = (ttbr & 0x7ffffffn) << 12n;
    const e1 = m.readPhys(l1 + ((iova >> 25n) & 0x7ffn) * 8n, 8); if (!(e1 & 1n)) return null;
    const e2 = m.readPhys((e1 & 0xFFFFFFC000n) + ((iova >> 14n) & 0x7ffn) * 8n, 8); if (!(e2 & 1n)) return null;
    return (e2 & 0xFFFFFFC000n) | (iova & 0x3fffn);
  }
  const oolPA = (ep, which) => { const o = st.ool[ep] || {}; const pg = o[which]; return pg === undefined ? null : dartPA(BigInt(pg) << 12n); };
  // sks (EP 8, AppleSEPKeyStore): the request record is in the endpoint's OOL in-buffer (AP -> SEP), the response goes
  // to its OOL out-buffer. Wire codec (r41, kernel 0x…907b548): [u32 0x50][80-byte header][u32 status][u64][u32 len +
  // data, 4-aligned]. Header[0:16] = SHA-256(hdr[16:40] fields | hdr[40:72] (v1) | item stream)[0:16] (0x…907ca34).
  const rdBytes = (pa, n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Number(m.readPhys(pa + BigInt(i), 1)); return b; };
  const wrBytes = (pa, b) => { for (let i = 0; i < b.length; i++) m.writePhys(pa + BigInt(i), BigInt(b[i]), 1); };
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  function sksDecode(b) {      // request stream -> { hdr, status, u64, buf } (null if malformed)
    if (b.length < 88 || u32(b, 0) !== 0x50) return null;
    const hdr = b.slice(4, 84), status = u32(b, 84); if (status) return { hdr, status };
    if (b.length < 100) return null;
    const lo = BigInt(u32(b, 88)), hi = BigInt(u32(b, 92)), len = u32(b, 96);
    return { hdr, status, u64: lo | (hi << 32n), buf: b.slice(100, 100 + len) };
  }
  // u64 === null: the reply has no u64 item — the refkey codec (0x…907ba00) replies [status][u32 len + data] only.
  function sksEncode(hdrIn, status, u64, buf) {   // reply stream, checksum recomputed over the reply's own items
    buf = buf || new Uint8Array(0); const pad = (buf.length + 3) & ~3, u8 = u64 === null ? 0 : 8;
    const out = new Uint8Array(4 + 80 + 4 + (status ? 0 : u8 + 4 + pad)), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x50, true); out.set(hdrIn.subarray(0, 80), 4); dv.setUint32(84, status >>> 0, true);
    if (!status) { if (u8) dv.setBigUint64(88, BigInt.asUintN(64, BigInt(u64)), true); dv.setUint32(88 + u8, buf.length, true); out.set(buf, 92 + u8); }
    const h = out.subarray(4, 84), ver = u32(h, 16);
    const msg = new Uint8Array(24 + (ver === 2 ? 40 : 32) + (out.length - 84));
    msg.set(h.subarray(16, 40), 0); msg.set(h.subarray(40, 40 + (ver === 2 ? 40 : 32)), 24); msg.set(out.subarray(84), 24 + (ver === 2 ? 40 : 32));
    h.set(sha256(msg).subarray(0, 16), 0);
    return out;
  }
  // Reply stream from raw items after the header: [u32 0x50][hdr][tail], checksum recomputed. tail = [u32 status]
  // followed by the op's own items, e.g. load bag (r49) [status 0][u32 handle], set system bag (r50) [status 0].
  function sksEncodeRaw(hdrIn, tail) {
    const out = new Uint8Array(4 + 80 + tail.length), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x50, true); out.set(hdrIn.subarray(0, 80), 4); out.set(tail, 84);
    const h = out.subarray(4, 84), ver = u32(h, 16), hl = ver === 2 ? 40 : 32;
    const msg = new Uint8Array(24 + hl + tail.length);
    msg.set(h.subarray(16, 40), 0); msg.set(h.subarray(40, 40 + hl), 24); msg.set(tail, 24 + hl);
    h.set(sha256(msg).subarray(0, 16), 0);
    return out;
  }
  const le32 = (...v) => { const b = new Uint8Array(4 * v.length), d = new DataView(b.buffer); v.forEach((x, i) => d.setUint32(4 * i, x >>> 0, true)); return b; };
  const sksEncodeU32 = (hdrIn, v) => sksEncodeRaw(hdrIn, le32(0, v));
  // ---- the keystore's own state: a model device key (ours, derived from a fixed label — never an Apple secret) ----
  // Refkeys are created here and wrapped under it, so a refkey made in one boot opens in the next.
  const te = s => new TextEncoder().encode(s), cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
  const DEVKEY = sha256(te('krnl11 sepOS model device key v1'));
  let rkCounter = 0;
  const kdf = (...parts) => sha256(cat(DEVKEY, ...parts));
  function derLen(n) { return n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xFF]; }
  function derTLV(tag, body) { return cat(new Uint8Array([tag, ...derLen(body.length)]), body); }
  function derInt(v) { const b = []; do { b.unshift(v & 0xFF); v = Math.floor(v / 256); } while (v); if (b[0] & 0x80) b.unshift(0); return derTLV(0x02, new Uint8Array(b)); }
  function derSet(pairs) {   // a DER "dictionary": SET OF SEQUENCE { UTF8String key, value }, sorted as DER requires
    const els = pairs.map(([k, v]) => derTLV(0x30, cat(derTLV(0x0C, te(k)), v)));
    els.sort((x, y) => { for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; });
    return derTLV(0x31, cat(...els));
  }
  function derDict(b) {      // inverse for requests: { key: number | string | Uint8Array } (null if malformed)
    const rd = (o) => { const t = b[o]; let l = b[o + 1], h = 2; if (l & 0x80) { const n = l & 0x7F; l = 0; for (let i = 0; i < n; i++) l = l * 256 + b[o + 2 + i]; h = 2 + n; } return { t, s: o + h, e: o + h + l }; };
    if (!b || b.length < 2 || b[0] !== 0x31) return null;
    const top = rd(0), out = {}; let o = top.s;
    while (o < top.e) {
      const sq = rd(o); if (sq.t !== 0x30) return null;
      const k = rd(sq.s), v = rd(k.e), key = new TextDecoder().decode(b.subarray(k.s, k.e)), raw = b.subarray(v.s, v.e);
      (out.$ || (out.$ = {}))[key] = b.slice(k.e, v.e);      // the value as sent, tag included
      out[key] = v.t === 0x02 ? raw.reduce((n, x) => n * 256 + x, 0) : v.t === 0x0C ? new TextDecoder().decode(raw) : raw.slice();
      o = sq.e;
    }
    return out;
  }
  function refkeyCreate(bc, kt, ed) {
    const n = rkCounter++, id = kdf(te('rk'), new Uint8Array([n & 0xFF, n >> 8])).subarray(0, 16);
    const key = kdf(te('key'), id), nonce = kdf(te('nonce'), id).subarray(0, 16), ks = kdf(te('wrap'), nonce);
    const ct = key.map((x, i) => x ^ ks[i]), mac = kdf(te('mac'), nonce, ct).subarray(0, 16);
    // The refkey's P-256 keypair: private scalar from the device key (it never leaves the model); "pub" is the x
    // coordinate. Compact form: the scalar is negated when needed so the point's y is the smaller root (y <= p - y).
    let d = fromBE(kdf(te('ec'), id)) % (P256.n - 1n) + 1n, Q = p256mul(d);
    if (Q[1] > P256.p - Q[1]) { d = P256.n - d; Q = [Q[0], P256.p - Q[1]]; }
    state.refkeys = (state.refkeys || 0) + 1;
    // "rk" is the refkey's public half, itself a dictionary: get-pub (0x…9053888) looks up "pub" and "kt" inside it.
    const pubHalf = derSet([['kt', derInt(kt)], ['kid', derTLV(0x04, id)], ['pub', derTLV(0x04, be32(Q[0]))]]);
    // "ed" is the caller's external data (r151): setoken stores the key's access rules in it and reads them back as a dictionary, so it is returned as sent.
    // The model's own sealed scalar goes under a name of its own, "krnl".
    return derSet([['bc', derInt(bc)], ['kt', derInt(kt)], ['rk', pubHalf], ...(ed ? [['ed', ed]] : []), ['krnl', derTLV(0x04, cat(nonce, ct, mac))]]);
  }
  // The other refkey operations (r151; names from libaks' request table in setoken): a request carries the refkey under "rk", the caller's credential context
  // under "acmh" and the operation under "o". -> [status, bytes]. Private scalars are derived again from the refkey, after its seal is checked.
  const RK_REFUSED = 0xe00002e2, RK_BAD = 0xe00002bc, RK_UNSUPPORTED = 0xe00002c7;
  const modN = v => ((v % P256.n) + P256.n) % P256.n, invN = v => { let q = 1n, b = modN(v), e = P256.n - 2n; while (e) { if (e & 1n) q = q * b % P256.n; b = b * b % P256.n; e >>= 1n; } return q; };
  function refkeyScalar(rk) {
    const pub = rk && rk.rk instanceof Uint8Array ? derDict(rk.$.rk) : null, k = rk && rk.krnl; if (!pub || !(pub.kid instanceof Uint8Array) || !(k instanceof Uint8Array) || k.length !== 64) return null;
    const nonce = k.subarray(0, 16), ct = k.subarray(16, 48), mac = kdf(te('mac'), nonce, ct), ks = kdf(te('wrap'), nonce), key = kdf(te('key'), pub.kid);
    if (!k.subarray(48).every((x, i) => x === mac[i]) || !ct.every((x, i) => (x ^ ks[i]) === key[i])) return null;      // not a refkey this model made
    const d = fromBE(kdf(te('ec'), pub.kid)) % (P256.n - 1n) + 1n, Q = p256mul(d);
    return { d: Q[1] > P256.p - Q[1] ? P256.n - d : d, x: be32(Q[0]), pub: pub.pub };
  }
  function refkeyPoint(b) {   // a peer's public key: 04 x y, or the compact form (x; y is the smaller root)
    const p = P256.p, sq = x => (((x * x + p - 3n) % p) * x + P256.b) % p;
    if (b.length === 65 && b[0] === 4) { const x = fromBE(b.subarray(1, 33)), y = fromBE(b.subarray(33)); return x < p && y < p && y * y % p === sq(x) ? [x, y] : null; }
    if (b.length !== 32) return null;
    const x = fromBE(b); if (x >= p) return null; let y = 1n, a = sq(x), e = (p + 1n) / 4n; while (e) { if (e & 1n) y = y * a % p; a = a * a % p; e >>= 1n; }
    return y * y % p === sq(x) ? [x, y > p - y ? p - y : y] : null;
  }
  function refkeyOp(q) {
    const rk = q.rk instanceof Uint8Array ? derDict(q.$.rk) : null, key = refkeyScalar(rk), none = new Uint8Array(0); if (!key) return [RK_BAD, none];
    const ed = rk.$.ed && rk.$.ed[0] === 0x31 ? derDict(rk.$.ed) : null, acl = ed && ed.$ && ed.$.acl && ed.$.acl[0] === 0x31 ? derDict(ed.$.acl) : null;
    if (acl) { const v = acl.$ && acl.$[q.o]; if (!v || v.length !== 3 || v[0] !== 1 || !v[2]) return [RK_REFUSED, none]; }   // the key's own rules: only a constant TRUE can be met here
    if (q.o === 'odel') return [0, none];
    if (rk.kt !== 4) return [RK_UNSUPPORTED, none];                                          // type 4 = P-256
    if (q.o === 'osgn' && q.d instanceof Uint8Array && q.d.length === 32) {                  // ECDSA over the caller's digest "d", DER as the callers expect; the nonce is derived, never repeated for another digest
      const z = fromBE(q.d); for (let i = 0; ; i++) {
        const k = fromBE(kdf(te('k'), be32(key.d), q.d, new Uint8Array([i]))) % P256.n, R = k ? p256mul(k) : null, rr = R ? modN(R[0]) : 0n, ss = rr ? modN(invN(k) * (z + rr * key.d)) : 0n;
        if (!ss) continue;
        const int = v => { let b = be32(v), n = 0; while (n < 31 && !b[n]) n++; b = b.subarray(n); return derTLV(2, b[0] & 0x80 ? cat(new Uint8Array(1), b) : b); };
        return [0, derTLV(0x30, cat(int(rr), int(ss)))];
      }
    }
    const other = Object.keys(q).filter(k => !['$', 'o', 'rk', 'acmh', 'pub'].includes(k));
    if (q.o === 'ock' && q.pub instanceof Uint8Array && !other.length) { const P = refkeyPoint(q.pub), S = P && p256mul(key.d, P[0], P[1]); return S ? [0, be32(S[0])] : [RK_BAD, none]; }   // ECDH: the shared x
    return [RK_UNSUPPORTED, none];                                                             // attestation needs Apple's keys, so it is refused
  }
  // Class key wrap (r151): 32 bytes in, 40 out as AES key wrap would give: an 8-byte tag over the key and its class, then the key under a stream made from that tag.
  function classWrap(cls, key) {
    const tag = kdf(te('cw'), le32(cls), key).subarray(0, 8), out = new Uint8Array(8 + key.length); out.set(tag);
    for (let i = 0; i < key.length; i++) { if (!(i & 31)) classWrap.ks = kdf(te('cws'), le32(cls, i), tag); out[8 + i] = key[i] ^ classWrap.ks[i & 31]; } return out;
  }
  function classUnwrap(cls, w) {
    if (w.length < 9) return null; const tag = w.subarray(0, 8), key = new Uint8Array(w.length - 8);
    for (let i = 0; i < key.length; i++) { if (!(i & 31)) classUnwrap.ks = kdf(te('cws'), le32(cls, i), tag); key[i] = w[8 + i] ^ classUnwrap.ks[i & 31]; }
    return kdf(te('cw'), le32(cls), key).subarray(0, 8).every((x, i) => x === tag[i]) ? key : null;
  }
  // Lock state (r145). The model's phone has no passcode, as after an erase, so nothing was ever locked: bit 0 locked, bit 1 no passcode, bit 2 unlocked since
  // boot (iOS: MKBDeviceUnlockedSinceBoot reads bit 2 of AppleSEPKeyStore selector 7). Device state (selector 17, decoder _decode_extended_state in MobileKeyBag):
  // DER numbers ss = the same bits, sls = lock state (3 = no passcode set), sb backoff, sfa failed attempts, sgs / sas / sgpe / srcd / sr = 0.
  const LOCK_STATE = 2 | 4;
  const deviceState = () => derSet([['ss', LOCK_STATE], ['sls', 3], ['sb', 0], ['sfa', 0], ['sgs', 0], ['sas', 0], ['sgpe', 0], ['srcd', 0], ['sr', 0]].map(([k, v]) => [k, derInt(v)]));
  const sksData = (hdrIn, b) => sksEncodeRaw(hdrIn, cat(le32(0, b.length), b, new Uint8Array(-b.length & 3)));   // [status 0][u32 len + data, 4-aligned]
  function sks(op, param, data, tag, push) {
    const pa = oolPA(8, 'inAddr'); const words = [];
    if (pa) for (let i = 0n; i < 0x180n; i += 4n) words.push(m.readPhys(pa + i, 4).toString(16));
    L('sks', op, param, data.toString(16), tag, pa ? pa.toString(16) : '-', words.join(' '));
    const ep = state.endpoints.find(x => x.id === 8); if (ep) { ep.requests++; if (ep.state !== 'active') { ep.state = 'active'; coreEvent('sep', 'first keystore (sks) request'); } }
    const reqLen = (data >>> 16) & 0xFFFF, req = pa && reqLen ? sksDecode(rdBytes(pa, reqLen)) : null, outPa = oolPA(8, 'outAddr');
    // The command is the frame's tag byte (cmd sender 0x…9069b00..: blraa(transport, cmd, ctx) — r51); the frame's op
    // byte is only the request sequence number. Replies echo op and set tag bit 7.
    // cmd 77 (negotiate, 0x…905edcc): the model's keystore protocol version is 1. Unknown cmds: framing-only reply (r38).
    if (tag === 77 && req && outPa) {
      const rep = sksEncode(req.hdr, 0, 1n, null); wrBytes(outPa, rep);
      L('sks-reply', tag, 'status 0', 'version 1', rep.length);
      state.lastSks = 'cmd 77 negotiate -> version 1'; state.session.kind = 'sks v1';
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 34 (refkey, r43): item [u32 handle][u32 cmd][u32 len][DER {bc, kt, o}]; o = "oc" creates a refkey.
    const raw = pa && reqLen ? rdBytes(pa, reqLen) : null;
    if (tag === 34 && raw && outPa && raw.length >= 108 && u32(raw, 84) === 0) {
      const dlen = u32(raw, 104), dict = dlen <= raw.length - 108 ? derDict(raw.subarray(108, 108 + dlen)) : null;
      if (dict && dict.o === 'oc') {
        const rk = refkeyCreate(dict.bc ?? 0, dict.kt ?? 0, dict.$.ed);
        const rep = sksEncode(raw.subarray(4, 84), 0, null, rk); wrBytes(outPa, rep);
        L('sks-reply', tag, 'status 0', 'refkey', rk.length);
        state.lastSks = 'cmd 34 refkey create (bc ' + dict.bc + ', kt ' + dict.kt + ') -> ' + rk.length + '-byte refkey';
        send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
      }
      if (dict) {
        const [status, b] = refkeyOp(dict), rep = status ? sksEncode(raw.subarray(4, 84), status, null, null) : sksEncode(raw.subarray(4, 84), 0, null, b); wrBytes(outPa, rep);
        L('sks-reply', tag, 'status ' + status.toString(16), 'refkey ' + dict.o, b.length);
        state.lastSks = 'cmd 34 refkey ' + dict.o + ' -> ' + (status ? 'refused' : b.length + ' bytes');
        send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
      }
    }
    // cmd 8 (wrap a key under a class key, r151; codec 0x…90709f8): [0][u64 client][u32 bag][u32 class][u32 len + key][u32] -> [0][u32 len + wrapped][u32 class].
    // cmd 9 (unwrap; codec 0x…9070c80), layout 1: [1][u64 client][u32 bag][u32 len + wrapped][u32 class][u32 len + data][u32] -> [1][u32 len + key][u32 len 0][u32 class];
    // layout 0 (also cmd 69, sender 0x…906eb64): [0][u64][u32 bag][u32 class][u32 len + wrapped][u32] -> [0][u32 len + key][u32 len 0][u32 class]. No passcode, so every class key is available.
    if ((tag === 8 || tag === 9 || tag === 69) && raw && outPa && raw.length >= 112) {
      const lay = u32(raw, 84), at = tag === 9 && lay === 1 ? 100 : 104, len = u32(raw, at), d = raw.slice(at + 4, at + 4 + len), after = at + 4 + ((len + 3) & ~3);
      const cls = at === 104 ? u32(raw, 100) : after + 4 <= raw.length ? u32(raw, after) : 0, known = lay === 0 || (tag === 9 && lay === 1);
      const out = !known || d.length !== len || !len ? null : tag === 8 ? classWrap(cls, d) : classUnwrap(cls, d);
      const item = b => cat(le32(b.length), b, new Uint8Array(-b.length & 3));
      const rep = out ? sksEncodeRaw(raw.subarray(4, 84), cat(le32(lay), item(out), tag === 8 ? new Uint8Array(0) : le32(0), le32(cls))) : sksEncode(raw.subarray(4, 84), RK_BAD, null, null); wrBytes(outPa, rep);
      L('sks-reply', tag, out ? 'status 0' : 'refused', (tag === 8 ? 'wrap' : 'unwrap') + ' layout ' + lay + ' class ' + cls + ' ' + len + ' -> ' + (out ? out.length : 0));
      state.lastSks = (tag === 8 ? 'cmd 8 wrap' : 'cmd ' + tag + ' unwrap') + ' key, class ' + cls + (out ? '' : ' -> refused');
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 3 (load bag, kernel AppleSEPKeyStore sel 6, r48): item [u64 client][u32 len][bag]. The bag is one this model
    // made (tools/author_keybag.py --bag: DER {v, uuid, mac}, mac = kdf("bag", uuid)[0:16]); anything else is refused
    // with kIOReturnBadArgument, as before. Accepted -> reply [status 0][u32 handle] and nothing else: this op's
    // decoder (0x…906fdbc) reads one u32 item (ctx+108) and fails unless the stream ends there (r49).
    if (tag === 3 && req && !req.status && outPa) {
      const d = derDict(req.buf), mac = d && d.uuid instanceof Uint8Array ? kdf(te('bag'), d.uuid).subarray(0, 16) : null;
      const ok = !!(mac && d.v === 1 && d.mac instanceof Uint8Array && d.mac.length === 16 && d.mac.every((x, i) => x === mac[i]));
      state.bags = state.bags || [];
      const handle = ok ? state.bags.push({ uuid: Array.from(d.uuid, x => x.toString(16).padStart(2, '0')).join('') }) : -1;   // handles start at 1: sel 5 refuses < 1 (r50)
      const rep = ok ? sksEncodeU32(req.hdr, handle) : sksEncode(req.hdr, 0xe00002bc, null, null); wrBytes(outPa, rep);
      L('sks-reply', tag, ok ? 'status 0 bag handle ' + handle : 'status e00002bc (not a bag this model made)', rep.length);
      state.lastSks = 'cmd 3 load bag -> ' + (ok ? 'handle ' + handle : 'refused');
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 13 (set special bag, r51): [status][u64 client][u32 handle][u32 slot][u32 len 0]. Slot 0 is the system bag
    // ("set handle 1 as special bag 0"). The model keeps the bag in that slot; reply [status 0]. Unknown handle -> error.
    if (tag === 13 && raw && outPa && raw.length >= 104 && u32(raw, 84) === 0) {
      const h = u32(raw, 96), slot = u32(raw, 100), bag = h >= 1 ? (state.bags || [])[h - 1] : null;
      if (bag) { state.special = state.special || {}; state.special[slot] = bag; if (slot === 0) state.keybag = { status: 'system bag loaded', uuid: bag.uuid }; }
      const rep = bag ? sksEncodeRaw(raw.subarray(4, 84), le32(0)) : sksEncode(raw.subarray(4, 84), 0xe00002bc, null, null); wrBytes(outPa, rep);
      L('sks-reply', tag, bag ? 'status 0 special bag ' + slot + ' = handle ' + h : 'status e00002bc (no such bag ' + h + ')', rep.length);
      state.lastSks = 'cmd 13 set special bag ' + slot + ' -> ' + (bag ? 'handle ' + h : 'refused');
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 5 (unload bag, r51): [status][u64 client][u32 handle]; no outputs. Frees the handle (a special-bag slot keeps
    // its bag). Unknown handle -> error.
    if (tag === 5 && raw && outPa && raw.length >= 100 && u32(raw, 84) === 0) {
      const h = u32(raw, 96), ok = h >= 1 && !!(state.bags || [])[h - 1];
      if (ok) state.bags[h - 1] = null;
      const rep = ok ? sksEncodeRaw(raw.subarray(4, 84), le32(0)) : sksEncode(raw.subarray(4, 84), 0xe00002bc, null, null); wrBytes(outPa, rep);
      L('sks-reply', tag, ok ? 'status 0 unloaded handle ' + h : 'status e00002bc (no such bag ' + h + ')', rep.length);
      state.lastSks = 'cmd 5 unload bag ' + h + (ok ? '' : ' -> refused');
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 4 (get lock state, r51 / r145; AppleSEPKeyStore selector 7, consumer 0x…9056e7c): outputs u32 lock state (+116) and u64 event flags (+120): bit 0 arms a lock
    // timer, bits 1/2 notify for a bag. The model has no lock timers or pending notifications: flags 0.
    if (tag === 4 && raw && outPa && raw.length >= 88 && u32(raw, 84) === 0) {
      const rep = sksEncodeRaw(raw.subarray(4, 84), le32(0, LOCK_STATE, 0, 0)); wrBytes(outPa, rep);   // status, u32 state, u64 0
      L('sks-reply', tag, 'status 0 lock state ' + LOCK_STATE + ', no events', rep.length);
      state.lastSks = 'cmd 4 lock state -> no passcode, unlocked since boot';
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 27 (fetch event, r52; sender 0x…906c0f0, caller 0x…9060e20 feeds the same consumer 0x…9056e7c): input u64;
    // outputs u64 flags (+96), u64 (+104), u32 bag (+112; the caller presets -1 = none). No events: 0, 0, -1.
    if (tag === 27 && raw && outPa && raw.length >= 96) {
      const rep = sksEncodeRaw(raw.subarray(4, 84), le32(0, 0, 0, 0, 0, 0xffffffff)); wrBytes(outPa, rep);   // status, u64 0, u64 0, u32 -1
      L('sks-reply', tag, 'status 0 no event', rep.length);
      state.lastSks = 'cmd 27 fetch event -> none';
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 25 (device state, r57 / r145; sender 0x…906be18, AppleSEPKeyStore selector 17): inputs u64 client (+88), u32 bag, u32; output data (+104 pointer /
    // +112 length). cmd 35 (configuration, r145; sender 0x…906cb98, selector 31): inputs u64 client, u32 bag; output data: a dictionary with nothing set.
    if ((tag === 25 || tag === 35) && raw && outPa && raw.length >= 88) {
      const b = tag === 25 ? deviceState() : derSet([]), rep = sksData(raw.subarray(4, 84), b); wrBytes(outPa, rep);
      L('sks-reply', tag, tag === 25 ? 'status 0 device state' : 'status 0 empty configuration', rep.length);
      state.lastSks = tag === 25 ? 'cmd 25 device state -> no passcode' : 'cmd 35 configuration -> empty';
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    // cmd 63 (r79; AppleSEPKeyStore selector 101, entitlement com.apple.keystore.absinthe; codec 0x…90793a4):
    // request [status][u64 +88][u32 +96][u32 len + data][u32 len + data]; reply [status][u32 len + data] (+136/+144).
    // Unanswered, the kernel reported "operation failed (sel: 101 ret: e00002e2)". The model signs the two inputs
    // with its own device key (never an Apple secret): 32 bytes = kdf("absinthe", u64, u32, data0, data1).
    if (tag === 63 && raw && outPa && raw.length >= 104 && u32(raw, 84) === 0) {
      const l0 = u32(raw, 100), d0 = raw.subarray(104, 104 + l0), o1 = 104 + ((l0 + 3) & ~3);
      const l1 = raw.length >= o1 + 4 ? u32(raw, o1) : 0, d1 = raw.subarray(o1 + 4, o1 + 4 + l1);
      const sig = kdf(te('absinthe'), raw.subarray(88, 100), d0, d1);
      const rep = sksEncodeRaw(raw.subarray(4, 84), cat(le32(0, sig.length), sig)); wrBytes(outPa, rep);
      L('sks-reply', tag, 'status 0 absinthe ' + sig.length, rep.length);
      state.lastSks = 'cmd 63 absinthe sign (' + l0 + '+' + l1 + ' bytes) -> 32';
      send(push, 8, op, 0, rep.length << 16, tag | 0x80); return;
    }
    state.session.kind = state.session.kind === 'none' ? 'sks (framing-only replies)' : state.session.kind; state.lastSks = 'op ' + op + ' tag ' + tag + ': framing-only reply, no payload';
    const rlen = st.sksReplyLen ?? 0; send(push, 8, op, 0, rlen << 16, tag | 0x80);   // sks rx (0x…905ec24): tag bit 7 = reply to request <tag>; 3/6/7 = notifications
  }
  // Credential manager, endpoint "scrd" = 10 (r150; kernel AppleCredentialManager, sendSEPCommand 0x…920ad18, handleSEPMessage 0x…920c338; commands from SharedUtils'
  // LibCall_ACM*). Message: [endpoint][request][u16 length][u32 info], reply the same with the error in the last word and the data in the out buffer. Request 4 (a user
  // client's command) is answered with an 8-byte header first {u8 version 1, u8 pending double-click ack 0, u16 header size, u32 0}. A command is
  // {"SCRD", u8 command, 3 bytes, data}. The model keeps contexts, their credentials and data; it has no passcode or biometry, so nothing here verifies a policy.
  // A command it does not implement returns -3, the library's own error for that (LibCall_ACMContextCreate falls back to the older command on it).
  const scrdEp = () => state.endpoints.find(e => e.name === 'scrd');
  const ACM_BAD = -3, hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  function acm(cmd, d) {      // -> [error, reply bytes]
    const A = st.acm || (st.acm = { next: 1, ctx: {}, env: {} }), none = new Uint8Array(0), has = d.length >= 16, key = has ? hex(d.subarray(0, 16)) : '', c = has ? A.ctx[key] : null;
    const u32s = (...v) => le32(...v);
    switch (cmd) {
      case 0x0A: return [0, none];                                                      // set log level
      case 0x1D: case 0x2F: case 0x1C: return [0, none];                                // ping, ping, double click seen
      case 0x01: case 0x24: {                                                           // create context: handle, log level, tracking number (0x24 only)
        const n = A.next++, h = kdf(te('acm'), le32(n)).slice(0, 16); A.ctx[hex(h)] = { n, creds: [], data: {} };
        return [0, cmd === 1 ? cat(h, new Uint8Array(1)) : cat(h, new Uint8Array(1), u32s(n))]; }
      case 0x12: case 0x25: return has ? [0, cat(u32s(c ? 1 : 0), new Uint8Array(1), cmd === 0x25 ? u32s(c ? c.n : 0) : none)] : [ACM_BAD, none];   // is this handle valid
      case 0x13: if (!c) return [ACM_BAD, none]; c.exported = true; return [0, none];   // the handle may be given to another process
      case 0x20: {                                                                      // check an access rule {handle, length, DER rule, length, operation, u8 preflight, u32, parameters}
        const n = has && d.length >= 20 ? u32(d, 16) : 0, r = d.subarray(20, 20 + n); if (!c || n !== 3 || r[0] !== 1 || r[1] !== 1) return [ACM_BAD, none];   // only the constant rules; the others need a passcode or a face
        const yes = r[2] ? 1 : 0; return [0, u32s(yes, 4, yes ? 2 : 1, 0, 4, 0)]; }     // {allowed, requirement {type 4: a group, state 2 met / 1 not met (inferred), priority, 4 data bytes: no members}}
      case 0x02: if (!c) return [ACM_BAD, none]; delete A.ctx[key]; return [0, none];   // delete context
      case 0x05: if (!c || d.length < 52) return [ACM_BAD, none]; c.creds.push({ type: u32(d, 16), scope: u32(d, d.length - 4), body: d.slice(16, d.length - 4) }); return [0, none];   // add credential
      case 0x09: if (!c || d.length < 24) return [ACM_BAD, none]; c.creds = c.creds.filter(x => x.type !== u32(d, 16)); return [0, none];   // remove credentials of a type
      case 0x28: if (!c || d.length < 24) return [ACM_BAD, none]; c.data[u32(d, 16)] = d.slice(24, 24 + u32(d, 20)); return [0, none];     // set data {handle, key, length, bytes}
      case 0x29: { const v = c && d.length >= 20 && c.data[u32(d, 16)]; return v ? [0, v] : [ACM_BAD, none]; }                             // get data
      case 0x2C: if (d.length < 0x2C) return [ACM_BAD, none]; A.env[u32(d, 0)] = d.slice(0x2C, 0x2C + u32(d, 8)); return [0, none];        // set environment variable {id, 2, length, policy, bytes}
      case 0x19: { const v = d.length >= 4 && A.env[u32(d, 0)]; return v ? [0, v] : [ACM_BAD, none]; }                                     // get environment variable
      case 0x26: return A.trm ? [0, A.trm] : [ACM_BAD, none];                           // load / save the accessory restriction state
      case 0x27: case 0x2B: A.trm = d.slice(); return [0, none];
      default: return [ACM_BAD, none];
    }
  }
  function scrd(req, len, info, push) {
    const ep = scrdEp(); { ep.requests++; if (ep.state !== 'active') { ep.state = 'active'; coreEvent('sep', 'first credential manager (scrd) request'); } }
    const inPa = oolPA(ep.id, 'inAddr'), outPa = oolPA(ep.id, 'outAddr'), b = inPa && len ? rdBytes(inPa, len) : new Uint8Array(0);
    let err = 0, out = new Uint8Array(0);
    const isCmd = b.length >= 8 && u32(b, 0) === 0x53435244, cmd = isCmd ? b[4] : -1;
    if (isCmd) [err, out] = acm(cmd, b.subarray(8)); else if (b.length) err = ACM_BAD;     // request 2 carries no command
    if (req === 4) out = cat(new Uint8Array([1, 0, 8, 0, 0, 0, 0, 0]), out);
    if (out.length && outPa) wrBytes(outPa, out);
    L('scrd', req, info, len, 'cmd', cmd, hex(b.subarray(8, 72)), '->', err, hex(out.subarray(0, 64)));
    push(BigInt(ep.id) | BigInt(req & 0xFF) << 8n | BigInt(out.length) << 16n | BigInt(err >>> 0) << 32n, 0);
  }
  const fn = (msg, ep, push, pushLater) => {
    const e = Number(msg & 0xFFn), tag = Number((msg >> 8n) & 0xFFn), op = Number((msg >> 16n) & 0xFFn), param = Number((msg >> 24n) & 0xFFn);
    const data = Number(msg >> 32n);
    L('a2i', e, op, param, data.toString(16), 'tag', tag);
    if (e === 0xFF) rom(op, param, data, tag, push);
    else if (e === 0 && tag) control(op, param, data, tag, push);
    else if (e === 8) sks(op, param, data, tag, pushLater ? ((msg, ep) => pushLater(msg, ep)) : push);
    else if (scrdEp() && e === scrdEp().id) scrd(tag, op | param << 8, data, pushLater ? ((msg, ep) => pushLater(msg, ep)) : push);
    else if (e === 0xFE && op === 16) {
      // EP_BOOTSTRAP op 16: the AP hands sepOS its shared buffer (data = page). Once sepOS has it, it reports
      // "OS active" on the control endpoint: EP 0, untagged, opcode 21 (AppleSEPControl rx -> notifyOSActive).
      st.shmbuf = data; if (st.rom.status === 3) { st.os = 'active'; state.booted = true; coreEvent('sep', 'sepOS reports OS active'); send(push, 0, 21, 0, 0, 0); }
    }
  };
  fn.onEnable = advertise; fn.st = st; fn.state = state;
  const v8c = (() => { try { return typeof require === 'function' ? require('v8') : null; } catch (e) { return null; } })();   // the page's require shim throws for 'v8'; fall back to structuredClone   // structured clone (BigInt, typed arrays)
  const clone = o => v8c ? v8c.deserialize(v8c.serialize(o)) : structuredClone(o);
  fn.snapshot = () => clone({ st, state, rkCounter });
  fn.restore = s => { const c = clone(s); for (const k of Object.keys(st)) delete st[k]; Object.assign(st, c.st); Object.assign(state, c.state); rkCounter = c.rkCounter; };
  return fn;
}

// ---------------- NVMe controller (ANS2 NVMe block, ans reg window 3) ----------------
// Standard NVMe 1.x register file + Apple's linear submission queue (mainline Linux apple
// nvme as behaviour reference). Commands are fetched from guest RAM (physical addresses: the
// SART maps physical ranges), completions written back with the phase bit, and a level
// interrupt is held while completions are unconsumed. Backing store: read-only; reads of an
// absent image return zeros. Every register access is logged.
function makeNvme(m, aic, base, size, irq, opts = {}) {
  const regs = new Map(Object.entries(opts.resets || {}).map(([k, v]) => [Number(k), BigInt(v)]));
  const log = [];
  const L = (...a) => { const last = log[log.length - 1]; if (last && last.slice(0, 3).join() === a.slice(0, 3).join()) { last[3] = (last[3] || 1) + 1; return; } if (log.length < 6000) log.push(a); };
  const lbaShift = 12, blocks = BigInt(opts.blocks || 2071238);
  const readBlocks = opts.read || ((lba, n) => new Uint8Array(n << lbaShift));
  const st = { asqTail: 0, ioSq: {}, ioCq: {}, cq: {}, sqHead: {} };     // cq[id] = {base, size, tail, phase, head}
  let intMask = 0, pending = false;   // (re-derived on restore from the queues)
  let inflight = 0;                  // reads waiting on on-demand media: the guest is frozen meanwhile (blocked())
  // Lifetime totals (HANDOFF-DEBUG-CORE §3), counted once per command at submission (a pending read's re-run is not
  // a new command). Queue 0 = admin; IO opcodes 0x02 read, 0x01 write, 0x00 flush.
  const totals = { total: 0, admin: 0, reads: 0, writes: 0, flushes: 0, other: 0, bytesRead: 0, bytesWritten: 0, byOpcode: {} };
  const line = () => aic.raise(irq, pending && !(intMask & 1) ? 1 : 0);   // H-INTMS: INTMS/INTMC gate the vector
  const pageSize = () => 1 << (12 + Number(((regs.get(0x14) || 0n) >> 7n) & 0xFn));
  const rd64 = a => m.readPhys(a, 8), wr = (a, v, n) => m.writePhys(a, v, n);
  function dmaWrite(prp1, prp2, data) {               // PRP list copy into guest memory
    const ps = pageSize(); let off = 0, addr = prp1, idx = 0, list = prp2;
    const pages = [];
    let first = ps - Number(prp1 % BigInt(ps)); pages.push([prp1, Math.min(first, data.length)]);
    let left = data.length - Math.min(first, data.length);
    if (left > 0 && left <= ps) pages.push([prp2, left]);
    else while (left > 0) { const p = rd64(list + BigInt(idx * 8)); idx++; const n = Math.min(ps, left); pages.push([p, n]); left -= n; if (idx === ps / 8 - 1 && left > 0) { list = rd64(list + BigInt(idx * 8)); idx = 0; } }
    // Bulk page copies on the fast engine (load_bytes invalidates translated code per page, like write_phys); the
    // byte loop allocated several BigInts per byte, and disk reads are megabytes — most of the boot's GC time.
    const bulk = m.core === 'wasm' && m.loadBytes && !(typeof process !== 'undefined' && process.env && process.env.NO_BULK_DMA);
    for (const [pa, n] of pages) { if (bulk) m.loadBytes(pa, data.subarray(off, off + n)); else for (let i = 0; i < n; i++) wr(pa + BigInt(i), BigInt(data[off + i]), 1); off += n; }
  }
  function dmaRead(prp1, prp2, len) {                // PRP list copy out of guest memory
    const ps = pageSize(), data = new Uint8Array(len); let off = 0, idx = 0, list = prp2;
    const pages = []; const first = ps - Number(prp1 % BigInt(ps)); pages.push([prp1, Math.min(first, len)]);
    let left = len - Math.min(first, len);
    if (left > 0 && left <= ps) pages.push([prp2, left]);
    else while (left > 0) { const p = rd64(list + BigInt(idx * 8)); idx++; const n = Math.min(ps, left); pages.push([p, n]); left -= n; if (idx === ps / 8 - 1 && left > 0) { list = rd64(list + BigInt(idx * 8)); idx = 0; } }
    for (const [pa, n] of pages) { for (let i = 0; i < n; i++) data[off + i] = Number(m.readPhys(pa + BigInt(i), 1)); off += n; }
    return data;
  }
  function identifyCtrl() {
    const b = new Uint8Array(4096), dv = new DataView(b.buffer);
    dv.setUint16(0, 0x106b, true);                                   // VID Apple
    const put = (o, str, n) => { for (let i = 0; i < n; i++) b[o + i] = i < str.length ? str.charCodeAt(i) : 0x20; };
    put(4, "FAKEDEVICE0000000001", 20); put(24, "APPLE SSD AP0128N (emulated)", 40); put(64, "1.0", 8);
    b[77] = 8;                                                        // MDTS 2^8 pages = 1 MiB (r12: block layer issues 256 KiB requests; PRP buffer = 8<<MDTS)
    dv.setUint32(80, 0x00010300, true);                               // VER 1.3
    b[512] = 0x66; b[513] = 0x44;                                     // SQES / CQES
    dv.setUint32(516, (opts.namespaces || [1]).length, true);         // NN
    return b;
  }
  // Namespaces 2..N (firmware, syscfg, NVRAM, effaceable, …): writable media of the DT table's size, kept in the
  // same copy-on-write overlay as ns 1 under key nsid * 2^44 + lba, so they persist with it (r45). Unwritten = zeros.
  const NSK = 2 ** 44, bsz = 1 << lbaShift;
  function nsRead(nsid, slba, nlb) {
    const out = new Uint8Array(nlb * bsz); if (!opts.nsStore) return out;
    for (let i = 0; i < nlb; i++) { const b = opts.nsStore.get(nsid * NSK + Number(slba) + i); if (b) out.set(b, i * bsz); }
    return out;
  }
  function nsWrite(nsid, slba, data) { for (let i = 0; i * bsz < data.length; i++) opts.nsStore.set(nsid * NSK + Number(slba) + i, data.slice(i * bsz, (i + 1) * bsz)); }
  function identifyNs(nsid) {
    const b = new Uint8Array(4096), dv = new DataView(b.buffer);
    // r45: the namespace's EmbeddedDeviceType rides in the vendor area at byte 384 (DetermineNamespaces 0x…9442214,
    // must be < 14), with the DT "namespaces" table's numbering: Root 1, Firmware 2, SysConfig 3, ControlBits 4,
    // NVRAM 5 ("Set NVRAM NSID"), Effaceable 6, … (0 = untyped).
    const ent = (opts.nsTable || []).find(e => e.nsid === nsid);
    const nb = nsid === 1 ? blocks : BigInt(ent ? Math.max(1, ent.blocks) : 256);
    dv.setBigUint64(0, nb, true); dv.setBigUint64(8, nb, true); dv.setBigUint64(16, nb, true);
    b[26] = 0; dv.setUint32(128, lbaShift << 16, true);              // FLBAS 0, LBAF0: 4 KiB
    if (ent && (!opts.nsTyped || opts.nsTyped.includes(nsid))) b[384] = ent.type;
    return b;
  }
  function complete(cqid, sqid, cid, status, result = 0) {
    const cq = st.cq[cqid]; if (!cq) { L('nocq', cqid); return; }
    const e = cq.base + BigInt(cq.tail * 16);
    wr(e, BigInt(result >>> 0), 4); wr(e + 4n, 0n, 4);
    wr(e + 8n, BigInt((st.sqHead[sqid] || 0) | (sqid << 16)), 4);
    wr(e + 12n, BigInt((cid & 0xFFFF) | (cq.phase << 16) | ((status & 0x7FFF) << 17)), 4);
    cq.tail++; if (cq.tail >= cq.size) { cq.tail = 0; cq.phase ^= 1; }
    pending = true; line();
  }
  function exec(sqid, entry, again) {
    const opc = Number(m.readPhys(entry, 1)), cid = Number((m.readPhys(entry, 4) >> 16n) & 0xFFFFn);
    const nsid = Number(m.readPhys(entry + 4n, 4)), prp1 = rd64(entry + 24n), prp2 = rd64(entry + 32n);
    const cdw10 = Number(m.readPhys(entry + 40n, 4)), cdw11 = Number(m.readPhys(entry + 44n, 4)), cdw12 = Number(m.readPhys(entry + 48n, 4));
    L('cmd', sqid, opc.toString(16), cid, nsid, cdw10.toString(16), cdw11.toString(16));
    if (!again) {
      const k = opc.toString(16).padStart(2, '0'); totals.total++; totals.byOpcode[k] = (totals.byOpcode[k] || 0) + 1;
      if (sqid === 0) totals.admin++;
      else if (opc === 0x02) { totals.reads++; totals.bytesRead += ((cdw12 & 0xFFFF) + 1) << lbaShift; }
      else if (opc === 0x01) { totals.writes++; totals.bytesWritten += ((cdw12 & 0xFFFF) + 1) << lbaShift; }
      else if (opc === 0x00) totals.flushes++;
      else totals.other++;
    }
    const cqid = sqid === 0 ? 0 : (st.ioSq[sqid] || {}).cq || 1;
    let status = 0, result = 0;
    if (sqid === 0) {
      if (opc === 0x06) {                                            // Identify
        const cns = cdw10 & 0xFF;
        if (cns === 1) dmaWrite(prp1, prp2, identifyCtrl());
        else if (cns === 0) dmaWrite(prp1, prp2, identifyNs(nsid));
        else if (cns === 2) { const b = new Uint8Array(4096), dv = new DataView(b.buffer); (opts.namespaces || [1]).forEach((n, i) => dv.setUint32(i * 4, n, true)); dmaWrite(prp1, prp2, b); }
        else dmaWrite(prp1, prp2, new Uint8Array(4096));
      } else if (opc === 0x09 || opc === 0x0A) { if ((cdw10 & 0xFF) === 7) result = 0x00000000; }   // Set/Get Features (1 IO queue pair)
      else if (opc === 0x05) st.cq[cdw10 & 0xFFFF] = { base: prp1, size: (cdw10 >>> 16) + 1, tail: 0, phase: 1 };   // Create IO CQ
      else if (opc === 0x01) st.ioSq[cdw10 & 0xFFFF] = { base: prp1, size: (cdw10 >>> 16) + 1, cq: cdw11 >>> 16, tail: 0, head: 0 };  // Create IO SQ
      else if (opc === 0x02) dmaWrite(prp1, prp2, new Uint8Array(4 * ((((cdw10 >>> 16) & 0xFFF) + 1))));   // Get Log Page: zeros
      // Delete queues, Abort, AER, vendor (>= 0xC0): accepted
    } else {
      if (opc === 0x02) {                                            // Read
        const slba = rd64(entry + 40n), nlb = (cdw12 & 0xFFFF) + 1;
        let data;
        try { data = nsid === 1 ? readBlocks(slba, nlb) : nsRead(nsid, slba, nlb); }
        catch (e) {   // on-demand media (the page's UDIF disk): complete the command once its data has arrived
          if (!e || !e.pending) throw e;
          L('read-pending', String(slba), nlb); inflight++;
          if (m.hostStop) m.hostStop();   // freeze the guest now: no guest time may pass while the host read is in flight
          e.pending.then(() => { inflight--; exec(sqid, entry, true); }, err => { inflight--; L('read-failed', String(err && err.message || err)); complete(cqid, sqid, cid, 0x2 << 8 | 0x81); });
          return;
        }
        dmaWrite(prp1, prp2, data);
      } else if (opc === 0x01) {                                     // Write: into the copy-on-write overlay (ns1), else refused
        const slba = rd64(entry + 40n), nlb = (cdw12 & 0xFFFF) + 1;
        if (nsid === 1 && opts.write) opts.write(slba, dmaRead(prp1, prp2, nlb << lbaShift));
        else if (nsid !== 1 && opts.nsStore) nsWrite(nsid, slba, dmaRead(prp1, prp2, nlb << lbaShift));
        else status = (0x2 << 8);
      }
      else if (opc === 0x00) {}                                      // Flush
    }
    complete(cqid, sqid, cid, status, result);
  }
  function admin(tail) {                                             // standard doorbell: process ASQ up to tail
    const asq = regs.get(0x28) || 0n, n = Number(((regs.get(0x24) || 0n) & 0xFFFn)) + 1;
    while (st.asqTail !== tail) { st.sqHead[0] = (st.asqTail + 1) % n; exec(0, asq + BigInt(st.asqTail * 64)); st.asqTail = (st.asqTail + 1) % n; }
  }
  const dev = {
    name: "nvme", base, size, log, regs, st, totals,
    blocked() { return inflight > 0; },
    read(off, sz) {
      off = Number(off); let v;
      if (off === 0x0) v = 0xFFn | (1n << 16n) | (0x20n << 24n) | (1n << 37n);   // CAP: MQES 255, CQR, TO 16 s, CSS NVM
      else if (off === 0x4) v = (0x20n) | (1n << 5n);                             // CAP high word (CSS bit 37 -> bit 5)
      else if (off === 0x8) v = 0x00010300n;                                       // VS 1.3
      else if (off === 0x1c) { const cc = regs.get(0x14) || 0n; v = (cc & 1n) | (((cc >> 14n) & 3n) ? (2n << 2n) : 0n); }   // CSTS: RDY = CC.EN, SHST
      else v = regs.get(off) || 0n;
      L('r', off.toString(16), v.toString(16)); return v;
    },
    write(off, val, sz) {
      off = Number(off); L('w', off.toString(16), val.toString(16)); regs.set(off, val);
      if (off === 0x0c) { intMask |= Number(val & 0xFFFFFFFFn); line(); return; }
      if (off === 0x10) { intMask &= ~Number(val & 0xFFFFFFFFn); line(); return; }
      if (off === 0x14 && (val & 1n)) { st.asqTail = 0; st.cq[0] = { base: regs.get(0x30) || 0n, size: Number(((regs.get(0x24) || 0n) >> 16n) & 0xFFFn) + 1, tail: 0, phase: 1 }; }
      else if (off === 0x1000) admin(Number(val & 0xFFFFn));                          // admin SQ tail doorbell
      else if (off === 0x2490c) exec(0, (regs.get(0x28) || 0n) + (val & 0xFFn) * 64n);            // linear admin SQ: tag
      else if (off === 0x24910) { const sq = st.ioSq[1]; if (sq) { st.sqHead[1] = Number(val & 0xFFn); exec(1, sq.base + (val & 0xFFn) * 64n); } }   // linear IO SQ: tag
      else if (off >= 0x1004 && off < 0x1100 && ((off - 0x1004) % 8) === 0) {        // CQ head doorbells
        const id = (off - 0x1004) / 8, cq = st.cq[id]; if (cq) cq.head = Number(val);
        if (Object.values(st.cq).every(c => c.head === undefined || c.head === c.tail)) { pending = false; line(); }
      } else if (off >= 0x1008 && off < 0x1100 && ((off - 0x1008) % 8) === 0) {        // IO SQ tail doorbells
        const id = (off - 0x1000) / 8, sq = st.ioSq[id];
        if (sq) while (sq.tail !== Number(val)) { st.sqHead[id] = (sq.tail + 1) % sq.size; exec(id, sq.base + BigInt(sq.tail * 64)); sq.tail = (sq.tail + 1) % sq.size; }
      }
    },
    snapshot() { return { regs: [...regs], st: JSON.parse(JSON.stringify(st, (k, v) => typeof v === 'bigint' ? 'B' + v : v)), disk: opts.media && opts.media.snapshot ? opts.media.snapshot() : null }; },
    // The disk writes belong to the machine state (r146): without them the guest resumes over the original image and APFS finds
    // blocks that are not what it wrote. ALLOW_NO_DISK=1 restores such an old snapshot for looking at only.
    restore(s) { if (opts.media && opts.media.restore) { if (s.disk) opts.media.restore(s.disk); else if (!(typeof process !== "undefined" && process.env && process.env.ALLOW_NO_DISK)) throw new Error('restore: this snapshot has no disk writes (made before r146); running on from it corrupts the file system'); }
      regs.clear(); for (const [k, v] of Object.entries(opts.resets || {})) regs.set(Number(k), BigInt(v)); for (const [k, v] of s.regs) regs.set(k, v); if (s.st) { const r = JSON.parse(JSON.stringify(s.st), (k, v) => typeof v === 'string' && /^B\d+$/.test(v) ? BigInt(v.slice(1)) : v); for (const k of Object.keys(st)) st[k] = r[k] ?? st[k]; } },
  };
  return dev;
}

// ---------------- SIO application endpoint (SmartIO) ----------------
// Message layout (AppleSmartIO2 / mainline apple-sio, behaviour reference): EP 7:0, TAG 13:8,
// TYPE 23:16, PARAM 31:24, DATA 63:32. START (2) -> STARTED (0x67) with the protocol version in
// DATA; any other command -> ACK (0x65), same TAG/EP (pack.sioModel.asio, stage-5 f341-f368).
// DMA (as in Asahi's drivers/dma/apple-sio.c): SETUP (3) PARAM 1 = shared memory page, 2 = its size; ISSUE (6) on a channel names a
// descriptor there by DATA * 12 + 56: flag +4, iova +16, size +24. The peripheral behind the channel (`peers`, channel ->
// { tx | rx }) takes it; when the bytes have moved a REPORT (0x68) follows: the request's
// TAG, PARAM bit 7 = finished, DATA = bytes moved (AppleSmartIODMA 0x863b400).
function sioApp(version = 9, peers = null, pa = null, m = null) {
  let shmem = 0n;
  const fn = (msg, ep, push) => {
    const type = Number((msg >> 16n) & 0xFFn), keep = msg & 0xFF3Fn, ch = Number(msg & 0xFFn), param = Number((msg >> 24n) & 0xFFn), data = msg >> 32n;
    if (type === 2) return push(keep | (0x67n << 16n) | (BigInt(version) << 32n), ep);
    if (type === 3 && param === 1 && ch === 0) shmem = data << 12n;
    push(keep | (0x65n << 16n), ep);
    const peer = type === 6 && peers && peers(ch);
    if (peer && pa) {
      const d = pa(shmem + 56n + data * 12n); if (d === null) return;
      const iova = m.readPhys(d + 16n, 8), size = Number(m.readPhys(d + 24n, 8));
      peer.dma({ rx: !!(ch & 1), iova, size, tag: keep, ep });
    }
  };
  fn.snapshot = () => ({ shmem }); fn.restore = s => { shmem = s.shmem; };
  return fn;
}

// ---------------- SMC application endpoint ----------------
// Message layout (mainline macsmc-rtkit, behaviour reference): MSG 7:0, ID 15:12, SIZE 23:16,
// WSIZE 31:24, DATA 63:32. INITIALIZE (0x17) answers with the key-payload SRAM base. Every
// other key command is logged unanswered (pack.smcModel, f375 frontier).
function smcApp(sramBase, log) {
  return (msg, ep, push) => {
    const op = Number(msg & 0xFFn);
    if (op === 0x17) push(BigInt(sramBase), ep);
    else {                                                    // key commands: the model holds no keys yet —
      log.push(['smc-key', op.toString(16), ((msg >> 32n) & 0xFFFFFFFFn).toString(16)]);
      push((msg & 0xF000n) | 0x84n, ep);                      // answer SMC key-not-found, ID echoed (r7)
    }
  };
}

// Plain RAM window outside DRAM (SMC key-payload SRAM).
function makeSram(name, base, size) {
  const mem = new Uint8Array(Number(size));
  return {
    name, base, size, mem,
    read(off, sz) { let v = 0n; for (let i = sz - 1; i >= 0; i--) v = (v << 8n) | BigInt(mem[Number(off) + i]); return v; },
    write(off, val, sz) { for (let i = 0; i < sz; i++) { mem[Number(off) + i] = Number(val & 0xFFn); val >>= 8n; } },
    snapshot() { return { mem: mem.slice() }; },
    restore(s) { mem.set(s.mem); },
  };
}

// ---------------- AES engine (AppleS8000AESAccelerator) ----------------
// Register window: stored-value RAM except the engine contract.
//  +0x18 IntStatus (W1C)  +0x1c IntEnable  +0x200 command FIFO  +0x30 flag FIFO (read pops a
//  completed FLAG code; 0x100 = empty).
// Command FIFO: commands are parsed by the top nibble (KEY 1, IV 2 + 4 words, DATA 5 + 3 words,
// STORE_IV 6 + 1 word, FLAG 8). IntStatus bit0 = FIFO has room (f397/f398); a FLAG with
// bit27 (send IRQ) queues its code (bits 7:0) and sets IntStatus bit5 (r9: the driver's
// completion path, …91e01c8 tbnz w20,#5 → …91e1b50 reads +0x30). Level IRQ = IntStatus & IntEnable.
// DATA commands are counted, not yet executed (no DART DMA model yet) — logged.
function makeAes(aic, base, size, irq, resets) {
  const d = makeLogged('aes', base, size, resets);
  const r0 = d.read.bind(d), w0 = d.write.bind(d);
  const st = { pend: [], flags: [], stats: { cmds: 0, data: 0, flags: 0 } };
  const LEN = { 1: 1, 2: 5, 5: 4, 6: 2, 8: 1 };
  const line = () => aic.raise(irq, ((d.regs.get(0x18) || 0n) & (d.regs.get(0x1c) ?? 0xFFFFFFFFn)) ? 1 : 0);
  const setStat = bits => { d.regs.set(0x18, (d.regs.get(0x18) || 0n) | bits); line(); };
  function cmd(words) {
    const op = words[0] >>> 28; st.stats.cmds++;
    if (op === 5) st.stats.data++;
    if (op === 8) { st.stats.flags++; if (words[0] & (1 << 27)) { st.flags.push(words[0] & 0xFF); setStat(0x20n); } }
  }
  d.write = (off, val, sz) => {
    const o = Number(off);
    if (o === 0x18) { d.regs.set(0x18, (d.regs.get(0x18) || 0n) & ~val); if (d.log.length < 4096) d.log.push(['w', o, sz, val]); line(); return; }
    w0(off, val, sz);
    if (o === 0x1c) { line(); return; }
    if (o === 0x200) {
      const w = Number(val & 0xFFFFFFFFn) >>> 0; st.pend.push(w);
      const need = LEN[st.pend[0] >>> 28] || 1;
      if (st.pend.length >= need) { cmd(st.pend.splice(0, need)); }
      setStat(1n);                                            // FIFO has room again
    }
  };
  d.read = (off, sz) => {
    if (Number(off) === 0x30) { const v = st.flags.length ? BigInt(st.flags.shift()) : 0x100n; if (d.log.length < 4096) d.log.push(['r', 0x30, sz, v]); return v; }
    if (Number(off) === 0x24) return 0x2n;   // FIFO status: commands execute synchronously -> level 0, bit1 EMPTY (r10)
    return r0(off, sz);
  };
  d.st = st;
  const snap0 = d.snapshot, rest0 = d.restore;
  d.snapshot = () => Object.assign(snap0(), { aes: JSON.parse(JSON.stringify(st)) });
  d.restore = s => { rest0(s); if (s.aes) Object.assign(st, s.aes); };
  d.afterRestore = line;
  return d;
}

// ---------------- Disk image backing: read-only image + copy-on-write overlay ----------------
// The image is never opened writable. Writes land in a sparse in-memory overlay keyed by block;
// the overlay can be saved to / loaded from its own file (overlay persistence across boots).
// Written blocks as two flat arrays (block numbers, data), the form machine snapshots store them in.
function packBlocks(map, bs) { const k = new Float64Array(map.size), d = new Uint8Array(map.size * bs); let i = 0; for (const [n, b] of map) { k[i] = n; d.set(b, i++ * bs); } return { k, d }; }
function unpackBlocks(p, bs, map) { map.clear(); p.k.forEach((n, i) => map.set(n, p.d.slice(i * bs, (i + 1) * bs))); }
function makeCowDisk(path, lbaShift = 12) {
  const fs = require('fs');
  const fd = path && fs.existsSync(path) ? fs.openSync(path, 'r') : null;
  const bs = 1 << lbaShift;
  const blocks = fd !== null ? Math.floor(fs.fstatSync(fd).size / bs) : 0;
  const ov = new Map();
  const stats = { reads: 0, writes: 0, writeBlocks: 0 };
  return {
    blocks, ov, stats,
    read(lba, n) {
      stats.reads++;
      const out = new Uint8Array(n * bs); const first = Number(lba);
      for (let i = 0; i < n; i++) {
        const b = ov.get(first + i);
        if (b) out.set(b, i * bs);
        else if (fd !== null && first + i < blocks) fs.readSync(fd, out, i * bs, bs, (first + i) * bs);
      }
      return out;
    },
    write(lba, data) {
      stats.writes++; const first = Number(lba);
      for (let i = 0; i * bs < data.length; i++) { ov.set(first + i, data.slice(i * bs, (i + 1) * bs)); stats.writeBlocks++; }
    },
    saveOverlay(file) { const parts = []; for (const [k, v] of [...ov].sort((a, b) => a[0] - b[0])) { const h = Buffer.alloc(8); h.writeBigUInt64LE(BigInt(k)); parts.push(h, Buffer.from(v)); } fs.writeFileSync(file, Buffer.concat(parts)); },
    loadOverlay(file) { const b = fs.readFileSync(file); for (let o = 0; o + 8 + bs <= b.length; o += 8 + bs) ov.set(Number(b.readBigUInt64LE(o)), new Uint8Array(b.subarray(o + 8, o + 8 + bs))); },
    snapshot() { return { ov: packBlocks(ov, bs) }; },
    restore(s) { unpackBlocks(s.ov, bs, ov); },
  };
}

// GUID partition table in front of the APFS container image (r11). Partition 1 = container, LBA-relative shift `first`.
function crc32(b) { let c = ~0; for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return (~c) >>> 0; }
function guidBytes(g) { const h = g.replace(/-/g, ''); const b = Buffer.from(h, 'hex'); const o = Buffer.alloc(16);
  o.writeUInt32LE(b.readUInt32BE(0), 0); o.writeUInt16LE(b.readUInt16BE(4), 4); o.writeUInt16LE(b.readUInt16BE(6), 6); b.copy(o, 8, 8, 16); return o; }
function makeGptDisk(inner, gpt, lbaShift = 12) {
  const bs = 1 << lbaShift, first = gpt.firstLba || 6, nEnt = 128, entSz = 128, entBlocks = (nEnt * entSz) / bs;
  const blocks = first + inner.blocks + entBlocks + 1, last = blocks - 1;
  const ents = Buffer.alloc(nEnt * entSz);
  guidBytes(gpt.typeGuid).copy(ents, 0); guidBytes(gpt.partGuid).copy(ents, 16);
  ents.writeBigUInt64LE(BigInt(first), 32); ents.writeBigUInt64LE(BigInt(first + inner.blocks - 1), 40);
  Buffer.from(gpt.name || 'Container', 'utf16le').copy(ents, 56, 0, 72);
  const entCrc = crc32(ents);
  const hdr = (self, alt, entLba) => { const h = Buffer.alloc(bs); h.write('EFI PART', 0, 'latin1'); h.writeUInt32LE(0x00010000, 8); h.writeUInt32LE(92, 12);
    h.writeBigUInt64LE(BigInt(self), 24); h.writeBigUInt64LE(BigInt(alt), 32);
    h.writeBigUInt64LE(BigInt(first), 40); h.writeBigUInt64LE(BigInt(last - entBlocks - 1), 48); guidBytes(gpt.diskGuid).copy(h, 56);
    h.writeBigUInt64LE(BigInt(entLba), 72); h.writeUInt32LE(nEnt, 80); h.writeUInt32LE(entSz, 84); h.writeUInt32LE(entCrc, 88);
    h.writeUInt32LE(crc32(h.subarray(0, 92)), 16); return h; };
  const pmbr = Buffer.alloc(bs); pmbr[446 + 4] = 0xEE; pmbr.writeUInt32LE(1, 446 + 8); pmbr.writeUInt32LE(Math.min(blocks - 1, 0xFFFFFFFF), 446 + 12);
  pmbr[446 + 1] = 0; pmbr[446 + 2] = 2; pmbr[446 + 5] = 0xFF; pmbr[446 + 6] = 0xFF; pmbr[446 + 7] = 0xFF; pmbr[510] = 0x55; pmbr[511] = 0xAA;
  const meta = new Map(); meta.set(0, pmbr); meta.set(1, hdr(1, last, 2));
  for (let i = 0; i < entBlocks; i++) { meta.set(2 + i, ents.subarray(i * bs, (i + 1) * bs)); meta.set(last - entBlocks + i, ents.subarray(i * bs, (i + 1) * bs)); }
  meta.set(last, hdr(last, 1, last - entBlocks));
  const stats = inner.stats;
  // Device view of the media (HANDOFF-DEBUG-CORE §4): the GPT is synthesized here, so its partition table is device
  // truth. One entry per GPT partition plus the GPT's own blocks. APFS volumes inside the container share its LBA
  // range, so they cannot be told apart at this layer and are not listed.
  const vols = [
    { name: gpt.name || 'Container', role: 'GPT partition (APFS container)', sizeBytes: inner.blocks * bs, reads: 0, writes: 0, lastAccessIc: 0, lo: first, hi: first + inner.blocks },
    { name: 'GPT', role: 'protective MBR + GPT header/entries', sizeBytes: meta.size * bs, reads: 0, writes: 0, lastAccessIc: 0, lo: -1, hi: -1 },
  ];
  const touch = (f, n, w, self) => { const ic = self.icNow ? self.icNow() : 0; let inPart = false, inMeta = false;
    for (let i = 0; i < n; i++) { const b = f + i; if (b >= first && b < first + inner.blocks) inPart = true; else inMeta = true; }
    if (inPart) { vols[0][w ? 'writes' : 'reads']++; vols[0].lastAccessIc = ic; }
    if (inMeta) { vols[1][w ? 'writes' : 'reads']++; vols[1].lastAccessIc = ic; } };
  return Object.assign(Object.create(inner), {
    blocks, stats, volumes: vols, icNow: null,
    snapshot() { return { ...inner.snapshot(), gpt: packBlocks(meta, bs) }; },
    restore(s) { inner.restore(s); unpackBlocks(s.gpt, bs, meta); },
    read(lba, n) { touch(Number(lba), n, false, this); const out = new Uint8Array(n * bs); const f = Number(lba);
      for (let i = 0; i < n; i++) { const b = f + i; if (meta.has(b)) out.set(meta.get(b), i * bs);
        else if (b >= first && b < first + inner.blocks) { let j = 1; while (i + j < n && f + i + j < first + inner.blocks && !meta.has(f + i + j)) j++; out.set(inner.read(b - first, j), i * bs); i += j - 1; } }
      return out; },
    write(lba, data) { const f = Number(lba); touch(f, Math.ceil(data.length / bs), true, this); for (let i = 0; i * bs < data.length; i++) { const b = f + i, blk = data.slice(i * bs, (i + 1) * bs);
      if (b >= first && b < first + inner.blocks) inner.write(b - first, blk); else meta.set(b, blk); } },
  });
}

// ---------------- GPIO controller + hardware buttons (pack.buttonsModel.enabled) ----------------
// Layout of Apple's GPIO block as AppleGPIOIC / Asahi apple-gpio use it: CFG(pin) at 4*pin (bit0 DATA, bits3:1 MODE:
// 0 in, 1 out, 2 irq-high, 3 irq-low, 4 irq-up, 5 irq-down, 6 irq-any, 7 irq-off; bits18:16 interrupt GROUP); per-group
// IRQ status words at 0x800 + 0x40*group + 4*word (bit = pin&31, write-1-to-clear). The group's AIC line is high while
// any status bit of the group is set. Buttons are active-low inputs on fixed pins (pack.buttonsModel, CHOSEN).
function makeGpio(m, aic, base, size, bm, log) {
  const NP = 0xd4, cfg = new Uint32Array(NP), pend = new Uint32Array(8 * 8);   // 8 groups x 8 words
  const byPin = new Map(), byName = new Map(), rel = [], MIN_HOLD = Number(bm.minHoldInsns || 8e6);   // rel: releases deferred so the kernel's threaded handler sees the press
  for (const b of bm.buttons) { const s = { name: b.name, pin: b.pin, latch: !!b.latch, level: 1, down: false, at: 0 }; byPin.set(b.pin, s); byName.set(b.name, s); }
  const mode = p => (cfg[p] >> 1) & 7, grp = p => (cfg[p] >> 16) & 7;
  const lineUpdate = g => { let any = 0; for (let w = 0; w < 8; w++) any |= pend[g * 8 + w]; const irq = bm.gpioIrqs[g]; if (irq !== undefined && aic) aic.raise(irq, any ? 1 : 0); };
  const level = p => { const s = byPin.get(p); return s ? s.level : (cfg[p] & 1); };
  function evalLevel(p) {   // level-sensitive modes: status follows the pin while the mode matches
    const m = mode(p), g = grp(p), w = (g * 8) + (p >> 5), bit = 1 << (p & 31), l = level(p);
    if ((m === 2 && l) || (m === 3 && !l)) pend[w] |= bit;
    lineUpdate(g);
  }
  const dev = {
    name: 'gpio', base, size, log: [], buttons: null,
    read(off, sz) {
      off = Number(off); let v = 0;
      if (off < NP * 4) { const p = off >> 2; v = cfg[p]; if (byPin.has(p) && mode(p) !== 1) v = (v & ~1) | level(p); }
      else if (off >= 0x800 && off < 0x800 + 8 * 0x40) { const r = off - 0x800; v = pend[(r >> 6) * 8 + ((r & 0x3f) >> 2)]; }
      if (dev.log.length < 4096) dev.log.push(['r', off, sz, v]);
      return BigInt(v >>> 0);
    },
    write(off, val, sz) {
      off = Number(off); const v = Number(BigInt(val) & 0xFFFFFFFFn);
      if (dev.log.length < 4096) dev.log.push(['w', off, sz, v]);
      if (off < NP * 4) { const p = off >> 2, was = cfg[p]; cfg[p] = v; evalLevel(p); if (dev.onPin && ((was ^ v) & 0xf)) dev.onPin(p, v, was); }
      else if (off >= 0x800 && off < 0x800 + 8 * 0x40) {
        const r = off - 0x800, g = r >> 6, w = (r & 0x3f) >> 2; pend[g * 8 + w] &= ~v;
        for (let b = 0; b < 32; b++) if (v & (1 << b)) { const p = w * 32 + b; if (p < NP && grp(p) === g) evalLevel(p); }
        lineUpdate(g);
      }
    },
    pending() { return rel.length > 0; },
    tick(ic) { for (let i = 0; i < rel.length;) { if (Number(ic) >= rel[i][1]) { const n = rel.splice(i, 1)[0][0]; dev.buttons.press(n, false, true); } else i++; } },
    snapshot() { return { cfg: cfg.slice(), pend: pend.slice(), lv: [...byPin].map(([p, s]) => [p, s.level, s.down, s.at]), rel: rel.map(r => r.slice()) }; },
    restore(s) { cfg.set(s.cfg); pend.set(s.pend); rel.length = 0; for (const r of (s.rel || [])) rel.push(r.slice()); for (const [p, l, d, a] of s.lv) { const b = byPin.get(p); b.level = l; b.down = d; b.at = a || 0; } for (let g = 0; g < 8; g++) lineUpdate(g); },
  };
  // press(name, down): true when the pin changed. Edge modes latch status on the transition; level modes follow the pin.
  dev.buttons = {
    names: () => [...byName.keys()],
    state: () => Object.fromEntries([...byName].map(([n, s]) => [n, s.down])),
    // press(name, down): a release sooner than minHoldInsns after the press is deferred (taps stay visible to the kernel).
    press(name, down, now) {
      const s = byName.get(name); if (!s) return false;
      if (!s.latch && !down && s.down && !now) { const due = s.at + MIN_HOLD; if (Number(m.icount) < due) { if (!rel.some(r => r[0] === name)) rel.push([name, due]); return true; } }
      if (s.latch) { if (!down) return false; s.down = !s.down; } else { if (s.down === !!down) return false; s.down = !!down; if (down) s.at = Number(m.icount); }
      const old = s.level; s.level = s.latch ? (s.down ? 0 : 1) : (down ? 0 : 1);
      const p = s.pin, mo = mode(p), g = grp(p), w = g * 8 + (p >> 5), bit = 1 << (p & 31);
      if (s.level !== old && ((mo === 6) || (mo === 4 && s.level) || (mo === 5 && !s.level))) pend[w] |= bit;
      evalLevel(p); lineUpdate(g);
      log('button ' + name + (s.down ? ' down' : ' up') + ' pin ' + p + ' mode ' + mo + ' grp ' + g + ' status ' + pend[w].toString(16));
      return true;
    },
  };
  return dev;
}

// A t8020 DART's translation for stream 0: TTBR (PA >> 12 | valid bit 31) at +0x200, 16 KiB pages, two levels.
function dart8020(m, d, iova) {
  if (!d) return null; const ttbr = BigInt(d.regs.get(0x200) || 0n); if (!(ttbr & 0x80000000n)) return null;
  const e1 = m.readPhys(((ttbr & 0x7ffffffn) << 12n) + ((iova >> 25n) & 0x7ffn) * 8n, 8); if (!(e1 & 1n)) return null;
  const e2 = m.readPhys((e1 & 0xFFFFFFC000n) + ((iova >> 14n) & 0x7ffn) * 8n, 8); return e2 & 1n ? (e2 & 0xFFFFFFC000n) | (iova & 0x3fffn) : null;
}

// ---------------- SPI controller (spi-1,samsung) ----------------
// Registers as in Linux drivers/spi/spi-apple.c. Words move the moment the controller runs: one byte out, one byte in, for as
// long as the counts, the 16-entry FIFOs and the peer (`dev.peer.xfer(byte) -> byte`) allow.
function makeSpi(m, aic, base, size, irq) {
  const regs = new Map(), tx = [], rx = [], R = o => regs.get(o) || 0; let ifx = 0, iff = 0;
  const line = () => { const f = iff | (rx.length >= th() ? 16 : 0) | (tx.length <= 16 - th() ? 32 : 0) | (tx.length ? 0 : 512); dev.fifoNow = f; if (aic) aic.raise(irq, ((R(0x130) & ifx) | (R(0x138) & f)) ? 1 : 0); };
  const th = () => [8, 4, 1, 1][(R(4) >> 17) & 3];
  const wsz = () => 1 << ((R(4) >> 15) & 3);
  function shift() {
    if (!(R(0) & 1) || ((R(4) >> 5) & 3) === 2) return line();
    let t = R(0x4c), r = R(0x34); const w = wsz();
    while (t || r) {
      if (t && !tx.length) break;
      if (r && rx.length >= 16) break;
      const out = t ? tx.shift() : 0; let v = 0;
      for (let i = 0; i < w; i++) { const b = dev.peer ? dev.peer.xfer((out >>> (8 * (w - 1 - i))) & 255) : 0; v = ((v << 8) | b) >>> 0; }
      if (r) { rx.push(v); if (!--r) ifx |= 1; }
      if (t && !--t) ifx |= 2;
    }
    regs.set(0x4c, t); regs.set(0x34, r); line();
  }
  // DMA mode (configuration bits 6:5 = 2): both directions' requests are taken together once the controller runs and every counted side has one.
  let dtx = null, drx = null;
  function runDma() {
    const t = R(0x4c), r = R(0x34); if (!(R(0) & 1) || ((R(4) >> 5) & 3) !== 2 || !(t || r) || (t && !dtx) || (r && !drx)) return;
    const n = Math.max(t, r) * wsz(), page = 0x4000n, rx8 = new Uint8Array(n), T = dtx, X = drx; let tp = -1n, tb = 0n;
    for (let i = 0; i < n; i++) {
      let o = 0; if (T && i < T.size) { const a = T.iova + BigInt(i); if (a / page !== tp) { tp = a / page; tb = dev.link.pa(tp * page); } o = tb === null ? 0 : Number(m.readPhys(tb + a % page, 1)); }
      rx8[i] = dev.peer ? dev.peer.xfer(o) : 0;
    }
    if (X) { let xp = -1n, xb = 0n; for (let i = 0; i < Math.min(n, X.size); i++) { const a = X.iova + BigInt(i); if (a / page !== xp) { xp = a / page; xb = dev.link.pa(xp * page); } if (xb !== null) m.writePhys(xb + a % page, BigInt(rx8[i]), 1); } }
    regs.set(0x4c, 0); regs.set(0x34, 0); if (t) ifx |= 2; if (r) ifx |= 1; dtx = drx = null;
    for (const q of [T, X]) if (q) dev.link.done(q, Math.min(n, q.size)); line();
  }
  const dev = {
    dma(q) { if (q.rx) drx = q; else dtx = q; runDma(); },
    name: 'spi1', base, size, log: [], peer: null, link: null, fifoNow: 0, shift, rx, tx,
    read(off, sz) {
      off = Number(off); let v;
      if (off === 0x20) { v = rx.length ? rx.shift() : 0; shift(); }
      else if (off === 0x8) v = (ifx & 1) | ((ifx & 2) << 1) | (dev.fifoNow & 0x30 ? 2 : 0);
      else if (off === 0x10c) v = (tx.length >= 16 ? 16 : 0) | (tx.length << 8) | (rx.length ? 0 : 1 << 20) | (rx.length << 24);
      else if (off === 0x134) v = ifx;
      else if (off === 0x13c) { line(); v = dev.fifoNow; }
      else v = R(off);
      if (dev.log.length < 4096) dev.log.push([Number(m.icount), 'r', off, v >>> 0]);
      return BigInt(v >>> 0);
    },
    write(off, val, sz) {
      off = Number(off); const v = Number(BigInt(val) & 0xFFFFFFFFn);
      if (dev.log.length < 4096) dev.log.push([Number(m.icount), 'w', off, v]);
      if (off === 0x10) { if (tx.length < 16) tx.push(v); else iff |= 1 << 17; return shift(); }
      if (off === 0x134) { ifx &= ~v; return line(); }
      if (off === 0x13c) { iff &= ~v; return line(); }
      if (off === 0x8) { if (v & 1) ifx &= ~1; if (v & 4) ifx &= ~2; return line(); }
      if (off === 0) { if (v & 4) tx.length = 0; if (v & 8) rx.length = 0; regs.set(0, v & ~12); return shift(); }
      regs.set(off, v); if (off === 4 && ((v >> 5) & 3) !== 2) shift(); else line(); runDma();   // the counts alone start nothing: the driver writes them with RUN already set, then turns DMA on
    },
    snapshot() { return { regs: [...regs], tx: tx.slice(), rx: rx.slice(), ifx, iff, dtx: dtx && { ...dtx }, drx: drx && { ...drx }, peer: dev.peer && dev.peer.snapshot ? dev.peer.snapshot() : null }; },
    restore(s) { regs.clear(); for (const [k, v] of s.regs) regs.set(k, v); tx.length = 0; tx.push(...s.tx); rx.length = 0; rx.push(...s.rx); ifx = s.ifx; iff = s.iff; dtx = s.dtx || null; drx = s.drx || null; if (s.peer && dev.peer) dev.peer.restore(s.peer); line(); },
  };
  return dev;
}

// ---------------- Touch screen controller (multi-touch on SPI bus 1) ----------------
// iOS has two drivers for it. The one for Apple's own part first downloads a signed firmware; the one for a screen without Apple's
// certificate chip (AppleGenericMultitouchHIDSPI, boot-args agm-genuine=0 agm-trusted=0) uses the controller as it is. An emulated screen
// has no certificate, so it is the second. Packets: EF BE AD DE, then 512 bytes: type, interface, offset, bytes left, length (16 bit each), data,
// CRC-16 in the last two. Type 0x40 = request with an answer, 0x80 = read only, 0x20 = data from the screen. Data = HID message: type, report id, status,
// frame, length asked, length, bytes, CRC-16. The chip acknowledges a request with EF BE AD DE AC 27 68 D5.
function makeTouch(m, irqLine, log) {
  const crc = (b, n, from = 0) => { let c = 0; for (let i = from; i < n; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; } return c; };
  const MAGIC = [0xef, 0xbe, 0xad, 0xde], ACK = [0xef, 0xbe, 0xad, 0xde, 0xac, 0x27, 0x68, 0xd5];
  let inb = [], out = null, pos = 0, on = false, frame = 0; const queue = [];
  const wrap = (type, body) => { const p = new Uint8Array(516); p.set(MAGIC, 0); p[4] = type; p[10] = body.length & 255; p[11] = body.length >> 8; p.set(body, 12); const c = crc(p, 514, 4); p[514] = c & 255; p[515] = c >> 8; return p; };
  const hid = (type, id, f, asked, data) => { const b = new Uint8Array(10 + data.length); b.set([type, id, 0, f, asked & 255, asked >> 8, data.length & 255, data.length >> 8]); b.set(data, 8); const c = crc(b, 8 + data.length); b[8 + data.length] = c & 255; b[9 + data.length] = c >> 8; return b; };
  const line = () => irqLine(on && !out && queue.length > 0);
  // Fingers. x and y run from 0 to 1 over the screen (y down). A contact goes through the stages iOS knows (3 = first touch, 4 = touching, 5 = lifting, 7 = gone), one report a frame.
  // Report 0x75 (MultitouchSupport, MTParse_V4BinaryFrameHeader): 32 bytes of header, then 30 bytes per finger, positions in 1/100 mm, y up. The visible screen is the
  // rectangle in the driver's own report 0xd9: x -226 to 6223, y -228 to 13739. iOS moves a touch 1.3 mm up (people aim above the middle of their finger), so the finger is that much lower.
  const LEFT = -226, W = 6449, TOP = 13739, H = 13967, AIM = 126, FRAME = 1 / 60, contacts = new Map(); let next = 0;
  const seconds = () => (m.icount + (m.idleSkip || 0)) * (m.ticksPerInsn || 1) / (m.tickDiv || 1) / 24e6;
  // A host far from the guest's speed gives its own times (ms): the gesture then plays in guest time, sample by sample, and stays a swipe instead of a jump.
  const take = (c, s) => { c.x = s.x; c.y = s.y; if (s.up) c.up = true; };
  const add = (id, s, ms) => { const c = contacts.get(id); if (!c || c.up || (c.q.length && c.q.at(-1).up)) return false; if (ms === undefined) take(c, { x: c.x, y: c.y, ...s }); else c.q.push({ x: c.lx, y: c.ly, ...s, t: (ms - c.ms) / 1000 }); if (s.x !== undefined) { c.lx = s.x; c.ly = s.y; } return true; };
  function report() {
    const t = seconds(); for (const c of contacts.values()) while (c.q.length && c.q[0].t <= t - c.t && !c.up) take(c, c.q.shift());
    const list = [...contacts.values()].slice(0, 10), b = new Uint8Array(32 + 30 * list.length), v = new DataView(b.buffer);
    b[0] = 0x75; b[1] = frame; b[2] = 32; v.setUint32(4, Math.floor(t * 1000) >>> 0, true);
    v.setUint16(12, 2, true); v.setUint16(16, 30 * list.length, true); b[22] = list.length;   // flags: finger records follow
    list.forEach((c, i) => { const o = 32 + 30 * i, x = Math.round(LEFT + 2 + c.x * W), y = Math.round(TOP - AIM - c.y * H), dt = c.last === undefined ? 0 : FRAME;
      b[o] = c.path; b[o + 1] = c.stage; b[o + 2] = 2 + i; b[o + 3] = 1;                       // path, stage, finger, hand
      v.setInt16(o + 4, x, true); v.setInt16(o + 6, y, true);
      const vel = d => dt ? Math.max(-32768, Math.min(32767, Math.round(d / dt / 12.5))) : 0;
      v.setInt16(o + 8, vel(x - (c.last ? c.last[0] : x)), true); v.setInt16(o + 10, vel(y - (c.last ? c.last[1] : y)), true);
      const down = c.stage === 7 ? 0 : 1; v.setUint16(o + 12, 900 * down, true); v.setUint16(o + 14, 800 * down, true); v.setInt16(o + 16, 16384, true);   // size 9 x 8 mm, upright
      v.setUint16(o + 18, 256 * down, true); v.setUint16(o + 20, 256 * down, true); c.last = [x, y]; });
    queue.push(wrap(0x20, hid(0x10, 0x75, frame, 0, b))); frame = (frame + 1) & 255;
    for (const [id, c] of contacts) { if (c.stage === 7) contacts.delete(id); else if (c.stage === 5) c.stage = 7; else if (c.up) c.stage = 5; else c.stage = 4; }
    if (!contacts.size) gone = true;
    line();
  }
  let gone = false;   // one empty report after the last finger
  const FEATURE = { 0xda: [0xda, 0x1a, 0x80, 0x2f, 0x01] };   // identification report, as the driver expects it
  function request(p) {
    const type = p[4], len = p[10] | (p[11] << 8), b = p.subarray(12, 12 + len);
    if (type !== 0x40) { if (type !== 0x80) log('touch: packet type ' + type.toString(16)); return; }
    const data = FEATURE[b[1]];
    log('touch: request ' + Array.from(b, v => v.toString(16).padStart(2, '0')).join(''));
    if (b[0] === 0x32 && data) queue.push(wrap(0x40, hid(0x32, b[1], b[3], 0, data)));
    line();
  }
  const dev = {
    xfer(v) {   // one byte each way; an answer waiting is sent from the first byte of a read, an acknowledgement right after a whole request
      if (!on) return 0;
      const k = inb.length; inb.push(v); let r = 0;
      if (k < 516) { if (!out && queue.length && k === 4 && v === 0x80) { out = queue.shift(); line(); } r = k < 4 ? MAGIC[k] : out ? out[k] : 0; }
      else if (k < 524) r = ACK[k - 516];
      if (k === 515) { const p = Uint8Array.from(inb); if (crc(p, 514, 4) === (p[514] | (p[515] << 8))) request(p); else log('touch: bad checksum'); }
      return r;
    },
    select(cs) { if (!cs) { inb = []; out = null; line(); } else line(); },
    reset() { on = true; inb = []; out = null; queue.length = 0; contacts.clear(); gone = false; line(); },
    ready: () => on,
    down(id, x, y, ms) { if (!on) return false; const used = new Set([...contacts.values()].map(c => c.path)); let path = 1; while (used.has(path)) path++; contacts.set(id, { path, stage: 3, x, y, up: false, q: [], ms, t: seconds(), lx: x, ly: y }); gone = false; next = 0; return true; },
    move: (id, x, y, ms) => add(id, { x, y }, ms),
    up: (id, ms) => add(id, { up: true }, ms),
    pending: () => on && (contacts.size > 0 || gone) && !queue.length && !out && seconds() >= next,
    tick() { if (!dev.pending()) return; next = seconds() + FRAME; const last = gone; report(); if (last) gone = false; },
    snapshot() { return { inb: inb.slice(), out: out && [...out], on, frame, queue: queue.map(q => [...q]), contacts: [...contacts].map(([k, c]) => [k, { ...c, q: c.q.slice() }]), gone, next }; },
    restore(s) { inb = s.inb.slice(); out = s.out && Uint8Array.from(s.out); on = s.on; frame = s.frame; contacts.clear(); for (const [k, c] of s.contacts || []) contacts.set(k, { ...c, q: c.q.slice() }); gone = !!s.gone; next = s.next || 0; queue.length = 0; for (const q of s.queue) queue.push(Uint8Array.from(q)); line(); },
  };
  return dev;
}

// ---------------- SPMI bus 0 with the power chip (PMU): the real-time clock ----------------
// The kernel waits up to 30 s, twice, for a clock ("IORTC") before BSD starts; without one the GPU driver's own 20 s wait could run out first.
// Request word: opcode 7:0, slave 14:8, more-commands 15 (final = 1), address 31:16. Reads are answered with a header (the request's low 16 bits,
// a parity-good bit per byte in 23:16) and the data, writes with a header.
// The chip's registers are plain memory except its clock; the counter holds the time since 1970, so the offset iOS adds to it is 0.
function makeSpmi(m, aic, base, size, sm, epoch) {
  const chip = new Map(), log = [], rsp = [], RTC = Number(sm.rtc); let req = [], bank = new Uint32Array(9), mask = new Uint32Array(9);
  const ticks = () => (m.icount + m.idleSkip) * (m.ticksPerInsn || 1) / (m.tickDiv || 1) / 24e6;      // seconds since power-on, by the generic timer
  let latched = 0n;
  const rd = a => { if (a >= RTC && a < RTC + 6) { if (a === RTC) latched = BigInt(Math.floor((epoch + ticks()) * 32768)); return Number(latched >> BigInt(8 * (a - RTC)) & 0xFFn); } return chip.get(a) || 0; };
  const line = () => { let on = 0; for (let i = 0; i < 9; i++) on |= bank[i] & mask[i]; aic.raise(sm.irq, on ? 1 : 0); };
  const note = (...e) => { if (log.length < 2048) log.push(e); };
  const run = () => {
    const c = req[0], op = c & 0xFF, sl = c >>> 8 & 0x7F, addr = c >>> 16; let n = 0, w = false, ad = addr;
    if (op < 0x10) { n = (op & 15) + 1; w = true; }                              // extended write
    else if (op >= 0x20 && op < 0x30) n = (op & 15) + 1;                         // extended read
    else if (op >= 0x30 && op < 0x38) { n = (op & 7) + 1; w = true; }            // extended write long
    else if (op >= 0x38 && op < 0x40) n = (op & 7) + 1;                          // extended read long
    else if (op >= 0x40 && op < 0x60) { n = 0; w = true; if (req.length) chip.set(op & 31, addr & 0xFF); }
    else if (op >= 0x60 && op < 0x80) { n = 1; ad = op & 31; }
    if (w && req.length < 1 + Math.ceil(n / 4)) return;                          // its data words follow
    if (w) for (let i = 0; i < n; i++) chip.set(ad + i, req[1 + (i >> 2)] >>> (8 * (i & 3)) & 0xFF);
    note(w ? 'w' : 'r', sl, op.toString(16), addr.toString(16), w ? req.slice(1).map(x => (x >>> 0).toString(16)).join(',') : '');
    const here = sl === sm.slave;
    rsp.push(((c & 0xFFFF) | (here ? (w ? 1 : (1 << n) - 1) << 16 : 0)) >>> 0);
    if (!w) for (let i = 0; i < n; i += 4) { let v = 0; for (let k = 0; k < 4 && i + k < n; k++) v |= (here ? rd(ad + i + k) : 0) << (8 * k); rsp.push(v >>> 0); }
    req = []; bank[sm.rspInt >> 5] |= 1 << (sm.rspInt & 31); line();                // one event per answer, latched until acknowledged
  };
  return { name: sm.node + '#0', base, size, log, chip, unknown: new Set(),
    read(off) { const o = Number(off);
      if (o === 0) return BigInt((rsp.length ? 0 : 1 << 24) | (req.length ? 0 : 1 << 8) | Math.min(rsp.length, 255) << 16 >>> 0);
      if (o === 8) { const v = rsp.length ? rsp.shift() : 0; line(); return BigInt(v); }
      if (o >= 0x20 && o < 0x44) return BigInt(mask[(o - 0x20) >> 2]);
      if (o >= 0x60 && o < 0x84) return BigInt(bank[(o - 0x60) >> 2]);
      this.unknown.add('r' + o.toString(16)); return 0n; },
    write(off, val) { const o = Number(off), v = Number(BigInt.asUintN(32, BigInt(val)));
      if (o === 4) { req.push(v); run(); }
      else if (o >= 0x20 && o < 0x44) { mask[(o - 0x20) >> 2] = v; line(); }
      else if (o >= 0x60 && o < 0x84) { bank[(o - 0x60) >> 2] &= ~v; line(); }  // write 1 to clear
      else this.unknown.add('w' + o.toString(16) + '=' + v.toString(16)); },
    snapshot: () => ({ chip: [...chip], rsp: rsp.slice(), req: req.slice(), bank: bank.slice(), mask: mask.slice(), latched, epoch }),
    restore: s => { chip.clear(); for (const [k, v] of s.chip) chip.set(k, v); rsp.length = 0; rsp.push(...s.rsp); req = s.req.slice(); bank = Uint32Array.from(s.bank); mask = Uint32Array.from(s.mask); latched = s.latched; epoch = s.epoch; } };
}

// ---------------- PCI Express host (apcie,t8030) with nothing plugged in ----------------
// The modem's kernel driver (AppleBasebandI19) needs the port-control function of Apple's PCIe driver before it publishes itself, and CommCenter restarts for ever
// without it. Register names and bits: Linux drivers/pci/controller/pcie-apple.c (same controller family), checked against AppleT8030PCIe's own polls.
// Windows (reg of the apcie node): core at +0, reference clock (PHY) block at +0x80000 with one lane block per port from +0x88000, ports at +0x1000000 * (n + 1).
// What answers is only the controller itself: clocks acknowledge, a port with its clock on is ready. No link comes up, and the configuration space of a device that is
// not there reads as all ones, as on a phone whose modem does not answer.
function makeApcie(base, size) {
  const reg = new Map(), unknown = new Map(), log = [];
  const dart = { 0: 0x8C000000, 4: 1, 0x80: 0x03020100, 0x84: 0x07060504, 0x88: 0x0B0A0908, 0x8C: 0x0F0E0D0C };   // a port's DART at power-on: 4 KB pages (2^12), access region protection (bit 31, dart-options bit 1), bypass possible, stream n uses table n
  const g = o => { const v = reg.get(o); return v !== undefined ? v : o >= 0x1000000 && o < 0x5000000 && (o & 0xFFC000) === 0x8000 ? dart[o & 0x3FFF] || 0 : 0; };
  const rd = o => {
    const v = g(o);
    if (o === 0x28) return v | (g(0x24) & 1) << 4;                                 // CORE_RC_PHYIF_STAT: reference clock, once CORE_RC_PHYIF_CTL runs
    if (o === 0x58) return v | (g(0x50) & 1);                                      // CORE_RC_STAT: ready, once CORE_RC_CTL runs
    if (o >= 0x80000 && o < 0x98000 && (o & 0x3FFF) === 0) return v & ~0xC | (v & 3) << 2;   // lane configuration: reference clock requests and acknowledges
    if (o >= 0x1000000 && o < 0x5000000 && (o & 0xFFFFFF) === 0x8020) return v & ~4;                                  // a port's DART (at +0x8000): a TLB operation is done at once (bit 2 = busy)
    if (o >= 0x1000000 && (o & 0xFFFFFF) === 0x804) return v | (g(o - 4) & 1);     // PORT_STATUS: ready, once PORT_APPCLK is on
    return v;
  };
  return { name: 'apcie', base, size, log, unknown, reg,
    read(off) { const o = Number(off), v = rd(o); if (log.length < 4096) log.push(['r', o, 4, v]); return BigInt(v >>> 0); },
    write(off, val) {
      const o = Number(off), v = Number(BigInt.asUintN(32, BigInt(val))); if (log.length < 4096) log.push(['w', o, 4, v]);
      if (o >= 0x1000000 && (o & 0xFFFFFF) === 0x100) { reg.set(o, g(o) & ~v); return; }    // PORT_INTSTAT: write 1 to clear
      reg.set(o, v);
    },
    snapshot: () => ({ reg: [...reg] }), restore: s => { reg.clear(); for (const [k, v] of s.reg) reg.set(k, v); } };
}

// Configuration space (bus << 20 | device << 15 | function << 12): port n is the bridge at bus 0 device n, a DesignWare root port with the usual capability chain
// (power management 0x40, MSI 0x50, PCI Express 0x70, error reporting 0x100). Link status says no link, slot status says no card; everything else reads as all ones.
// Not read from a real A13: the device id (0x100c is the M1's root port) and the capability offsets (DesignWare's defaults).
function makePcieConfig(base, size, ports) {
  const log = [], spaces = new Map();
  const fresh = p => { const d = new DataView(new ArrayBuffer(4096)); const W = { 0: 0x100C106B, 4: 0x00100000, 8: 0x06040001, 0xC: 0x00010000, 0x34: 0x40, 0x40: 0xC8035001, 0x50: 0x018A7005, 0x70: 0x01420010, 0x74: 0x8001,
    0x7C: (p << 24 | 0x73DC12) >>> 0, 0x80: 0x10010000, 0x90: 0, 0x9C: 6, 0xA0: 2, 0x100: 0x00020001 }; for (const k in W) d.setUint32(Number(k), W[k], true); return d; };
  for (const p of ports) spaces.set(p, fresh(p));
  const RO = new Set([0, 8, 0x34, 0x40, 0x74, 0x7C, 0x94, 0x9C, 0x100]);
  const at = o => o < 0x100000 && (o >> 12 & 7) === 0 ? spaces.get(o >> 15) : undefined;
  return { name: 'apcie-config', base, size, log, spaces,
    read(off, n) {
      const o = Number(off), d = at(o), k = o & 0xFFF; n = n || 4; if (log.length < 4096) log.push(['r', o, n]);
      if (!d) return (1n << BigInt(8 * n)) - 1n;
      let v = 0n; for (let i = n - 1; i >= 0; i--) v = v << 8n | BigInt(d.getUint8((k + i) & 0xFFF)); return v;
    },
    write(off, val, n) {
      const o = Number(off), d = at(o), k = o & 0xFFF; n = n || 4; if (log.length < 4096) log.push(['w', o, n, val]);
      if (!d || RO.has(k & ~3)) return;
      let v = BigInt(val); for (let i = 0; i < n; i++, v >>= 8n) {
        const a = k + i; if (a === 6 || a === 7 || a === 0x52 || a === 0x82 || a === 0x83 || (a >= 0x10 && a < 0x18)) continue;   // status bytes; a root port of this kind has no BARs
        d.setUint8(a, Number(v & 0xFFn));
      }
    },
    snapshot: () => [...spaces].map(([p, d]) => [p, new Uint8Array(d.buffer.slice(0))]), restore: s => { for (const [p, b] of s) spaces.set(p, new DataView(Uint8Array.from(b).buffer)); } };
}

function nodeRegs(pack, name, armIoBase) {
  const n = (pack.armIoMirror || []).find(x => x.name === name); if (!n) return null;
  const b = Buffer.from((n.props.find(p => p.name === 'reg') || {}).hex || '', 'hex');
  const out = []; for (let i = 0; i + 16 <= b.length; i += 16) { const c = b.readBigUInt64LE(i); out.push([c >= 0x600000000n ? c : armIoBase + c, b.readBigUInt64LE(i + 8)]); }   // arm-io's second range (PCIe) maps 1:1
  return out;
}

// ---------------- Display scanout (synthetic, behavior-neutral) ----------------
// The page shows the guest framebuffer at FB.base (boot_args.Video, 828x1792 xRGB8888, B,G,R,x in memory). Today only the kernel's
// text console draws there. This model is the path a rendered frame takes: present() copies a surface (guest PA, stride, size, format)
// into that framebuffer, exactly what a swap/scanout commit has to do, and testPattern() draws a known pattern through the same
// path so the page can be checked without SpringBoard. It adds no MMIO and no ticker unless opts.displayScanout (or env
// DISP_SCANOUT=1, Node) is set, in which case a small register block at 0x23ff00000 lets a test commit a surface by register writes:
//  +0x00 ADDR_LO +0x04 ADDR_HI (surface PA)  +0x08 STRIDE (bytes)  +0x0c WIDTH  +0x10 HEIGHT  +0x14 FORMAT (0 BGRX, 1 RGBX)
//  +0x18 COMMIT (write 1: present)  +0x1c FRAMES (read: committed frames)
// The real AppleMobileDispH12P swap registers are not mapped yet (disp0 is still a logged window), so nothing in the guest calls this.
function makeDisplay(m, fbIn) {
  const FB = Object.assign({ base: 0x900000000, width: 828, height: 1792 }, fbIn || {});
  const rowB = FB.width * 4, size = rowB * FB.height;
  const rd = (pa, len) => {
    if (m.readBlock) return new Uint8Array(m.readBlock(BigInt(pa), len));
    const o = new Uint8Array(len); for (let i = 0; i < len; i += 8) { const v = BigInt(m.readPhys(BigInt(pa) + BigInt(i), 8)); for (let k = 0; k < 8 && i + k < len; k++) o[i + k] = Number((v >> BigInt(8 * k)) & 0xFFn); } return o;
  };
  const d = { fb: FB, frames: 0, last: null };
  d.putFrame = bytes => { m.loadBytes(BigInt(FB.base), bytes); d.frames++; };
  // Copy a guest surface (PA, stride in bytes, w x h, fmt 0 = BGRX as in memory, 1 = RGBX swapped) to the framebuffer, cropped/padded.
  d.present = (pa, stride, w, h, fmt) => {
    const out = new Uint8Array(size), W = Math.min(w, FB.width), H = Math.min(h, FB.height);
    for (let y = 0; y < H; y++) {
      const row = rd(BigInt(pa) + BigInt(y * stride), W * 4);
      if (fmt === 1) for (let x = 0; x < W * 4; x += 4) { const t = row[x]; row[x] = row[x + 2]; row[x + 2] = t; }
      out.set(row, y * rowB);
    }
    d.putFrame(out); d.last = { pa: Number(pa), stride, w, h, fmt: fmt | 0 }; return d.frames;
  };
  d.testPattern = kind => {
    const out = new Uint8Array(size), W = FB.width, H = FB.height, px = (x, y, r, g, b) => { const i = (y * W + x) * 4; out[i] = b; out[i + 1] = g; out[i + 2] = r; out[i + 3] = 255; };
    const bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let c;
      if (y < H * 0.6) c = bars[Math.min(7, Math.floor(x * 8 / W))];                                  // colour bars
      else if (y < H * 0.8) { const v = Math.floor(x * 255 / (W - 1)); c = [v, v, v]; }                  // grey ramp
      else c = (((x >> 5) + (y >> 5)) & 1) ? [230, 230, 230] : [40, 40, 40];                             // checkerboard
      if (x < 4 || y < 4 || x >= W - 4 || y >= H - 4) c = [255, 128, 0];                                 // orange border: shows the exact edges
      px(x, y, c[0], c[1], c[2]);
    }
    d.putFrame(out); d.last = { pattern: kind || 'bars' }; return d.frames;
  };
  d.clear = () => { d.putFrame(new Uint8Array(size)); d.last = { cleared: true }; };
  return d;
}
function makeDisplayRegs(m, disp) {
  const r = { addr: 0n, stride: 0, w: 0, h: 0, fmt: 0 };
  return {
    name: 'display-scanout', base: 0x23ff00000n, size: 0x100n,
    read(off, sz) { off = Number(off); switch (off) { case 0: return r.addr & 0xFFFFFFFFn; case 4: return r.addr >> 32n; case 8: return BigInt(r.stride); case 0xc: return BigInt(r.w); case 0x10: return BigInt(r.h); case 0x14: return BigInt(r.fmt); case 0x1c: return BigInt(disp.frames); } return 0n; },
    write(off, v, sz) { off = Number(off); v = BigInt(v); switch (off) { case 0: r.addr = (r.addr & ~0xFFFFFFFFn) | (v & 0xFFFFFFFFn); break; case 4: r.addr = (r.addr & 0xFFFFFFFFn) | ((v & 0xFFFFFFFFn) << 32n); break; case 8: r.stride = Number(v); break; case 0xc: r.w = Number(v); break; case 0x10: r.h = Number(v); break; case 0x14: r.fmt = Number(v); break; case 0x18: if (v & 1n) disp.present(r.addr, r.stride, r.w, r.h, r.fmt); break; } },
    snapshot() { return { r: Object.assign({}, r), frames: disp.frames }; },
    restore(s) { Object.assign(r, s.r); disp.frames = s.frames; },
  };
}


// IOMFB vsync model (display thread, 2026-12-11). The kernel's IOMFB interrupt handler (AppleMobileDispH12P, ISR at 0xfffffff0098b2d14) reads the
// status register at window offset 0x45818 and acks by writing the bits back to its write alias at +0x200000 (0x245818); bit 20 is the vsync/frame-start event (the handler stores a timestamp
// that user space reads through the IOMobileFramebuffer vsync notification), bit 19 a second event. Without any source of that interrupt CoreAnimation's
// render loop in backboardd never gets a display tick. This wraps the logged window disp0#0: the status register holds the pending bits, writes clear
// them (write-1-to-clear) and lower the AIC line, as a level interrupt does; every `period` instructions bit 20 is set and the line is raised (lowered
// after `pulse` instructions at the latest, looked at once per run slice, so a
// handler that has not enabled itself yet cannot cause an interrupt storm; the bit stays pending until acked). Opt-in (DISP_VSYNC=1 / opts.dispVsync).
function makeDispVsync(m, aic, win, cfg = {}) {
  const OFF = cfg.status ?? 0x45818, BIT = cfg.mask !== undefined ? BigInt(cfg.mask) : (1n << BigInt(cfg.bit ?? 20)), IRQ = cfg.irq ?? 317, PERIOD = cfg.period ?? 4e6, START = cfg.start ?? 0, PULSE = cfg.pulse ?? 3e5;
  const rd = win.read.bind(win), wr = win.write.bind(win), snap = win.snapshot.bind(win), rest = win.restore.bind(win);
  const s = { st: 0n, next: 0, high: 0, count: 0, acks: 0 };
  win.read = (o, sz) => Number(o) === OFF ? s.st : rd(o, sz);
  win.write = (o, v, sz) => { if (Number(o) === OFF + 0x200000) { s.st &= ~BigInt(v); s.acks++; if (s.st === 0n && s.high) { s.high = 0; aic.raise(IRQ, 0); } return; } return wr(o, v, sz); };
  win.snapshot = () => Object.assign(snap(), { vs: { ...s, st: s.st.toString() } });
  win.restore = x => { rest(x); if (x.vs) { Object.assign(s, x.vs, { st: BigInt(x.vs.st) }); aic.raise(IRQ, s.high ? 1 : 0); } };
  win.vsync = s;
  // Wall-clock display refresh while the CPU idles with no scheduled wake (WFI, fire_at_vt=INFINITY):
  // advance virtual idle time by one refresh period and fire the vsync, so the idle CPU still gets its
  // frame-start IRQ and rendering/animation can continue (a real panel refreshes regardless of the CPU).
  win.idleRefresh = () => { if (m.advanceIdle) m.advanceIdle(PERIOD); win.slice(Number(m.icount) + Number(m.idleSkip || 0)); };
  win.slice = ic => {
    if (s.high && ic - s.high >= PULSE) { s.high = 0; aic.raise(IRQ, 0); }
    if (ic >= START && ic >= s.next) { s.next = ic + PERIOD; s.st |= BIT; s.count++; if (!s.high) { s.high = ic || 1; aic.raise(IRQ, 1); } }
  };
  return win;
}

function attachDevices(m, pack, log = () => {}, opts = {}) {
  const armIoBase = BigInt(pack.armIo.regAddress);
  const out = {};
  const claimed = new Set();                      // "node#idx" windows owned by a model
  if (pack.aic) { out.aic = makeAIC(m, armIoBase + BigInt(pack.aic.regOffset), BigInt(pack.aic.regSize), pack.aic.numIrqs || 896, log); m.addDevice(out.aic); }
  const resets = (pack.iopModel || {}).windowResets || {};
  // RTKit IOPs played by the emulator: ANS (iopModel), SIO, PMP, SMC, SEP, GFX — same transport.
  const iops = [['iop', pack.iopModel], ['sio', pack.sioModel], ['pmp', pack.pmpModel], ['smc', pack.smcModel], ['sep', pack.sepModel], ['gfx', pack.gfxModel]];
  for (const [key, cfg] of iops) {
    if (!cfg || !out.aic) continue;
    const r = nodeRegs(pack, cfg.node, armIoBase); if (!r) continue;
    const o = Object.assign({}, cfg);
    if (key === 'sio' && cfg.asio) o.onApp = sioApp(9, ch => (pack.touchModel && (ch & ~1) === pack.touchModel.dmaChannel ? out.spi1 : null), iova => dart8020(m, out['dart-sio#0'], iova), m);
    if (key === 'sep' && cfg.os) { const lg = []; o.raw = true; o.helloAtReset = false; o.onApp = sepOS(cfg.os, lg, m, pack); o.onEnable = o.onApp.onEnable; o.appLog = lg; }
    if (key === 'pmp' && cfg.pmpApp) { const lg = []; const a = pmpApp(cfg.pmpApp, lg, m, (pack.buttonsModel && pack.buttonsModel.enabled) ? Number(pack.buttonsModel.pmpReplyDelay || 0) : 0); o.onApp = a; o.onApPwr = a.onApPwr; o.appLog = lg; }
    if (key === 'smc' && cfg.smcApp) { const lg = []; o.onApp = smcApp(cfg.sramAddr || (cfg.sram || {}).base, lg); o.appLog = lg; }
    out[key] = makeAscIop(m, out.aic, r[0][0], r[0][1], cfg.mailboxIrq, o);
    out[key].name = 'iop-' + cfg.node; out[key].appLog = o.appLog;
    if (o.onApp && o.onApp.state) out[key].state = o.onApp.state;
    m.addDevice(out[key]); claimed.add(cfg.node + '#0');
  }
  if (pack.smcModel && pack.smcModel.sram) { out.smcSram = makeSram('smc-sram', BigInt(pack.smcModel.sram.base), BigInt(pack.smcModel.sram.size)); m.addDevice(out.smcSram); }
  if (pack.aesModel && out.aic) {
    const r = nodeRegs(pack, 'aes', armIoBase);
    if (r) { out.aes = makeAes(out.aic, r[0][0], r[0][1], pack.aesModel.irq, resets['aes#0']); m.addDevice(out.aes); claimed.add('aes#0'); }
  }
  if (pack.spmiModel && out.aic) {
    const sm = pack.spmiModel, r = nodeRegs(pack, sm.node, armIoBase), env = (typeof process !== 'undefined' && process.env) || {};
    // The date at power-on: the visitor's clock in the page. Node boots start on a fixed day (iOS 14.8's release) so that they repeat; RTC_NOW=<unix time> changes it.
    if (r) { out.spmi = makeSpmi(m, out.aic, r[0][0], r[0][1], sm, opts.now !== undefined ? opts.now : Number(env.RTC_NOW || 1631556000)); m.addDevice(out.spmi); claimed.add(sm.node + '#0'); }
  }
  if (pack.spmiModel1 && out.aic) {               // bus 1: the same controller; its one chip belongs to the modem, which has no power, so no request to it is acknowledged
    const sm = pack.spmiModel1, r = nodeRegs(pack, sm.node, armIoBase);
    if (r) { out.spmi1 = makeSpmi(m, out.aic, r[0][0], r[0][1], sm, 0); m.addDevice(out.spmi1); claimed.add(sm.node + '#0'); }
  }
  if (pack.pcieModel) {                           // every window of the controller, its ports and their DARTs is in one model, the configuration space in another
    const pm = pack.pcieModel, r = nodeRegs(pack, pm.node, armIoBase);
    if (r) {
      out.apcie = makeApcie(r[1][0], 0x10000000n); m.addDevice(out.apcie);
      out.apcieConfig = makePcieConfig(r[0][0], r[0][1], pm.ports); m.addDevice(out.apcieConfig);
      r.forEach(([a], i) => { if (a >= 0x600000000n) claimed.add(pm.node + '#' + i); }); for (const d of pm.darts || []) claimed.add(d + '#0');
    }
  }
  if (pack.nvmeModel && out.aic) {
    const nm = pack.nvmeModel, r = nodeRegs(pack, nm.node, armIoBase), w = nm.window ?? nm.regIndex;
    const imgPath = opts.image !== undefined ? opts.image : (nm.image ? require('path').join(__dirname, '..', nm.image) : null);
    const disk = opts.disk || makeCowDisk(imgPath);   // opts.disk: a ready-made disk (the page's on-demand UDIF disk)
    if (opts.overlay && require('fs').existsSync(opts.overlay)) disk.loadOverlay(opts.overlay);
    out.disk = disk;
    const media = nm.gpt ? makeGptDisk(disk, nm.gpt) : disk;
    if (media.volumes) { media.icNow = () => Number(m.icount); out.volumes = media.volumes; }
    // The DT "namespaces" table: u32 triples (nsid, EmbeddedDeviceType one-based, size in 4 KiB blocks).
    const nsHex = ((pack.armIoMirror || []).find(n => n.name === nm.node) || { props: [] }).props.find(p => p.name === 'namespaces');
    const nsTable = [];
    if (nsHex) for (let i = 0; i + 24 <= nsHex.hex.length; i += 24) { const w3 = [0, 8, 16].map(o => parseInt(nsHex.hex.substr(i + o, 8).match(/../g).reverse().join(''), 16)); nsTable.push({ nsid: w3[0], type: w3[1], blocks: w3[2] }); }
    out.nvme = makeNvme(m, out.aic, r[w][0], r[w][1], nm.irq, Object.assign({}, nm, { blocks: media.blocks || nm.blocks, media, read: media.read.bind(media), write: nm.cow ? media.write.bind(media) : null,
      nsTable, nsTyped: (typeof process !== "undefined" && process.env && process.env.NS_TYPED) ? process.env.NS_TYPED.split(',').map(Number) : undefined, nsStore: nm.cow ? (disk.ov || new Map()) : null }));
    m.addDevice(out.nvme); claimed.add(nm.node + '#' + w);
  }
  // Hardware buttons: the GPIO controller model only when the pack opts in; otherwise the hook exists but is inert.
  const bm = pack.buttonsModel;
  if (bm && bm.enabled && out.aic) {
    const r = nodeRegs(pack, 'gpio', armIoBase);
    if (r) { out['gpio#0'] = makeGpio(m, out.aic, r[0][0], r[0][1], bm, log); m.addDevice(out['gpio#0']); claimed.add('gpio#0'); out.buttons = out['gpio#0'].buttons; }
  }
  if (pack.touchModel && out.aic) for (const n of [pack.touchModel.gpioNode, pack.touchModel.node]) claimed.add(n + '#0');
  if (!out.buttons) out.buttons = { names: () => [], state: () => ({}), press() { return false; }, enabled: false };
  // Every other reg window of every mirrored node is a logged window until a model claims it.
  for (const n of pack.armIoMirror || []) {
    const regs = nodeRegs(pack, n.name, armIoBase);
    if (n.name === 'pmgr') { out.pmgr = makePmgr('pmgr', regs, (pack.pmgrModel || {}).resetValues); m.addDevice(out.pmgr); continue; }
    regs.forEach(([a, s], i) => {
      const key = n.name + '#' + i; if (claimed.has(key)) return;
      const d = makeLogged(key, a, s, resets[key], ((pack.iopModel || {}).windowSelfClear || {})[key]); out[key] = d; m.addDevice(d);
      const mc = pack.mccModel;
      if (mc && key === mc.window) {   // MCC way power: status reports the target way count as reached (data 14:10, tag 9:5)
        const T = Number(mc.wayTarget), St = Number(mc.wayStatus), P = Number(mc.planeStride || 0x40000), rd = d.read.bind(d), wr = d.write.bind(d); const tgt = new Map();
        d.write = (o, v, sz) => { o = Number(o); if (o % P === T) tgt.set(Math.floor(o / P), Number(BigInt(v) & 0x1Fn)); return wr(o, v, sz); };   // per plane
        d.read = (o, sz) => { const v = rd(o, sz); o = Number(o); if (o % P !== St) return v; const t = tgt.get(Math.floor(o / P)) ?? tgt.get(0) ?? 0; /* plane 0 writes broadcast */ return (BigInt(v) & ~0x7FE0n) | BigInt((t << 10) | (t << 5)); };
      }
    });
  }
  // iBoot hands over with layer 0 scanning out the boot logo. The IOMFB size query (0xfffffff0098ca44c) reads that layer: +0x50004 bit31 = on, +0x50080 = w<<16 | h (same order as the frame
  // size +0x4603c). Without it the driver falls back to the panel timing's 900 active pixels (its own table for this panel), and iOS lays everything out 36 pixels too far right (r144).
  if (out['disp0#0']) { const w = out['disp0#0']; w.write(0x50004n, 0x80000000n, 4); w.write(0x50080n, BigInt(828 * 65536 + 1792), 4); }
  // DISP_PIPE=1 (opt-in): display pipe status seed. The IOMFB size query (0xfffffff0098ca44c) reads pipe regs 0x50004+idx*0x8000 (bit31 = pipe on) and +0x7c = 0x50080 (w<<16|h; r144: was seeded the other way round).
  if (out['disp0#0'] && typeof process !== 'undefined' && process.env && process.env.DISP_PIPE === '1') { const w = out['disp0#0']; for (let i = 0; i < 4; i++) { w.write(BigInt(0x50004 + i * 0x8000), 0x80000000n, 4); w.write(BigInt(0x50080 + i * 0x8000), BigInt((828 << 16) | 1792), 4); } w.write(0x48024n, 0x40000000n, 4); w.write(0x10000n, 0x307n, 4); /* M3Hal mcpu version (APT) */
    // APT M3 request/ack model (display thread, 2026-12-21): the driver writes the +0x200000 write alias of a control register (0x10030, 0x1003c) with bit0 = request and polls the
    // register for bit17 (done; decoder 0x98e6e74 maps bit17 to its "ready" result bit 3). Model: while the last alias write had bit0 set the register reads 0x20001, else 0.
    const rd0 = w.read.bind(w), wr0 = w.write.bind(w), m3 = { 0x10030: 0, 0x1003c: 0, log: [] }; w.m3 = m3;
    w.read = (o, sz) => { const k = Number(o); return (k in m3 && k !== 'log') ? BigInt(m3[k]) : rd0(o, sz); };
    w.write = (o, v, sz) => { const k = Number(o) - 0x200000; if (k === 0x10030 || k === 0x1003c) { m3[k] = (Number(v) & 1) ? 0x20001 : 0; if (m3.log.length < 64) m3.log.push([Number(m.icount), k, Number(v)]); return; } return wr0(o, v, sz); };
  }
  if (out.aic && out['disp0#0'] && (opts.dispVsync || (typeof process !== 'undefined' && process.env && process.env.DISP_VSYNC === '1'))) { const pe = (typeof process !== 'undefined' && process.env) || {}; out.dispVsync = makeDispVsync(m, out.aic, out['disp0#0'], { period: pe.DISP_VSYNC_PERIOD ? Number(pe.DISP_VSYNC_PERIOD) : undefined, start: pe.DISP_VSYNC_START ? Number(pe.DISP_VSYNC_START) : undefined, mask: pe.DISP_VSYNC_MASK ? Number(pe.DISP_VSYNC_MASK) : undefined }); }
  // Display scanout helper (inert unless called); its register block only with opts.displayScanout / DISP_SCANOUT=1.
  out.display = makeDisplay(m, opts.framebuffer);
  if (opts.displayScanout || (typeof process !== 'undefined' && process.env && process.env.DISP_SCANOUT === '1')) { out.displayRegs = makeDisplayRegs(m, out.display); m.addDevice(out.displayRegs); }
  // Last, so that every other device keeps its place in saves made before the touch screen existed (a save holds devices by position).
  if (pack.touchModel && out.aic) {
    const tm = pack.touchModel, g = nodeRegs(pack, tm.gpioNode, armIoBase), r = nodeRegs(pack, tm.node, armIoBase);
    if (g && r) {
      out.aopGpio = makeGpio(m, out.aic, g[0][0], g[0][1], { gpioIrqs: tm.gpioIrqs, buttons: [{ name: 'touch-irq', pin: tm.irqPin }] }, log); out.aopGpio.name = 'aop-gpio'; m.addDevice(out.aopGpio);
      out.spi1 = makeSpi(m, out.aic, r[0][0], r[0][1], tm.irq); m.addDevice(out.spi1);
      out.touch = makeTouch(m, v => out.aopGpio.buttons.press('touch-irq', v, true), log); out.spi1.peer = out.touch;
      out.spi1.link = { pa: iova => dart8020(m, out['dart-sio#0'], iova), done: (q, n) => out.sio.pushLater(q.tag | (0x8068n << 16n) | (BigInt(n) << 32n), q.ep, 2000) };
      if (out['gpio#0']) out['gpio#0'].onPin = (p, v) => { if (p === tm.csPin) out.touch.select(!(v & 1)); else if (p === tm.resetPin) out.touch.reset(); };
    }
  }
  // Devices with replies in flight: run in short slices and tick them (core-agnostic; no effect when none is pending).
  // Devices waiting on the host (the page's on-demand disk): the guest does not run at all until they are done, so
  // host latency never becomes guest time (otherwise idle-skip would jump to the I/O timeout while a chunk loads).
  const tickers = Object.values(out).filter(d => d && typeof d.tick === 'function');
  const blockers = Object.values(out).filter(d => d && typeof d.blocked === 'function');
  m.hostBlocked = () => blockers.some(d => d.blocked());
  m.hostStop = () => { if (m.status === 'ready' && m.setStatus) { m.setStatus('wfi'); m.__hostStopped = true; } };
  if ((tickers.length || blockers.length) && !m.__ticked) {
    const rawRun = m.run.bind(m); m.__ticked = true;
    m.run = max => {
      let left = Math.max(0, Math.floor(max)), st = m.status, idleKicks = 0;
      while (left > 0) {
        if (m.hostBlocked()) return m.status;
        if (m.__hostStopped) { m.__hostStopped = false; m.resume(); }
        const pend = tickers.some(d => d.pending());
        const before = m.icount; st = rawRun(pend ? Math.min(left, 256) : left);
        const ran = Number(m.icount - before); left -= ran;
        if (pend) for (const d of tickers) d.tick(m.icount);
        if (out.dispVsync) out.dispVsync.slice(Number(m.icount) + Number(m.idleSkip || 0));
        if (ran > 0) idleKicks = 0;
        if (st !== 'ready' || ran <= 0) {
          // CPU idle (WFI) with nothing scheduled to wake it: refresh the display on wall-clock so
          // its vsync IRQ wakes the CPU and rendering continues. Bounded per call so the host loop
          // yields; the outer run loop re-enters and keeps the panel refreshing.
          if (st === 'wfi' && out.dispVsync && idleKicks < (m.__idleKickCap ?? 256) && (m.__idleRefreshMax === undefined || (m.__idleRefreshCount = (m.__idleRefreshCount || 0)) < m.__idleRefreshMax)) { idleKicks++; m.__idleRefreshCount = (m.__idleRefreshCount || 0) + 1; out.dispVsync.idleRefresh(); m.resume(); continue; }
          break;
        }
      }
      return st;
    };
  }
  // GPU coprocessor (pack.gfxCoproc): Apple's GFX firmware on a second emulated ARM64 core, started by a RUN write
  // to gfx-asc CPU_CONTROL. Wasm core only, and only when the firmware is present: the local file (Node) or opts.gfxFirmware, bytes
  // from the visitor's IPSW (the page; build_site.mjs serves coproc.js/agx_hw.js through the page's require shim).
  if (pack.gfxCoproc && out.gfx && m.coproc && opts.gfxCoproc !== false && typeof require === 'function') {
    try { out.gfxCpu = require('./coproc.js').attachGfxCoproc(m, out.gfx, pack, Object.assign({ aic: out.aic }, opts), log); } catch (err) { log('gfx coproc: ' + err.message); }
  }
  // microPPL handoff seed. The kernel's UAT PPL validates [gfx-handoff-base + 8] == 0x4b1d000000000002, a header the GFX
  // firmware's microPPL init writes into the page named by its PplB boot tag. When no firmware coprocessor is attached
  // (the browser page: coproc.js is Node-only and the Apple firmware is not shipped) nothing writes it and the kernel panics
  // "UAT PPL: Invalid microPPL magic value found in the handoff region ... Actual: 0x0". Write what the firmware would.
  if (pack.gfxCoproc && !out.gfxCpu && typeof m.loadBytes === 'function' && opts.gfxHandoffSeed !== false) {
    try {
      const ppl = pack.gfxCoproc.bootTags && pack.gfxCoproc.bootTags.PplB;
      if (typeof ppl === 'string' && /^0x/i.test(ppl)) {
        const hdr = new Uint8Array(8); new DataView(hdr.buffer).setBigUint64(0, 0x4b1d000000000002n, true);
        m.loadBytes(BigInt(ppl) + 8n, hdr);
        log('gfx handoff: no firmware coprocessor, seeded microPPL magic at PA 0x' + (BigInt(ppl) + 8n).toString(16));
      }
    } catch (err) { log('gfx handoff seed: ' + err.message); }
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { attachDevices, makeDisplay, makeAIC, makeLogged, makeAscIop, makeNvme, makeCowDisk, makeGptDisk, packBlocks, unpackBlocks };
if (typeof module !== 'undefined') module.exports.__p256 = { p256mul, P256, be32, fromBE };
if (typeof module !== 'undefined') module.exports.__sepOS = sepOS;
if (typeof module !== 'undefined') module.exports.__makeSpmi = makeSpmi;
if (typeof module !== 'undefined') module.exports.__touch = { makeTouch, makeSpi };
if (typeof module !== 'undefined') module.exports.__pcie = { makeApcie, makePcieConfig };
