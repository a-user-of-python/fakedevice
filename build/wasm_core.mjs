// Loader for the Rust/WASM core (wasm/ -> krnl_core.wasm). Exposes a small
// machine object whose shape follows emu.js's createMachine where it overlaps.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

const STATUS = ['ready', 'halted', 'trap', 'undefined', 'wfi'];
const M64 = (1n << 64n) - 1n;
const u = v => BigInt.asUintN(64, v);

export async function createWasmMachine(onUart = () => {}, host = {}) {
  let e = null;
  const path = process.env.KRNL_WASM || fileURLToPath(new URL('../wasm/target/wasm32-unknown-unknown/release/krnl_core.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      host_uart_tx: b => onUart(b),
      host_mmio_read: (a, s) => BigInt.asIntN(64, host.mmioRead ? host.mmioRead(u(a), s) : 0n),
      host_mmio_write: (a, v, s) => { if (host.mmioWrite) host.mmioWrite(u(a), u(v), s); },
      // page JIT: a module of compiled pages puts its functions into the core's table (see wasm/src/jit.rs)
      host_jit_table: n => e.__indirect_function_table.grow(n),
      host_jit: (ptr, len) => {
        const mod = new WebAssembly.Module(new Uint8Array(e.memory.buffer, ptr >>> 0, len).slice());
        new WebAssembly.Instance(mod, { env: { mem: e.memory, tab: e.__indirect_function_table, step: e.krnl_jit_step, cond: e.krnl_jit_cond, simd: e.krnl_jit_simd } });
        return 1;
      },
      host_jit_drop: f => e.__indirect_function_table.set(f, null),
      host_irq_pin: () => (host.irqPin ? (host.irqPin() ? 1 : 0) : (e ? Number(e.krnl_get_state(6)) : 0)),
    },
  });
  e = instance.exports;
  const i64 = v => BigInt.asIntN(64, BigInt(v));
  e.krnl_reset();
  return {
    exports: e,
    loadBytes(addr, bytes) {
      const p = e.krnl_buf(bytes.length) >>> 0;
      new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
      e.krnl_load(i64(addr));
    },
    sysKey(str) { const [a, b, c, d, f] = str.split(',').map(Number); return (a << 14) | (b << 11) | (c << 7) | (d << 3) | f; },
    getSys(key) { return u(e.krnl_get_sysreg(key)); },
    setSys(key, val) { e.krnl_set_sysreg(key, i64(val)); },
    clearSys() { e.krnl_clear_sysregs(); },
    sysKeys() { const n = e.krnl_sysreg_keys(); return [...new Uint32Array(e.memory.buffer.slice(e.krnl_buf_ptr(), e.krnl_buf_ptr() + 4 * n))]; },
    flushTlb() { e.krnl_flush_tlb(); },
    getState(i) { return u(e.krnl_get_state(i)); },
    setState(i, val) { e.krnl_set_state(i, i64(val)); },
    clearRam() { e.krnl_clear_ram(); },
    get pc() { return u(e.krnl_get_pc()); }, set pc(v) { e.krnl_set_pc(i64(v)); },
    get sp() { return u(e.krnl_get_sp()); }, set sp(v) { e.krnl_set_sp(i64(v)); },
    getX(i) { return u(e.krnl_get_x(i)); }, setX(i, v) { e.krnl_set_x(i, i64(v)); },
    getV(i) { return u(e.krnl_get_v(i, 0)) | (u(e.krnl_get_v(i, 1)) << 64n); },
    setV(i, val) { e.krnl_set_v(i, i64(val & M64), i64(val >> 64n)); },
    get nzcv() { return e.krnl_get_nzcv(); }, set nzcv(f) { e.krnl_set_nzcv(f); },
    get status() { return STATUS[e.krnl_status()]; },
    setStatus(s) { e.krnl_set_status(STATUS.indexOf(s)); },
    get icount() { return Number(e.krnl_icount()); },
    get lastInsn() { return e.krnl_last_insn() >>> 0; },
    readPhys(a, s) { return u(e.krnl_read_phys(i64(a), s)) & (s === 8 ? M64 : (1n << BigInt(8 * s)) - 1n); },
    writePhys(a, v, s) { e.krnl_write_phys(i64(a), i64(v), s); },
    run(max) { return STATUS[e.krnl_run(BigInt(max))]; },
  };
}
