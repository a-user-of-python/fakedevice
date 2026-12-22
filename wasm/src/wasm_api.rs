//! Flat C-ABI exports for the browser/Node. One machine per module instance.
//! 64-bit values cross the boundary as i64 (JS sees BigInt).

use crate::{Host, Machine};

#[cfg(target_arch = "wasm32")]
mod imports {
    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn host_uart_tx(b: u32);
        pub fn host_mmio_read(addr: u64, size: u32) -> u64;
        pub fn host_mmio_write(addr: u64, val: u64, size: u32);
        pub fn host_irq_pin() -> u32;
        pub fn host_jit_table(n: u32) -> u32;
        pub fn host_jit(ptr: *const u8, len: u32, at: *const u32, n: u32) -> u32;
        pub fn host_jit_drop(f: u32);
    }
}

pub struct JsHost;
impl Host for JsHost {
    #[cfg(target_arch = "wasm32")]
    fn uart_tx(&mut self, b: u8) { unsafe { imports::host_uart_tx(b as u32) } }
    #[cfg(target_arch = "wasm32")]
    fn mmio_read(&mut self, addr: u64, size: u32) -> u64 { unsafe { imports::host_mmio_read(addr, size) } }
    #[cfg(target_arch = "wasm32")]
    fn mmio_write(&mut self, addr: u64, val: u64, size: u32) { unsafe { imports::host_mmio_write(addr, val, size) } }
    #[cfg(target_arch = "wasm32")]
    fn irq_pin(&mut self) -> Option<bool> { Some(unsafe { imports::host_irq_pin() } != 0) }
    #[cfg(target_arch = "wasm32")]
    fn jit_table(&mut self, n: u32) -> u32 { unsafe { imports::host_jit_table(n) } }
    #[cfg(target_arch = "wasm32")]
    fn jit(&mut self, wasm: &[u8], at: &[u32]) -> u32 { unsafe { imports::host_jit(wasm.as_ptr(), wasm.len() as u32, at.as_ptr(), at.len() as u32) } }
    #[cfg(target_arch = "wasm32")]
    fn jit_drop(&mut self, f: u32) { unsafe { imports::host_jit_drop(f) } }
}

static mut M: Option<Machine> = None;
static mut BUF: Vec<u8> = Vec::new();

#[allow(static_mut_refs)]
fn m() -> &'static mut Machine { unsafe { M.get_or_insert_with(Machine::new) } }

#[no_mangle] pub extern "C" fn krnl_reset() { unsafe { M = Some(Machine::new()); ALT = None; CTX = 0; } }
/// Returns a pointer to a scratch buffer of `len` bytes that JS fills before krnl_load.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_buf(len: u32) -> *mut u8 { unsafe { BUF.clear(); BUF.resize(len as usize, 0); BUF.as_mut_ptr() } }
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_load(addr: u64) { unsafe { let b = std::mem::take(&mut BUF); m().load_bytes(addr, &b); } }
/// Interpreter fallback for compiled pages (called through the function table; see jit.rs).
#[no_mangle] pub extern "C" fn krnl_jit_step(mp: *mut Machine, insn: u32, at: u32, left: u32) -> u32 { unsafe { (*mp).jit_step(&mut JsHost, insn, at, left) } }
/// Pages compiled so far.
/// The page the host compiled for function-table slot `f` is there (`ok`), or cannot be compiled. Only between runs.
#[no_mangle] pub extern "C" fn krnl_jit_ready(f: u32, ok: u32) { m().jit_ready(f, ok != 0); }
/// Memory a compiled page looks at when it is called with a machine at 0 and nothing to run: the machine, and Machine::jumps.
#[no_mangle] pub extern "C" fn krnl_jit_span() -> u32 { (m().jumps_ptr() as usize + crate::VC * std::mem::size_of::<crate::Jump>()).max(std::mem::size_of::<Machine>()) as u32 }
#[no_mangle] pub extern "C" fn krnl_jit_pages() -> u32 { m().jit_id }
/// The same for a SIMD&FP data-processing word.
#[no_mangle] pub extern "C" fn krnl_jit_simd(mp: *mut Machine, insn: u32, at: u32, left: u32) -> u32 { unsafe { (*mp).jit_simd(&mut JsHost, insn, at, left) } }
/// Does condition `cond` hold? For compiled pages, when they cannot tell from an operand pair.
#[no_mangle] pub extern "C" fn krnl_jit_cond(mp: *mut Machine, cond: u32) -> u32 { unsafe { (*mp).cond_holds(cond) as u32 } }
/// Debug breakpoint: run() halts before executing pc (0 clears). krnl_bp_hit reports and clears a hit.
/// Debug: physical address of kernel/user VA under the current translation regime (u64::MAX if unmapped).
/// Uses the table walk only (no TLB fill, no fault delivered).
#[no_mangle] pub extern "C" fn krnl_debug_va2pa(va: u64) -> u64 {
    let mm = m(); let pend = mm.pending.take();
    let r = match mm.walk(&mut JsHost, va) { Ok(Some(pa)) => pa, _ => u64::MAX };
    mm.pending = pend; r
}
#[no_mangle] pub extern "C" fn krnl_set_bp(pc: u64) { let mm = m(); mm.bp = pc; mm.drop_all_records(); mm.drop_compiled(); mm.code_epoch = mm.code_epoch.wrapping_add(1); }
#[no_mangle] pub extern "C" fn krnl_bp_hit() -> u32 { let h = m().bp_hit; m().bp_hit = false; h as u32 }
#[no_mangle] pub extern "C" fn krnl_run(max: u64) -> u32 { m().run(&mut JsHost, max) as u32 }
#[no_mangle] pub extern "C" fn krnl_exec(insn: u32) -> u32 { m().exec(&mut JsHost, insn) as u32 }
#[no_mangle] pub extern "C" fn krnl_status() -> u32 { m().status as u32 }
#[no_mangle] pub extern "C" fn krnl_set_status(s: u32) { m().status = match s { 1 => crate::Status::Halted, 2 => crate::Status::Trap, 3 => crate::Status::Undefined, 4 => crate::Status::Wfi, _ => crate::Status::Ready }; }
#[no_mangle] pub extern "C" fn krnl_last_insn() -> u32 { m().last_insn }
#[no_mangle] pub extern "C" fn krnl_icount() -> u64 { m().icount }
#[no_mangle] pub extern "C" fn krnl_get_pc() -> u64 { m().pc }
#[no_mangle] pub extern "C" fn krnl_set_pc(v: u64) { m().pc = v }
#[no_mangle] pub extern "C" fn krnl_get_sp() -> u64 { m().r[32] }
#[no_mangle] pub extern "C" fn krnl_set_sp(v: u64) { m().r[32] = v }
#[no_mangle] pub extern "C" fn krnl_get_x(i: u32) -> u64 { if i < 31 { m().r[i as usize] } else { 0 } }
#[no_mangle] pub extern "C" fn krnl_set_x(i: u32, v: u64) { if i < 31 { m().r[i as usize] = v } }
#[no_mangle] pub extern "C" fn krnl_get_nzcv() -> u32 { m().nzcv() }
#[no_mangle] pub extern "C" fn krnl_set_nzcv(f: u32) { m().set_nzcv(f); }
#[no_mangle] pub extern "C" fn krnl_read_phys(addr: u64, size: u32) -> u64 { m().read_phys(&mut JsHost, addr, size) }
#[no_mangle] pub extern "C" fn krnl_write_phys(addr: u64, v: u64, size: u32) { m().write_phys(&mut JsHost, addr, v, size) }
#[no_mangle] pub extern "C" fn krnl_uart_push(b: u32) { m().uart_rx.push_back(b as u8) }
#[no_mangle] pub extern "C" fn krnl_get_v(i: u32, hi: u32) -> u64 { let v = m().vr[i as usize]; if hi != 0 { (v >> 64) as u64 } else { v as u64 } }
#[no_mangle] pub extern "C" fn krnl_set_v(i: u32, lo: u64, hi: u64) { m().vr[i as usize] = (lo as u128) | ((hi as u128) << 64) }
#[no_mangle] pub extern "C" fn krnl_clear_ram() { m().clear_ram() }

// ---- system state (sys.rs): fuzzers and the boot bridge ----
#[no_mangle] pub extern "C" fn krnl_get_sysreg(key: u32) -> u64 { m().sr(key) }
#[no_mangle] pub extern "C" fn krnl_set_sysreg(key: u32, v: u64) { m().sysregs.insert(key, v); m().upd_pac(); }
#[no_mangle] pub extern "C" fn krnl_clear_sysregs() { let mm = m(); mm.sysregs.clear(); mm.gxf_bank.clear(); mm.cntv_deadline = None; mm.recompute_timer(); mm.flush_tlb(); }
/// Sorted list of present sysreg keys, written to the scratch buffer; returns the count.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_sysreg_keys() -> u32 {
    let ks = m().sysregs.keys();
    unsafe { BUF.clear(); for k in &ks { BUF.extend_from_slice(&k.to_le_bytes()); } }
    ks.len() as u32
}
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_buf_ptr() -> *const u8 { unsafe { BUF.as_ptr() } }
/// Fills BUF with `len` bytes of RAM from `addr` and returns its pointer (read with krnl_buf_ptr / memory).
#[no_mangle] pub extern "C" fn krnl_dump(addr: u64, len: u32) -> *const u8 { unsafe { BUF.clear(); BUF.resize(len as usize, 0); let mut b = std::mem::take(&mut BUF); m().read_block(addr, &mut b); BUF = b; BUF.as_ptr() } }
#[no_mangle] pub extern "C" fn krnl_flush_tlb() { m().flush_tlb() }
/// Scalar machine state by index (0 cur_el, 1 spsel, 2 sp_alt, 3 daif, 4 mmu_on, 5 in_gl,
/// 6 irq_pin, 7 idle_skip, 8 exc_count, 9 async_count, 10 gxf_enters, 11 tpi, 12 icount).
#[no_mangle] pub extern "C" fn krnl_get_state(i: u32) -> u64 {
    let mm = m();
    match i { 0 => mm.cur_el as u64, 1 => mm.spsel as u64, 2 => mm.sp_alt, 3 => mm.daif as u64, 4 => mm.mmu_on as u64,
        5 => mm.in_gl as u64, 6 => mm.irq_pin as u64, 7 => mm.idle_skip, 8 => mm.exc_count, 9 => mm.async_count,
        10 => mm.gxf_enters, 11 => mm.tpi, 12 => mm.icount, 13 => mm.host_mmio as u64, 14 => mm.idle_loop_skips, 15 => mm.jit_on as u64, 16 => mm.tpd, 17 => mm.no_skip as u64, 19 => mm.jit_chain as u64, 20 => mm.poll_chunk, _ => 0 }
}
#[no_mangle] pub extern "C" fn krnl_set_state(i: u32, v: u64) {
    let mm = m();
    match i { 0 => { mm.cur_el = v as u8; mm.upd_tags(); }, 1 => mm.spsel = v as u8, 2 => mm.sp_alt = v, 3 => mm.daif = v as u32,
        4 => { mm.mmu_on = v != 0; mm.flush_tlb(); }, 5 => mm.in_gl = v != 0, 6 => mm.irq_pin = v != 0,
        7 => mm.idle_skip = v, 8 => mm.exc_count = v, 9 => mm.async_count = v, 10 => mm.gxf_enters = v,
        11 => { mm.tpi = v; mm.recompute_timer(); }, 12 => mm.icount = v, 13 => mm.host_mmio = v != 0, 15 => mm.jit_on = v != 0, 16 => { mm.tpd = v.max(1); mm.recompute_timer(); }, 17 => mm.no_skip = v != 0, 20 => mm.poll_chunk = v, 18 => mm.jit_threshold = v as u32, 19 => { mm.jit_chain = v != 0; }, _ => {} }
}
#[no_mangle] pub extern "C" fn krnl_set_idle_pc(v: u64, on: u32) { let mm = m(); mm.idle_pc = if on != 0 { Some(v) } else { None }; mm.drop_all_records(); mm.drop_compiled(); }

/// Virtual-address access outside a step (emu.js readMem/writeMem from host code).
/// A fault is dropped (no exception is delivered), like a backdoor access.
#[no_mangle] pub extern "C" fn krnl_read_mem(addr: u64, size: u32) -> u64 {
    let mm = m(); let r = mm.read_mem(&mut JsHost, addr, size); mm.pending = None; r.unwrap_or(0)
}
#[no_mangle] pub extern "C" fn krnl_write_mem(addr: u64, val: u64, size: u32) {
    let mm = m(); let _ = mm.write_mem(&mut JsHost, addr, val, size); mm.pending = None;
}
#[no_mangle] pub extern "C" fn krnl_idle_loop_skips() -> u64 { m().idle_loop_skips }
#[no_mangle] pub extern "C" fn krnl_mmu_stat(i: u32) -> u64 { m().mmu_stat.get(i as usize).copied().unwrap_or(0) }
#[no_mangle] pub extern "C" fn krnl_pc_ring(i: u32) -> u64 { let mm = m(); mm.pc_ring[(mm.pc_ring_idx + 64 - 1 - (i as usize & 63)) & 63] }

#[no_mangle] pub extern "C" fn krnl_svc_trace(on: u32) { m().svc_on = on != 0; }
#[no_mangle] pub extern "C" fn krnl_svc_count() -> u64 { m().svc_idx as u64 }
/// Entry i (0 = oldest kept), field f of [icount, ttbr0, x16, x0, x1, x2].
#[no_mangle] pub extern "C" fn krnl_svc_get(i: u32, f: u32) -> u64 {
    let mm = m(); let n = mm.svc_ring.len(); if n == 0 { return 0; }
    let start = if mm.svc_idx > n { mm.svc_idx % n } else { 0 };
    mm.svc_ring[(start + i as usize) % n][f as usize % 6]
}
/// Stop (status wfi, svc_hit set) at EL0 svcs with x16 = n, before the kernel runs them (EL1 entry, user TTBR0 live).
#[no_mangle] pub extern "C" fn krnl_svc_break(n: u64) { m().svc_on = true; m().svc_break.push(n); }
#[no_mangle] pub extern "C" fn krnl_svc_hit() -> u32 { let mm = m(); let h = mm.svc_hit; mm.svc_hit = false; h as u32 }
/// Restrict the svc/abort trace to one kernel thread (TPIDR_EL1 value; 0 = all). Clears the ring.
#[no_mangle] pub extern "C" fn krnl_svc_thread(t: u64) { let mm = m(); mm.svc_thread = t; mm.svc_ring.clear(); mm.svc_idx = 0; }

// ---- second CPU context (coprocessor) sharing RAM with the AP ----
static mut ALT: Option<crate::CpuCtx> = None;
static mut CTX: u32 = 0;
/// Swap the live CPU with the parked one (created in reset state on first use). Returns the
/// id of the context now live (0 = the AP, 1 = the coprocessor). The host routes MMIO by it.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_ctx_swap() -> u32 {
    unsafe { let o = ALT.get_or_insert_with(crate::CpuCtx::new); m().swap_ctx(o); CTX ^= 1; CTX }
}
#[no_mangle] pub extern "C" fn krnl_ctx_id() -> u32 { unsafe { CTX } }
/// Reset the parked context (only while the AP is live).
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_ctx_reset() { unsafe { if CTX == 0 { ALT = Some(crate::CpuCtx::new()); } } }

// ---- portable snapshots: the architectural state of both CPUs, independent of this build's memory layout ----
fn put_ctx(b: &mut Vec<u8>, c: &crate::CpuCtx) {
    let mut c_r = c.r; c_r[33] = 0;                               // the discard slot is not state
    let mut w = |v: u64| b.extend_from_slice(&v.to_le_bytes());
    for v in c_r { w(v); }
    for v in c.vr { w(v as u64); w((v >> 64) as u64); }
    w(c.pc); for f in c.nzcv { w(f as u64); }
    w(c.icount); w(c.status as u64); w(c.last_insn as u64); w(c.sp_alt); w(c.spsel as u64); w(c.cur_el as u64); w(c.daif as u64);
    w(c.irq_pin as u64); w(c.idle_skip); w(c.fire_at_vt.to_bits());
    let d = c.cntv_deadline.unwrap_or(0); w(c.cntv_deadline.is_some() as u64); w(d as u64); w((d >> 64) as u64);
    w(c.mmu_on as u64); w(c.in_gl as u64); w(c.gxf_enters); w(c.exc_count); w(c.async_count);
    w(c.idle_pc.is_some() as u64); w(c.idle_pc.unwrap_or(0));
    for m in [&c.sysregs, &c.gxf_bank] {
        let e: Vec<(u32, u64)> = m.keys().into_iter().map(|k| (k, m.val(k))).collect();
        w(e.len() as u64); for (k, v) in e { w(k as u64); w(v); }
    }
}
fn get_ctx(b: &[u8], at: &mut usize) -> crate::CpuCtx {
    let mut c = crate::CpuCtx::new();
    let mut g = || { let v = u64::from_le_bytes(b[*at..*at + 8].try_into().unwrap()); *at += 8; v };
    for v in c.r.iter_mut() { *v = g(); }
    for v in c.vr.iter_mut() { let lo = g() as u128; *v = lo | (g() as u128) << 64; }
    c.pc = g(); for f in c.nzcv.iter_mut() { *f = g() as u8; }
    c.icount = g(); c.status = match g() { 1 => crate::Status::Halted, 2 => crate::Status::Trap, 3 => crate::Status::Undefined, 4 => crate::Status::Wfi, _ => crate::Status::Ready };
    c.last_insn = g() as u32; c.sp_alt = g(); c.spsel = g() as u8; c.cur_el = g() as u8; c.daif = g() as u32;
    c.irq_pin = g() != 0; c.idle_skip = g(); c.fire_at_vt = f64::from_bits(g());
    let some = g() != 0; let lo = g() as u128; let d = (lo | (g() as u128) << 64) as i128; c.cntv_deadline = if some { Some(d) } else { None };
    c.mmu_on = g() != 0; c.in_gl = g() != 0; c.gxf_enters = g(); c.exc_count = g(); c.async_count = g();
    let some = g() != 0; let v = g(); c.idle_pc = if some { Some(v) } else { None };
    for _ in 0..g() { let k = g() as u32; let v = g(); c.sysregs.insert(k, v); }
    for _ in 0..g() { let k = g() as u32; let v = g(); c.gxf_bank.insert(k, v); }
    c
}
/// Writes both CPUs (the live one first) and the machine-wide settings to the scratch buffer; returns its length.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_arch_save() -> u32 {
    unsafe {
        let mm = m(); let mut b = Vec::new();
        for v in [CTX as u64, ALT.is_some() as u64, mm.tpi, mm.tpd, mm.host_mmio as u64, mm.idle_loop_skips, mm.zva_size as u64] { b.extend_from_slice(&v.to_le_bytes()); }
        let mut c = crate::CpuCtx::new();
        mm.swap_ctx(&mut c); put_ctx(&mut b, &c); mm.swap_ctx(&mut c);      // borrow the live CPU's state for a moment
        if let Some(a) = ALT.as_ref() { put_ctx(&mut b, a); }
        BUF = b; BUF.len() as u32
    }
}
/// Loads what krnl_arch_save wrote (put it in the krnl_buf buffer first). RAM is loaded separately.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_arch_load() {
    unsafe {
        let b = std::mem::take(&mut BUF); let mut at = 0;
        let mut g = || { let v = u64::from_le_bytes(b[at..at + 8].try_into().unwrap()); at += 8; v };
        let (ctx, alt) = (g() as u32, g() != 0); let mm = m();
        mm.tpi = g(); mm.tpd = g(); mm.host_mmio = g() != 0; mm.idle_loop_skips = g(); mm.zva_size = g() as u32;
        let mut c = get_ctx(&b, &mut at); mm.swap_ctx(&mut c); mm.upd_pac();
        ALT = if alt { let mut a = get_ctx(&b, &mut at); mm.swap_ctx(&mut a); mm.upd_pac(); mm.swap_ctx(&mut a); Some(a) } else { None };
        CTX = ctx;
    }
}
/// Fills the scratch buffer with (page number, host pointer) pairs of every RAM page, sorted; returns the page count.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_ram_pages() -> u32 { unsafe { BUF = m().ram_pages(); (BUF.len() / 16) as u32 } }
