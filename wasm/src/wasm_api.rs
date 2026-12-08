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
}

static mut M: Option<Machine> = None;
static mut BUF: Vec<u8> = Vec::new();

#[allow(static_mut_refs)]
fn m() -> &'static mut Machine { unsafe { M.get_or_insert_with(Machine::new) } }

#[no_mangle] pub extern "C" fn krnl_reset() { unsafe { M = Some(Machine::new()); } }
/// Returns a pointer to a scratch buffer of `len` bytes that JS fills before krnl_load.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_buf(len: u32) -> *mut u8 { unsafe { BUF.clear(); BUF.resize(len as usize, 0); BUF.as_mut_ptr() } }
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn krnl_load(addr: u64) { unsafe { let b = std::mem::take(&mut BUF); m().load_bytes(addr, &b); } }
#[no_mangle] pub extern "C" fn krnl_run(max: u64) -> u32 { m().run(&mut JsHost, max) as u32 }
#[no_mangle] pub extern "C" fn krnl_exec(insn: u32) -> u32 { m().exec(&mut JsHost, insn) as u32 }
#[no_mangle] pub extern "C" fn krnl_status() -> u32 { m().status as u32 }
#[no_mangle] pub extern "C" fn krnl_set_status(s: u32) { m().status = match s { 1 => crate::Status::Halted, 2 => crate::Status::Trap, 3 => crate::Status::Undefined, 4 => crate::Status::Wfi, _ => crate::Status::Ready }; }
#[no_mangle] pub extern "C" fn krnl_last_insn() -> u32 { m().last_insn }
#[no_mangle] pub extern "C" fn krnl_icount() -> u64 { m().icount }
#[no_mangle] pub extern "C" fn krnl_get_pc() -> u64 { m().pc }
#[no_mangle] pub extern "C" fn krnl_set_pc(v: u64) { m().pc = v }
#[no_mangle] pub extern "C" fn krnl_get_sp() -> u64 { m().sp }
#[no_mangle] pub extern "C" fn krnl_set_sp(v: u64) { m().sp = v }
#[no_mangle] pub extern "C" fn krnl_get_x(i: u32) -> u64 { m().x[i as usize] }
#[no_mangle] pub extern "C" fn krnl_set_x(i: u32, v: u64) { m().x[i as usize] = v }
#[no_mangle] pub extern "C" fn krnl_get_nzcv() -> u32 { m().nzcv() }
#[no_mangle] pub extern "C" fn krnl_set_nzcv(f: u32) { let mm = m(); mm.n = ((f >> 3) & 1) as u8; mm.z = ((f >> 2) & 1) as u8; mm.c = ((f >> 1) & 1) as u8; mm.v = (f & 1) as u8; }
#[no_mangle] pub extern "C" fn krnl_read_phys(addr: u64, size: u32) -> u64 { m().read_phys(&mut JsHost, addr, size) }
#[no_mangle] pub extern "C" fn krnl_write_phys(addr: u64, v: u64, size: u32) { m().write_phys(&mut JsHost, addr, v, size) }
#[no_mangle] pub extern "C" fn krnl_uart_push(b: u32) { m().uart_rx.push_back(b as u8) }
#[no_mangle] pub extern "C" fn krnl_get_v(i: u32, hi: u32) -> u64 { let v = m().vr[i as usize]; if hi != 0 { (v >> 64) as u64 } else { v as u64 } }
#[no_mangle] pub extern "C" fn krnl_set_v(i: u32, lo: u64, hi: u64) { m().vr[i as usize] = (lo as u128) | ((hi as u128) << 64) }
#[no_mangle] pub extern "C" fn krnl_clear_ram() { m().clear_ram() }
