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
// Nothing here answers the RTKit mailbox for the firmware: the scripted model (pack.gfxModel) still does.
// The firmware is Apple's and is read only from the local, git-ignored path; absent file = no coprocessor.
const fs = require('fs'), path = require('path');

// rkosftab container: 'rkosftab' at 0x20, u32 count at 0x28, then 16-byte entries {tag, offset, size, 0} from 0x30.
function parseRkosftab(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length >= 0x30 && Buffer.from(buf.subarray(0x20, 0x28)).toString('latin1') === 'rkosftab') {
    const n = dv.getUint32(0x28, true), out = [];
    for (let i = 0; i < n; i++) {
      const e = 0x30 + 16 * i;
      out.push({ tag: Buffer.from(buf.subarray(e, e + 4)).toString('latin1'), offset: dv.getUint32(e + 4, true), size: dv.getUint32(e + 8, true) });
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
      const name = Buffer.from(buf.subarray(off + 8, off + 24)).toString('latin1').replace(/\0+$/, '');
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
  for (const [tag, spec] of Object.entries(tags)) {
    const key = Buffer.from(tag.split('').reverse().join(''), 'latin1'), buf = Buffer.from(img.buffer, img.byteOffset, img.length);
    for (let at = buf.indexOf(key); at >= 0; at = buf.indexOf(key, at + 1)) {
      const len = buf.readUInt32LE(at + 4); if (![1, 2, 4, 8].includes(len)) continue;
      const v = typeof spec === 'string' && spec.startsWith('carve+') ? base + BigInt(spec.slice(6)) : BigInt(spec);
      for (let i = 0; i < len; i++) img[at + 8 + i] = Number((v >> BigInt(8 * i)) & 0xFFn);
      log('gfx coproc: boot tag ' + tag + ' (' + segName + ' +0x' + at.toString(16) + ', ' + len + ' bytes) = 0x' + v.toString(16));
      break;
    }
  }
}

// Loads the firmware into RAM. Returns { entry (phys), segs: [{name, va, pa, size}], base } or null if absent.
function loadGfxFirmware(m, cfg, root, log = () => {}) {
  const file = path.isAbsolute(cfg.firmware) ? cfg.firmware : path.join(root, cfg.firmware);
  if (!fs.existsSync(file)) { log('gfx coproc: no firmware at ' + file + ' (skipped)'); return null; }
  const buf = new Uint8Array(fs.readFileSync(file));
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
    patchBootTags(img, cfg.bootTags || {}, base, log, s.name);
    m.loadBytes(pa, img);
    out.push({ name: s.name, va: s.vmaddr, pa, size: s.vmsize });
  }
  const entry = base + (pc - vbase);
  log('gfx coproc: firmware ' + path.basename(file) + ' loaded, ' + out.map(s => s.name + ' va 0x' + s.va.toString(16) + ' -> pa 0x' + s.pa.toString(16) + ' +0x' + s.size.toString(16)).join(', ') + '; entry pa 0x' + entry.toString(16));
  return { entry, segs: out, base, vbase };
}

function attachGfxCoproc(m, asc, pack, opts = {}, log = () => {}) {
  const cfg = pack.gfxCoproc, root = path.join(__dirname, '..');
  if (!m.coproc || !m.runCoproc) return null;                         // the emu.js core has no second context
  const fw = loadGfxFirmware(m, cfg, root, log);
  if (!fw) return null;
  const ratio = Number(process.env.GFX_RATIO || cfg.ratio || 1);
  const trace = { mmio: [], firstPcs: [], exc: [], wfis: 0 };
  const g = { fw, running: false, started: 0, icount: 0, status: 'reset', cpuControl: 0n, trace, slices: 0 };
  const MAXLOG = 4096;
  m.coproc.onMmio = (rw, addr, size, val, d) => {
    if (trace.mmio.length < MAXLOG) trace.mmio.push([rw, addr, size, val, g.icount, d ? d.name : null]);
  };
  asc.cpuControl = () => g.cpuControl | (g.running ? 0x10n : 0n);
  asc.onCpuControl = (val) => {
    g.cpuControl = val & ~0x10n;
    if ((val & 0x10n) && !g.running) start(); else if (!(val & 0x10n) && g.running) { g.running = false; g.status = 'halted-by-ap'; }
  };
  function start() {
    m.resetCoproc();
    m.runCoproc(0, c => {                                              // set the reset state while the context is live
      if (cfg.midr || process.env.GFX_MIDR) c.sysregs.set('3,0,0,0,0', BigInt(process.env.GFX_MIDR || cfg.midr));   // the core's identity (startup panics on an unknown part)
      c.pc = fw.entry; c.regs[0] = BigInt(cfg.bootArg || 0); c.sp = 0n;
      c.exports.krnl_set_state(0, 1n); c.exports.krnl_set_state(1, 1n); c.exports.krnl_set_state(3, 0x3C0n); c.exports.krnl_set_state(4, 0n);
    });
    g.running = true; g.started = m.icount; g.status = 'ready';
    log('gfx coproc: RUN at AP icount ' + m.icount + ', pc 0x' + fw.entry.toString(16));
  }
  g.start = start;
  let lastExc = 0;
  g.step = n => {
    if (!g.running) return 'idle';
    const st = m.runCoproc(n, c => {
      g.icount = c.icount; g.pc = c.pc;
      const ex = c.exceptions;
      if (ex !== lastExc) {
        if (trace.exc.length < 64) trace.exc.push({ n: ex, icount: c.icount, pc: c.pc, el: c.curEl,
          esr: c.sysregs.get('3,0,5,2,0'), elr: c.sysregs.get('3,0,4,0,1'), far: c.sysregs.get('3,0,6,0,0'), vbar: c.sysregs.get('3,0,12,0,0') });
        lastExc = ex;
      }
      if (trace.firstPcs.length < 2048) for (const p of c.lastPcs(64)) if (trace.firstPcs.length < 2048 && trace.firstPcs[trace.firstPcs.length - 1] !== p) trace.firstPcs.push(p);
      g.mmuOn = c.mmuOn; g.el = c.curEl;
    });
    g.slices++; g.status = st; trace.wfis = m.coproc.wfis || 0;
    if (st === 'halted' || st === 'trap' || st === 'undefined') { g.running = false; log('gfx coproc: stopped (' + st + ') at pc 0x' + (g.pc || 0n).toString(16)); }
    return st;
  };
  // Time slicing: wrap run() (outermost, after attachDevices' tick wrapper).
  const apRun = m.run.bind(m);
  m.run = max => {
    if (!g.running) return apRun(max);
    const before = m.icount, st = apRun(max);
    const ran = Math.max(m.icount - before, 1000);                    // an AP in WFI still lets the GPU run
    g.step(Math.floor(ran * ratio));
    return st;
  };
  if (opts.gfxStartNow || process.env.GFX_START === '1') start();    // debug: start without waiting for the AP's RUN write
  return g;
}

module.exports = { attachGfxCoproc, loadGfxFirmware, parseRkosftab, parseMachO64 };
