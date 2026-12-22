"use strict";
// Drop-in replacement for emu.js createMachine() backed by the Rust/WASM core.
// Synchronous (CommonJS), so boot.js, devices.js, snap.cjs and run.cjs use it unchanged:
//   const m = require('./wasm_machine.cjs').createMachine(onUart, onLog);
// Devices, the UART and the MMIO log live here in JS with emu.js's exact lookup order
// (devices first, then the UART, then the unknown-MMIO log); the core sends every MMIO
// access here (state 13 = host_mmio). Devices may raise the IRQ line or touch RAM from
// inside an access; the core re-reads the line after each one.
const fs = require("fs"), path = require("path");

const DRAM_BASE = 0x800000000n, DRAM_END = 0x1000000000n;
const UART_BASE = 0x235200000n, UART_UTXH = 0x20n, UART_URXH = 0x24n, UART_UTRSTAT = 0x10n;
const M64 = (1n << 64n) - 1n;
const STATUS = ["ready", "halted", "trap", "undefined", "wfi"];
const u = v => BigInt.asUintN(64, v);
const i64 = v => BigInt.asIntN(64, BigInt(v));
const WASM = process.env.KRNL_WASM || path.join(__dirname, "../wasm/target/wasm32-unknown-unknown/release/krnl_core.wasm");
let module_ = null;

// Compiles page modules away from the emulator's thread. V8 compiles a wasm function when it is first called, about a millisecond for a
// page, and the code belongs to the module, whichever thread it runs on: so the worker calls every function once, over a memory of its own
// and with nothing to do, before the module comes back. That memory must reach as far as such a call looks (krnl_jit_span): a trap in a
// worker crashes the renderer (Chromium 159).
const JIT_WORKER = `(port, post) => { port(({ id, bytes, span }) => {
  try {
    const mod = new WebAssembly.Module(bytes), mem = new WebAssembly.Memory({ initial: span + 65535 >>> 16 }), no = () => 0;
    const x = new WebAssembly.Instance(mod, { env: { mem, step: no, cond: no, simd: no, go: no } }).exports;
    for (const k in x) try { x[k](0, 0); } catch (_) {}
    post({ id, mod });
  } catch (e) { post({ id, err: String(e) }); }
}); }`;
let compiler;                                      // { post(message), poll() }, or null where there are no workers
let lastJob = 0; const jobs = new Map();         // id -> done(module or null)
function startCompiler() {
  const done = r => { const f = jobs.get(r.id); if (f) { jobs.delete(r.id); f(r.mod || null, r.err); } };
  const lost = () => { compiler = null; for (const [id, f] of [...jobs]) { jobs.delete(id); f(null); } };
  try {
    if (typeof Worker === "function") {
      const url = URL.createObjectURL(new Blob(["(" + JIT_WORKER + ")(f => { onmessage = e => f(e.data); }, m => postMessage(m))"], { type: "text/javascript" }));
      const w = new Worker(url); w.onmessage = e => done(e.data); w.onerror = lost;
      return { post: m => w.postMessage(m, [m.bytes.buffer]), poll() {} };          // the answers come between run slices
    }
    if (process.env.KJIT_WORKER !== "0") return nodeCompiler(done, lost);   // Node only
  } catch (_) {}
  return null;
}
function nodeCompiler(done, lost) { const { Worker, MessageChannel, receiveMessageOnPort } = require("worker_threads"), { port1, port2 } = new MessageChannel(); const w = new Worker("const p = require('worker_threads').workerData; (" + JIT_WORKER + ")(f => p.on('message', f), m => p.postMessage(m))", { eval: true, workerData: port2, transferList: [port2], execArgv: [] }); w.on("error", lost); w.unref(); port1.unref(); return { post: m => port1.postMessage(m, [m.bytes.buffer]), poll() { let r; while ((r = receiveMessageOnPort(port1))) done(r.message); } }; }

// Host side of the page JIT (wasm/src/jit.rs). Batches of compiled pages arrive as one module over the core's memory; its functions go
// into the core's function table, where the core calls them by index. exports: () => the core's exports.
function pageJit(exports) {
  const stats = { compiled: 0, ms: 0, bytes: 0, failed: 0 };
  // go(machine, left, f): tail-calls table function f with (machine, left); compiled pages reach each other through it.
  const HUB = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 14, 2, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f, 2, 13, 1, 3, 0x65, 0x6e, 0x76, 3, 0x74, 0x61, 0x62, 1, 0x70, 0, 0,
    3, 2, 1, 1, 7, 6, 1, 2, 0x67, 0x6f, 0, 0, 10, 13, 1, 11, 0, 0x20, 0, 0x20, 1, 0x20, 2, 0x13, 0, 0, 0x0b]);
  let tailCalls = false; try { tailCalls = WebAssembly.validate(HUB); } catch (_) {}
  let env = null;
  function put(mod, slots) {
    const e = exports(), t = e.__indirect_function_table;
    if (!env) env = { mem: e.memory, step: e.krnl_jit_step, cond: e.krnl_jit_cond, simd: e.krnl_jit_simd,
      go: tailCalls ? new WebAssembly.Instance(new WebAssembly.Module(HUB), { env: { tab: t } }).exports.go : () => 0 };
    const x = new WebAssembly.Instance(mod, { env }).exports;
    slots.forEach((s, i) => t.set(s, x[i]));
    stats.compiled++;
  }
  function failed(err) { if (!stats.failed++) console.warn("page JIT: " + (err && err.message || err) + " (those pages stay interpreted)"); }
  const imports = {
    host_jit_table: n => exports().__indirect_function_table.grow(n),
    // 0: failed, 1: the functions are in their slots, 2: krnl_jit_ready will say when they are
    host_jit: (ptr, len, at, n) => {
      const t0 = performance.now(), e = exports();
      const bytes = new Uint8Array(e.memory.buffer, ptr >>> 0, len).slice(), slots = [...new Uint32Array(e.memory.buffer, at >>> 0, n)];
      stats.bytes += len;
      if (compiler === undefined) compiler = startCompiler();
      try {
        if (!compiler) { put(new WebAssembly.Module(bytes), slots); return 1; }
        const id = ++lastJob;
        jobs.set(id, (mod, err) => {
          const t1 = performance.now(); let ok = 0;
          try { if (mod) { put(mod, slots); ok = 1; } else failed(err || "the compiler thread stopped"); } catch (x) { failed(x); }
          for (const s of slots) e.krnl_jit_ready(s, ok);
          stats.ms += performance.now() - t1;
        });
        compiler.post({ id, bytes, span: e.krnl_jit_span() });
        return 2;
      } catch (err) { failed(err); return 0; }
      finally { stats.ms += performance.now() - t0; }
    },
    host_jit_drop: f => exports().__indirect_function_table.set(f, null),   // a module's code goes once all its functions are dropped
  };
  return { imports, stats, tailCalls };
}

function createMachine(onUart = () => {}, onLog = () => {}) {
  if (!module_) { const bin = fs.readFileSync(WASM); module_ = new WebAssembly.Module(bin); module_.hash = require("crypto").createHash("sha1").update(bin).digest("hex"); }
  const devices = [], mmioLog = new Map(), uartRxQueue = [];
  let irqPin = false;
  // Second CPU context (a coprocessor sharing RAM): while it is live (ctx 1) its MMIO goes to its own
  // device map (cp.devices, its address space) and its IRQ line is cp.irqPin.
  let ctx = 0;
  const cp = { devices: [], mmioLog: new Map(), irqPin: false, onMmio: null };
  function cpFind(addr) { for (const d of cp.devices) if (addr >= d.base && addr < d.base + d.size) return d; return null; }
  function cpRead(addr, size) {
    const d = cpFind(addr); const v = d ? (d.read(addr - d.base, size) & M64) : 0n;
    if (!d) { const k = "0x" + addr.toString(16); cp.mmioLog.set(k, (cp.mmioLog.get(k) || 0) + 1); }
    if (cp.onMmio) cp.onMmio('r', addr, size, v, d);
    return v;
  }
  function cpWrite(addr, val, size) {
    const d = cpFind(addr); if (d) d.write(addr - d.base, val, size);
    else { const k = "0x" + addr.toString(16); cp.mmioLog.set(k, (cp.mmioLog.get(k) || 0) + 1); }
    if (cp.onMmio) cp.onMmio('w', addr, size, val, d);
  }
  function findDev(addr) { for (const d of devices) if (addr >= d.base && addr < d.base + d.size && (!d.claims || d.claims(addr))) return d; return null; }
  function mmioRead(addr, size) {
    const d = findDev(addr);
    if (d) return d.read(addr - d.base, size) & M64;
    if (addr >= UART_BASE && addr < UART_BASE + 0x1000n) {
      if (addr - UART_BASE === UART_UTRSTAT) return 0x6n | (uartRxQueue.length ? 1n : 0n);
      if (addr - UART_BASE === UART_URXH) return BigInt(uartRxQueue.length ? uartRxQueue.shift() : 0);
      return 0n;
    }
    const k = "0x" + addr.toString(16);
    mmioLog.set(k, (mmioLog.get(k) || 0) + 1);
    return 0n;
  }
  function mmioWrite(addr, val, size) {
    const d = findDev(addr);
    if (d) { d.write(addr - d.base, val, size); return; }
    if (addr >= UART_BASE && addr < UART_BASE + 0x1000n) {
      if (addr - UART_BASE === UART_UTXH) onUart(Number(val & 0xFFn));
      return;
    }
    const k = "0x" + addr.toString(16);
    mmioLog.set(k, (mmioLog.get(k) || 0) + 1);
  }
  const jit = pageJit(() => e);
  const instance = new WebAssembly.Instance(module_, { env: {
    host_uart_tx: b => onUart(b),
    host_mmio_read: (a, s) => i64(ctx ? cpRead(u(a), s) : mmioRead(u(a), s)),
    host_mmio_write: (a, v, s) => ctx ? cpWrite(u(a), u(v), s) : mmioWrite(u(a), u(v), s),
    host_irq_pin: () => ((ctx ? cp.irqPin : irqPin) ? 1 : 0),
    ...jit.imports,
  } });
  const e = instance.exports;
  e.krnl_reset();
  e.krnl_set_state(13, 1n);
  // Pages chain into each other by tail calls where the engine has them.
  let jitOn = true;
  if (process.env.KJIT === '0') jitOn = false;   // Node only: interpreter alone
  if (jitOn) { e.krnl_set_state(15, 1n); if (jit.tailCalls) e.krnl_set_state(19, 1n); }
  if (process.env.POLLSKIP) e.krnl_set_state(20, BigInt(process.env.POLLSKIP));   // poll fast-forward chunk (virtual-time units); opt-in, shifts icount milestones
  const isRam = a => a >= DRAM_BASE && a < DRAM_END;
  const sizeMask = s => (s >= 8 ? M64 : (1n << BigInt(8 * s)) - 1n);
  const sysKey = str => { const [a, b, c, d, f] = String(str).split(",").map(Number); return (a << 14) | (b << 11) | (c << 7) | (d << 3) | f; };
  const keyStr = k => [k >> 14, (k >> 11) & 7, (k >> 7) & 15, (k >> 3) & 15, k & 7].join(",");
  function sysKeys() { const n = e.krnl_sysreg_keys(); return [...new Uint32Array(e.memory.buffer.slice(e.krnl_buf_ptr() >>> 0, (e.krnl_buf_ptr() >>> 0) + 4 * n))]; }
  const sysregs = {
    get: k => { const key = sysKey(k); return sysKeys().includes(key) ? u(e.krnl_get_sysreg(key)) : undefined; },
    set: (k, v) => { e.krnl_set_sysreg(sysKey(k), i64(v)); return sysregs; },
    has: k => sysKeys().includes(sysKey(k)),
    *entries() { for (const k of sysKeys()) yield [keyStr(k), u(e.krnl_get_sysreg(k))]; },
    [Symbol.iterator]() { return sysregs.entries(); },
    get size() { return e.krnl_sysreg_keys(); },
  };
  const regs = new Proxy(new Array(31).fill(0n), {
    get(t, p, r) { if (typeof p === "string" && /^\d+$/.test(p)) { const i = +p; return i < 31 ? u(e.krnl_get_x(i)) : undefined; } return Reflect.get(t, p, r); },
    set(t, p, v) { if (typeof p === "string" && /^\d+$/.test(p)) { if (+p < 31) e.krnl_set_x(+p, i64(v)); return true; } return Reflect.set(t, p, v); },
  });
  function loadBytes(addr, bytes) {
    if (isRam(addr) && isRam(addr + BigInt(bytes.length - 1))) {
      const CH = 1 << 24;                          // copy through the core's buffer in 16 MB pieces
      for (let off = 0; off < bytes.length; off += CH) {
        const part = bytes.subarray ? bytes.subarray(off, off + CH) : Uint8Array.from(bytes.slice(off, off + CH));
        const p = e.krnl_buf(part.length) >>> 0;
        new Uint8Array(e.memory.buffer, p, part.length).set(part);
        e.krnl_load(i64(addr + BigInt(off)));
      }
      return;
    }
    for (let i = 0; i < bytes.length; i++) writeMem(addr + BigInt(i), BigInt(bytes[i]), 1);
  }
  const readMem = (addr, size) => u(e.krnl_read_mem(i64(addr), size)) & sizeMask(size);
  const writeMem = (addr, val, size) => e.krnl_write_mem(i64(addr), i64(BigInt(val) & sizeMask(size)), size);
  const readPhys = (addr, size) => u(e.krnl_read_phys(i64(addr), size)) & sizeMask(size);
  const writePhys = (addr, val, size) => e.krnl_write_phys(i64(addr), i64(BigInt(val) & sizeMask(size)), size);
  const st = i => u(e.krnl_get_state(i));
  return {
    core: "wasm", exports: e,
    loadBytes, readMem, writeMem, readPhys, writePhys, sysregs, regs,
    readBlock(addr, len) { const p = e.krnl_dump(i64(addr), len) >>> 0; return new Uint8Array(e.memory.buffer, p, len); },   // RAM view, valid until the next core call
    peekQuiet(addr, len) {                       // backdoor reads that never disturb the CPU state
      const out = new Uint8Array(len), s = e.krnl_status();
      for (let i = 0; i < len; i++) out[i] = Number(readMem(addr + BigInt(i), 1));
      e.krnl_set_status(s);
      return out;
    },
    get pc() { return u(e.krnl_get_pc()); }, set pc(v) { e.krnl_set_pc(i64(v)); },
    get sp() { return u(e.krnl_get_sp()); }, set sp(v) { e.krnl_set_sp(i64(v)); },
    get status() { return STATUS[e.krnl_status()]; },
    get trapInfo() { return this.status === "ready" ? "" : this.status + " at PC 0x" + this.pc.toString(16) + " insn 0x" + (e.krnl_last_insn() >>> 0).toString(16); },
    get icount() { return Number(e.krnl_icount()); },
    get mmioLog() { return mmioLog; },
    get mmuOn() { return st(4) !== 0n; },
    get curEl() { return Number(st(0)); },
    get daif() { return Number(st(3)); },
    get inGL() { return st(5) !== 0n; },
    get gxfEnters() { return Number(st(10)); },
    get exceptions() { return Number(st(8)); },
    get asyncExceptions() { return Number(st(9)); },
    get idleSkip() { return Number(st(7)); },
    get vtime() { return this.icount + this.idleSkip; },
    get idleLoopSkips() { return Number(e.krnl_idle_loop_skips()); },
    get mmuStats() { const g = i => Number(e.krnl_mmu_stat(i)); return { tlbHits: g(0), tlbMisses: g(1), walks: g(2), walkFaults: g(3), invalidations: g(4) }; },
    lastPcs(n) { const k = Math.min(n === undefined ? 64 : n, 64), out = []; for (let i = 0; i < k; i++) { const v = BigInt.asUintN(64, e.krnl_pc_ring(i)); if (v) out.push(v); } return out.reverse(); },   // run-loop dispatch PCs: block entries + single steps
    caps: { lastPcs: true, lastPcsGranularity: 'dispatch (block entry or single step)', snapshot: true, excTrace: false, execTrace: false },
    get ticksPerInsn() { return Number(st(11)); },
    get tickDiv() { return Number(st(16)); },
    setTicksPerInsn(n) { e.krnl_set_state(11, BigInt(n)); },
    setTickDiv(n) { e.krnl_set_state(16, BigInt(n)); },
    setIdlePc(v) { if (v === null || v === undefined) e.krnl_set_idle_pc(0n, 0); else e.krnl_set_idle_pc(i64(v), 1); },
    advanceIdle(n) { e.krnl_set_state(7, BigInt(Number(st(7)) + Math.max(0, Math.floor(n)))); },   // bump idle_skip (virtual idle time) so the display clock can tick while the CPU has no scheduled wake
    get nzcv() { return e.krnl_get_nzcv(); },
    get devices() { return devices; },
    addDevice(d) { devices.push(d); },
    setIrqPin(b) { irqPin = !!b; if (!ctx) e.krnl_set_state(6, irqPin ? 1n : 0n); },
    // ---- coprocessor context (wasm/src/lib.rs CpuCtx): shares RAM with the AP, own registers/sysregs/MMIO map ----
    coproc: cp,
    get ctx() { return ctx; },
    swapCtx() { ctx = e.krnl_ctx_swap(); e.krnl_set_state(6, (ctx ? cp.irqPin : irqPin) ? 1n : 0n); return ctx; },
    resetCoproc() { if (ctx) this.swapCtx(); e.krnl_ctx_reset(); },
    setCoprocIrq(b) { cp.irqPin = !!b; if (ctx) e.krnl_set_state(6, cp.irqPin ? 1n : 0n); },
    // Run the coprocessor for up to n instructions, then return to the AP. Returns its status.
    // inspect(m), if given, runs while the coprocessor is still live (pc, regs, sysregs, lastPcs are its own).
    runCoproc(n, inspect) {
      if (ctx) throw new Error("runCoproc: coprocessor already live");
      this.swapCtx();
      let st;
      // WFI: the core returns at once with status wfi; architecturally a WFI may wake spuriously,
      // so the next slice resumes it (cp.wfis counts them; the timer/IRQ is re-checked by the run loop).
      if (e.krnl_status() === 4) { e.krnl_set_status(0); cp.wfis = (cp.wfis || 0) + 1; }
      try { st = e.krnl_status() === 0 ? STATUS[e.krnl_run(BigInt(Math.max(0, Math.floor(n))))] : STATUS[e.krnl_status()]; if (inspect) inspect(this); }
      finally { this.swapCtx(); }
      return st;
    },
    // Save/restore: both CPU contexts and RAM from the core plus the JS side (IRQ lines, UART rx, devices' own snapshot(), m.snapExtras).
    // Restore into a machine built the same way (same pack, devices and env). Compiled pages
    // are not saved; the page JIT compiles them again.
    // lazy: chunks is an iterator over live memory instead of a copy (snap.cjs streams it to disk; don't run the core meanwhile).
    snapshot(lazy) {
      // Portable format: the CPUs' architectural state plus RAM by physical address, so a later core build can restore it too.
      // Caches and the TLB are not saved; they refill.
      const al = e.krnl_arch_save(), arch = new Uint8Array(e.memory.buffer, (e.krnl_buf_ptr() >>> 0), al).slice();
      const n = e.krnl_ram_pages(), list = new BigUint64Array(e.memory.buffer.slice(e.krnl_buf_ptr() >>> 0, (e.krnl_buf_ptr() >>> 0) + 16 * n));
      const live = function* () {
        const mem = new Uint8Array(e.memory.buffer);
        for (let i = 0; i < n;) {        // runs of adjacent non-zero pages, up to 64 KiB
          const pg = list[2 * i], ptr = Number(list[2 * i + 1]); let k = 1;
          while (k < 16 && i + k < n && list[2 * (i + k)] === pg + BigInt(k) && Number(list[2 * (i + k) + 1]) === ptr + 4096 * k) k++;
          const c = mem.subarray(ptr, ptr + 4096 * k); i += k;
          if (c.some(x => x !== 0)) yield [Number(pg) * 4096, lazy ? c : c.slice()];
        }
      };
      const chunks = lazy ? live() : [...live()];
      return { core: 'wasm', arch, build: module_.hash, chunks, irqPin, ctx, cpIrq: cp.irqPin, uartRx: uartRxQueue.slice(),
        mmioLog: [...mmioLog], devices: devices.map(d => d.snapshot ? d.snapshot() : null),
        cpDevices: cp.devices.map(d => d.snapshot ? d.snapshot() : null),
        extras: (this.snapExtras || []).map(x => [x.name, x.snapshot()]) };
    },
    restore(s) {
      if (s.core !== 'wasm') throw new Error('restore: not a wasm-core snapshot');
      if (s.arch) {
        e.krnl_clear_ram();
        for (const [o, c] of s.chunks) loadBytes(BigInt(o), c);
        new Uint8Array(e.memory.buffer, e.krnl_buf(s.arch.length) >>> 0, s.arch.length).set(s.arch); e.krnl_arch_load();
      } else {                                     // before the portable format: the core's raw memory, only for the same build
        if (s.build && s.build !== module_.hash) throw new Error('restore: snapshot is from another core build (' + s.build.slice(0, 8) + ' vs ' + module_.hash.slice(0, 8) + '): the memory layout may differ');
        const grow = s.memLen - e.memory.buffer.byteLength; if (grow > 0) e.memory.grow(Math.ceil(grow / 65536));
        const mem = new Uint8Array(e.memory.buffer); mem.fill(0);
        for (const [o, c] of s.chunks) mem.set(c, o);
      }
      irqPin = s.irqPin; ctx = s.ctx; cp.irqPin = s.cpIrq; uartRxQueue.length = 0; uartRxQueue.push(...s.uartRx);
      mmioLog.clear(); for (const [k, v] of s.mmioLog) mmioLog.set(k, v);
      s.devices.forEach((ds, i) => { if (ds && devices[i] && devices[i].restore) devices[i].restore(ds); });
      s.cpDevices.forEach((ds, i) => { if (ds && cp.devices[i] && cp.devices[i].restore) cp.devices[i].restore(ds); });
      const ex = new Map((this.snapExtras || []).map(x => [x.name, x]));
      for (const [n, xs] of s.extras) { const x = ex.get(n); if (!x) throw new Error('restore: no extra ' + n); x.restore(xs); }
    },
    queueUartRx(text) { for (const ch of String(text)) uartRxQueue.push(ch.charCodeAt(0) & 0xFF); },
    getV(i) { return u(e.krnl_get_v(i, 0)) | (u(e.krnl_get_v(i, 1)) << 64n); },
    get jitStats() { return { ...jit.stats, ms: Math.round(jit.stats.ms) }; },
    setJit() {},                                  // emu.js's own JIT switch; ours is KJIT
    get jitCompiled() { return jit.stats.compiled; },
    run(max) {
      const s = this.status;
      if (s !== "ready") return s;
      if (compiler && jobs.size) compiler.poll();
      return STATUS[e.krnl_run(BigInt(Math.max(0, Math.floor(max))))];
    },
    resume() { if (this.status === "wfi") e.krnl_set_status(0); },
    setStatus(s) { e.krnl_set_status({ halted: 1, trap: 2, undefined: 3, wfi: 4 }[s] || 0); },
  };
}

module.exports = { pageJit, createMachine, DRAM_BASE, UART_BASE };
