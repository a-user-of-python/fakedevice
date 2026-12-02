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
      dev.wh = dev.wh || new Map(); const hk = (off >> 4 << 4).toString(16); dev.wh.set(hk, (dev.wh.get(hk) || 0) + 1); if (!dev.wl) dev.wl = []; if (off >= 0x4000 || (off >= 0x3600 && off < 0x3700)) dev.wl.push(off.toString(16) + '=' + v.toString(16));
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
function makeLogged(name, base, size, initial) {
  const regs = new Map(Object.entries(initial || {}).map(([k, v]) => [Number(k), BigInt(v)]));
  const log = [];
  return {
    name, base, size, log, regs,
    read(off, sz) { const o = Number(off); const v = regs.get(o) || 0n; if (log.length < 4096) log.push(["r", o, sz, v]); return v; },
    write(off, val, sz) { const o = Number(off); regs.set(o, val); if (log.length < 4096) log.push(["w", o, sz, val]); },
    snapshot() { return { regs: [...regs], log: log.slice() }; },
    restore(s) { regs.clear(); for (const [k, v] of Object.entries(initial || {})) regs.set(Number(k), BigInt(v)); for (const [k, v] of s.regs) regs.set(k, v); log.length = 0; log.push(...s.log); },
  };
}

// PMGR (power manager). Power-state registers: software writes the TARGET state in bits 3:0
// and polls the ACTUAL state in bits 7:4 (Asahi/m1n1 pmgr documentation). The block settles
// immediately: a written value reads back with ACTUAL = TARGET. Unwritten registers read 0.
// One model spans every pmgr reg window; accesses are counted per window for diagnosis.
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
      if (!regs.has(a) && reset.has(a)) { const r0 = reset.get(a); counts.set(a, (counts.get(a) || 0) + 1); log.push(['r', Number(a), sz, r0]); if (log.length > 4096) log.shift(); return r0; }
      const v = regs.get(a) || 0n;
      const r = (v & ~0xF0n) | ((v & 0xFn) << 4n);
      counts.set(a, (counts.get(a) || 0) + 1); log.push(['r', Number(a), sz, r]); if (log.length > 4096) log.shift();
      return r;
    },
    write(off, val, sz) {
      const a = lo + BigInt(off); if (!inWin(a)) return;
      regs.set(a, val); counts.set(a, (counts.get(a) || 0) + 1); log.push(['w', Number(a), sz, val]); if (log.length > 4096) log.shift();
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
  // Control-register offsets (pack data): ascwrap-v2 polls 0x810c, one generation below M1's 0x8110/0x8114.
  const A2I_CTRL = opts.a2iCtrl ?? 0x8110, I2A_CTRL = opts.i2aCtrl ?? 0x8114;
  const L = (...a) => { log.push(a); if (log.length > 4096) log.shift(); };
  const T = (type, rest = 0n) => (BigInt(type) << 52n) | rest;
  const push = (msg, ep) => { q.push([msg, BigInt(ep)]); L('i2a', msg.toString(16), ep); aic.raise(irq, 1); };
  if (opts.helloAtReset !== false) push(T(1, (11n << 16n) | 11n), 0);       // pending HELLO (min 11, max 11)
  function ap2iop(msg, ep) {
    L('a2i', msg.toString(16), Number(ep));
    if (ep !== 0n) return;                                                    // app endpoints: later
    const type = Number((msg >> 52n) & 0xFFn);
    if (type === 8) { if (((msg >> 51n) & 1n) && opts.pwrAckAfterEpmap !== false) push(T(7, 0x20n), 0); }   // EPMAP reply (final) -> IOP reports power ON (H-PWRACK)
    else if (type === 2) {                                                    // HELLO_REPLY -> EPMAP
      let bitmap = 0n; for (const e of appEps) bitmap |= 1n << BigInt(e - 32);
      push(T(8, (1n << 51n) | (1n << 32n) | bitmap), 0);                      // base 1 (eps 32..63), LAST
    } else if (type === 6) push(T(7, msg & 0xFFFFn), 0);                      // IOP power state ack
    else if (type === 0xb) push(T(0xb, msg & 0xFFFFn), 0);                    // AP power state ack
  }
  const dev = {
    name: "asc-iop", base, size, log, q,
    read(off) {
      off = Number(off);
      let v = 0n;
      if (off === 0x44) v = 0x10n;
      else if (off === A2I_CTRL) v = (1n << 17n) | ((regs.get(off) || 0n) & 1n);                        // inbox: empty (consumed at once)
      else if (off === I2A_CTRL) v = (q.length ? BigInt(Math.min(q.length, 15)) << 20n : (1n << 17n)) | ((regs.get(off) || 0n) & 1n);   // outbox: count 23:20, EMPTY 17, enable 0 (AppleA7IOP read path)
      else if (off === 0x8830) v = q.length ? q[0][0] : 0n;
      else if (off === 0x8838) { v = q.length ? (q[0][1] | (BigInt(Math.min(q.length, 15)) << 52n)) : 0n; if (q.length) { q.shift(); if (!q.length) aic.raise(irq, 0); } }   // RECV1: ep | remaining count in bits 55:52 (word-3 bits 23:20)
      else v = regs.get(off) || 0n;
      L('r', off.toString(16), v.toString(16)); return v;
    },
    write(off, val) {
      off = Number(off); L('w', off.toString(16), val.toString(16)); regs.set(off, val);
      if (off === 0x8808) ap2iop(regs.get(0x8800) || 0n, val);
    },
    afterRestore() { aic.raise(irq, q.length ? 1 : 0); },
    snapshot() { return { q: q.slice(), regs: [...regs] }; },
    restore(s) { q.length = 0; q.push(...s.q); regs.clear(); for (const [k, v] of s.regs) regs.set(k, v); aic.raise(irq, q.length ? 1 : 0); },
  };
  return dev;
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
  let intMask = 0, pending = false;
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
    for (const [pa, n] of pages) { for (let i = 0; i < n; i++) wr(pa + BigInt(i), BigInt(data[off + i]), 1); off += n; }
  }
  function identifyCtrl() {
    const b = new Uint8Array(4096), dv = new DataView(b.buffer);
    dv.setUint16(0, 0x106b, true);                                   // VID Apple
    const put = (o, str, n) => { for (let i = 0; i < n; i++) b[o + i] = i < str.length ? str.charCodeAt(i) : 0x20; };
    put(4, "FAKEDEVICE0000000001", 20); put(24, "APPLE SSD AP0128N (emulated)", 40); put(64, "1.0", 8);
    b[77] = 5;                                                        // MDTS 2^5 pages
    dv.setUint32(80, 0x00010300, true);                               // VER 1.3
    b[512] = 0x66; b[513] = 0x44;                                     // SQES / CQES
    dv.setUint32(516, (opts.namespaces || [1]).length, true);         // NN
    return b;
  }
  function identifyNs(nsid) {
    const b = new Uint8Array(4096), dv = new DataView(b.buffer);
    const nb = nsid === 1 ? blocks : 256n;
    dv.setBigUint64(0, nb, true); dv.setBigUint64(8, nb, true); dv.setBigUint64(16, nb, true);
    b[26] = 0; dv.setUint32(128, lbaShift << 16, true);              // FLBAS 0, LBAF0: 4 KiB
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
  function exec(sqid, entry) {
    const opc = Number(m.readPhys(entry, 1)), cid = Number((m.readPhys(entry, 4) >> 16n) & 0xFFFFn);
    const nsid = Number(m.readPhys(entry + 4n, 4)), prp1 = rd64(entry + 24n), prp2 = rd64(entry + 32n);
    const cdw10 = Number(m.readPhys(entry + 40n, 4)), cdw11 = Number(m.readPhys(entry + 44n, 4)), cdw12 = Number(m.readPhys(entry + 48n, 4));
    L('cmd', sqid, opc.toString(16), cid, nsid, cdw10.toString(16), cdw11.toString(16));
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
        dmaWrite(prp1, prp2, nsid === 1 ? readBlocks(slba, nlb) : new Uint8Array(nlb << lbaShift));
      } else if (opc === 0x01) status = 0x0B4 >> 0 ? (0x2 << 8) | 0x0 : 0;   // Write: refused (read-only device)
      else if (opc === 0x00) {}                                      // Flush
    }
    complete(cqid, sqid, cid, status, result);
  }
  function admin(tail) {                                             // standard doorbell: process ASQ up to tail
    const asq = regs.get(0x28) || 0n, n = Number(((regs.get(0x24) || 0n) & 0xFFFn)) + 1;
    while (st.asqTail !== tail) { st.sqHead[0] = (st.asqTail + 1) % n; exec(0, asq + BigInt(st.asqTail * 64)); st.asqTail = (st.asqTail + 1) % n; }
  }
  const dev = {
    name: "nvme", base, size, log, regs, st,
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
    snapshot() { return { regs: [...regs], st: JSON.parse(JSON.stringify(st, (k, v) => typeof v === 'bigint' ? 'B' + v : v)) }; },
    restore(s) { regs.clear(); for (const [k, v] of s.regs) regs.set(k, v); },
  };
  return dev;
}

function attachDevices(m, pack, log = () => {}) {
  const armIoBase = BigInt(pack.armIo.regAddress);
  const out = {};
  if (pack.aic) {
    out.aic = makeAIC(m, armIoBase + BigInt(pack.aic.regOffset), BigInt(pack.aic.regSize), pack.aic.numIrqs || 896, log);
    m.addDevice(out.aic);
  }
  // Every reg window of every mirrored node becomes a logged window until a model claims it.
  for (const n of pack.armIoMirror || []) {
    const reg = (n.props.find(p => p.name === "reg") || {}).hex || "";
    const b = Buffer.from(reg, "hex");
    if (n.name === "pmgr") {
      const wins = [];
      for (let i = 0; i + 16 <= b.length; i += 16) wins.push([armIoBase + b.readBigUInt64LE(i), b.readBigUInt64LE(i + 8)]);
      out.pmgr = makePmgr("pmgr", wins, (pack.pmgrModel || {}).resetValues); m.addDevice(out.pmgr); continue;
    }
    for (let i = 0; i + 16 <= b.length; i += 16) {
      const a = b.readBigUInt64LE(i), s = b.readBigUInt64LE(i + 8);
      const d = makeLogged(n.name + "#" + (i / 16), armIoBase + a, s, ((pack.iopModel || {}).windowResets || {})[n.name + "#" + (i / 16)]);
      if (pack.iopModel && pack.iopModel.node === n.name && i === 0) d.claims = () => false;   // the IOP model owns window 0
      if (pack.nvmeModel && pack.nvmeModel.node === n.name && i / 16 === pack.nvmeModel.regIndex) d.claims = () => false;   // the NVMe model owns this window
      out[d.name] = d; m.addDevice(d);
    }
  }
  if (pack.iopModel && out.aic) {
    const n = (pack.armIoMirror || []).find(x => x.name === pack.iopModel.node);
    const b = Buffer.from((n.props.find(p => p.name === "reg") || {}).hex || "", "hex");
    out.iop = makeAscIop(m, out.aic, armIoBase + b.readBigUInt64LE(0), b.readBigUInt64LE(8), pack.iopModel.mailboxIrq, pack.iopModel);
    m.addDevice(out.iop);
  }
  if (pack.nvmeModel && out.aic) {
    const n = (pack.armIoMirror || []).find(x => x.name === pack.nvmeModel.node);
    const b = Buffer.from((n.props.find(p => p.name === "reg") || {}).hex || "", "hex");
    const i = pack.nvmeModel.regIndex * 16;
    out.nvme = makeNvme(m, out.aic, armIoBase + b.readBigUInt64LE(i), b.readBigUInt64LE(i + 8), pack.nvmeModel.irq, pack.nvmeModel);
    m.addDevice(out.nvme);
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { attachDevices, makeAIC, makeLogged, makeAscIop, makeNvme };
