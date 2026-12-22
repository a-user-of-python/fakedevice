//! krnl-core: the Krnl11* ARM64 interpreter, ported from build/emu.js to Rust/WASM.
//!
//! Scope: the integer ISA (this file), AdvSIMD/FP (simd.rs), system registers,
//! MMU + TLB, exceptions, timer and GXF (sys.rs), sparse physical RAM and the t8030
//! UART. Device models stay on the host side (Host trait). Semantics mirror emu.js
//! line for line; build/wasm_diff.mjs checks them instruction by instruction.

use std::collections::HashMap;
use std::hash::BuildHasherDefault;

pub const DRAM_BASE: u64 = 0x8_0000_0000;
pub const DRAM_END: u64 = 0x10_0000_0000;
pub const UART_BASE: u64 = 0x2_3520_0000;
const UART_UTRSTAT: u64 = 0x10;
const UART_UTXH: u64 = 0x20;
const UART_URXH: u64 = 0x24;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Status {
    Ready = 0,
    Halted = 1,
    Trap = 2,
    Undefined = 3,
    Wfi = 4,
}

pub trait Host {
    fn uart_tx(&mut self, _b: u8) {}
    fn mmio_read(&mut self, _addr: u64, _size: u32) -> u64 { 0 }
    fn mmio_write(&mut self, _addr: u64, _val: u64, _size: u32) {}
    /// The interrupt line after a device callback (devices may raise or drop it there).
    fn irq_pin(&mut self) -> Option<bool> { None }
    /// Reserves `n` consecutive function-table slots for compiled pages (jit.rs); returns the first (0 = no JIT).
    fn jit_table(&mut self, _n: u32) -> u32 { 0 }
    /// Instantiates a JIT module, which installs its functions in the table itself.
    fn jit(&mut self, _wasm: &[u8], _at: &[u32]) -> u32 { 0 }
    /// Nothing calls table function `f` any more.
    fn jit_drop(&mut self, _f: u32) {}
}

pub struct NullHost;
impl Host for NullHost {}

/// A RAM page: a pointer into one of Machine::slabs (fixed heap blocks of SLAB pages, never moved until clear_ram).
type Page = *mut [u8; 4096];
const SLAB: usize = 256;

/// Entries of each host-page cache and of the compiled-page cache.
pub(crate) const VC: usize = 2048;
/// VA page `tag` (Machine::vtag: page number, epoch, EL, MMU) is the host page at `ptr`; host address = `delta` + VA.
#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct VEnt { pub(crate) tag: u64, pub(crate) delta: usize, ptr: *mut u8 }
impl VEnt { const EMPTY: VEnt = VEnt { tag: u64::MAX, delta: 0, ptr: std::ptr::null_mut() }; }
/// Compiled code for the VA page `tag`: a function-table index, or 0 and the block entries counted here so far.
#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct Jump { pub tag: u64, pub func: u32, pub hits: u16, pub recs: u16 }
impl Jump { pub const EMPTY: Jump = Jump { tag: u64::MAX, func: 0, hits: 0, recs: 0 }; }
#[inline(always)]
pub(crate) fn vslot(va: u64) -> usize { (va >> 12) as usize & (VC - 1) }
#[inline(always)]
pub(crate) unsafe fn load_n(p: *const u8, size: u32) -> u64 {
    match size {
        8 => std::ptr::read_unaligned(p as *const u64),
        4 => std::ptr::read_unaligned(p as *const u32) as u64,
        2 => std::ptr::read_unaligned(p as *const u16) as u64,
        1 => *p as u64,
        _ => { let mut b = [0u8; 8]; std::ptr::copy_nonoverlapping(p, b.as_mut_ptr(), size as usize); u64::from_le_bytes(b) }
    }
}
#[inline(always)]
pub(crate) unsafe fn store_n(p: *mut u8, val: u64, size: u32) {
    match size {
        8 => std::ptr::write_unaligned(p as *mut u64, val),
        4 => std::ptr::write_unaligned(p as *mut u32, val as u32),
        2 => std::ptr::write_unaligned(p as *mut u16, val as u16),
        1 => *p = val as u8,
        _ => std::ptr::copy_nonoverlapping(val.to_le_bytes().as_ptr(), p, size as usize),
    }
}

pub struct Machine {
    /// r[0..31] = X0..X30, r[31] = zero register (always 0), r[32] = SP, r[33] = discard slot.
    pub r: [u64; 34],
    /// AdvSIMD/FP registers, 128 bits each.
    pub vr: [u128; 32],
    pub pc: u64,
    /// N, Z, C, V as 0/1; they count only while `fk` is 0.
    pub nf: u8, pub zf: u8, pub cf: u8, pub vf: u8,
    /// Flags not worked out yet: 0 none (nf.. are valid), 1 of fa - fb, 2 of fa + fb, 3 logical result fa. 32-bit operands
    /// are kept shifted left by 32, which gives the same four flags as the 32-bit operation.
    pub fk: u8, pub fa: u64, pub fb: u64,
    /// PAC strip masks from TCR_EL1 (T0SZ, T1SZ), refreshed by upd_pac() on every path that can change TCR_EL1.
    pub pac_lo: u64, pub pac_hi: u64,
    /// The bits a signed data pointer keeps, by its bit 55: the top byte if TCR_EL1 lets programs use it.
    pub tbi: [u64; 2],
    pub icount: u64,
    pub status: Status,
    pub last_insn: u32,
    pub sysregs: SysMap,
    pub uart_rx: std::collections::VecDeque<u8>,
    pages: HashMap<u64, Page, BuildHasherDefault<PageHasher>>,
    slabs: Vec<Box<[[u8; 4096]]>>, slab_used: usize, slab_len: usize,
    // Direct-mapped cache of page pointers (key = PA >> 12). Boxes never move and are
    // only freed by clear_ram(), which also clears this cache.
    pc_keys: [u64; PCACHE],
    pc_ptrs: [*mut [u8; 4096]; PCACHE],

    // ---- system state (sys.rs) ----
    /// Banked stack pointer: `sp` is the live one, `sp_alt` the other (SPSel).
    pub sp_alt: u64,
    pub spsel: u8,
    pub cur_el: u8,
    pub daif: u32,
    pub irq_pin: bool,
    pub idle_skip: u64,
    /// Virtual time (icount + idle_skip) at which the CNTV timer fires; JS Number semantics.
    pub fire_at_vt: f64,
    pub cntv_deadline: Option<i128>,
    pub tpi: u64,
    /// Divisor: the counter advances tpi/tpd ticks per instruction (pack.timing.insnPerTickDiv).
    pub tpd: u64,
    pub mmu_on: bool,
    pub in_gl: bool,
    pub gxf_bank: SysMap,
    pub gxf_enters: u64,
    pub exc_count: u64,
    pub async_count: u64,
    pub idle_pc: Option<u64>,
    /// All MMIO (UART included) goes to the host, which models devices exactly as emu.js does.
    pub host_mmio: bool,
    pub idle_loop_skips: u64,
    /// Host request: a WFI/idle loop that would skip guest time to a timer deadline stops the run with Wfi instead
    /// (the host lets a busy coprocessor run first; build/coproc.js). State 17.
    pub no_skip: bool,
    pub zva_size: u32,
    pub(crate) pending: Option<sys::Fault>,
    pub(crate) in_step: bool,
    pub(crate) quiet_walk: bool,
    pub(crate) last_walk_level: u32,
    pub(crate) last_walk_perm: u64,
    pub(crate) access_write: bool,
    pub(crate) access_fetch: bool,
    pub(crate) tlb: Box<[sys::TlbEnt]>,
    pub(crate) reg: Regime,
    /// Last epoch handed out (shared by both CPUs, so their cached translations never mix).
    pub(crate) ep_last: u32,
    /// Times the epoch numbers (10 bits, to fit in the tags) started over.
    pub(crate) ep_gen: u32,
    pub(crate) dcache: Box<[(u32, fast::D)]>,
    // Virtual-page -> host-page caches for RAM (read, write, fetch). Tag = VA page | EL | MMU; valid while the
    // entry's epoch is the live one of its half of the address space (Regime).
    // Only filled during a step, after an access succeeded (so EL0 permission held).
    vrc: Box<[VEnt]>, vwc: Box<[VEnt]>, vfc: Box<[VEnt]>,
    /// High bits of the tags of the lower / upper half: epoch, EL, MMU (upd_tags keeps them current).
    pub(crate) tagk: [u64; 2],
    /// Compiled pages by VA page, looked up like the fetch cache.
    pub(crate) jumps: Box<[Jump]>,
    /// Host pages (bit = address >> 12) that hold built blocks. Writes to them never use the write cache (vwc), so the
    /// first such write passes note_write(), which drops the page's blocks and its bit and bumps `code_epoch`.
    code_bits: Box<[u64]>,
    /// How often each host page lost its blocks to a write (jit.rs checks it).
    pub(crate) code_gen: HashMap<usize, u32, BuildHasherDefault<PageHasher>>,
    pub(crate) code_epoch: u32,
    /// Page JIT (wasm only; set through state 15).
    pub jit_on: bool,
    /// Set by the interpreter fallback of a compiled page (jit_step): 1 stop the run, 2 return to the run loop.
    pub(crate) jit_exit: u8,
    /// Set by a compiled page that has no entry for the PC it was called at.
    pub(crate) jit_miss: u32,
    /// Functions of retired pages, for the host to free.
    pub(crate) jit_dead: Vec<u32>,
    /// Free slots of the function table, once it has grown to hold compiled pages.
    pub(crate) jit_slots: Vec<u32>, pub(crate) jit_grown: bool,
    /// Block entries into a page before it is compiled (fast::JIT_THRESHOLD, less in tests).
    pub(crate) jit_threshold: u32,
    /// icount when the oldest page of jit_queue was compiled.
    pub(crate) jit_since: u64,
    /// Budget left when a fallback stopped a compiled page.
    pub(crate) jit_left: u32,
    /// icount at which the budget of the running compiled page ends: icount = jit_end - instructions left.
    pub(crate) jit_end: u64,
    /// Debug breakpoint PC (0: none): run() stops with status Halted before executing it.
    pub bp: u64,
    pub bp_hit: bool,
    /// Compiled pages not yet handed to the host: (region slot, id, function).
    pub(crate) jit_queue: Vec<(u32, u32, Vec<u8>)>, pub(crate) jit_id: u32,
    /// Pages the host is still compiling: function-table slot, region, Region::id.
    pub(crate) jit_wait: Vec<(u32, u32, u32)>,
    pub(crate) regions: Box<[fast::Region]>,
    /// Per compiled page (VA page, host page): its write count, the instructions reached and the block starts seen, kept for recompiling.
    pub(crate) reached: HashMap<(u64, usize), Box<(u32, [bool; 1024], [bool; 1024])>, BuildHasherDefault<PageHasher>>,
    /// Compiled pages may tail-call each other (needs wasm tail calls in the host engine); state 19.
    pub jit_chain: bool,
    /// Poll fast-forward (state 20): after 32 consecutive MMIO reads of one address returning one value, advance virtual
    /// time by this many instruction-equivalents (0 = off). Changes icount-at-event milestones, so it is opt-in.
    pub poll_chunk: u64,
    pub(crate) poll_addr: u64, pub(crate) poll_val: u64, pub(crate) poll_n: u32,
    pub(crate) decoded: pages::Decoded,
    /// run_page: branches inside the page still allowed.
    pub(crate) page_hits: u32,
    /// Debug counters (page API machine.mmuStats): TLB hits, misses, walks, walk faults, invalidations.
    pub mmu_stat: [u64; 5],
    /// Last PCs where the run loop dispatched: a block entry (fast path) or a single interpreted step.
    pub pc_ring: [u64; 64], pub pc_ring_idx: usize,
    /// EL0 svc trace (debug aid): per entry [icount, ttbr0, x16, x0, x1, x2]; svc_on gates it.
    pub svc_ring: Vec<[u64; 6]>, pub svc_idx: usize, pub svc_on: bool, pub svc_break: Vec<u64>, pub svc_hit: bool, pub svc_thread: u64,
}

const PCACHE: usize = 256;

/// System registers by encoding (op0:op1:CRn:CRm:op2, 16 bits): a flat table, because every exception and context switch goes through it.
/// `set` lists the registers that were ever written.
pub struct SysMap { pub(crate) v: Box<[u64; 1 << 16]>, on: Box<[bool]>, set: Vec<u32> }
impl Default for SysMap { fn default() -> Self { SysMap { v: vec![0; 1 << 16].try_into().unwrap(), on: vec![false; 1 << 16].into_boxed_slice(), set: Vec::new() } } }
impl SysMap {
    /// The value, 0 if never written.
    #[inline(always)]
    pub fn val(&self, k: u32) -> u64 { self.v[k as usize & 0xFFFF] }
    pub fn get(&self, k: u32) -> Option<u64> { let k = k as usize & 0xFFFF; if self.on[k] { Some(self.v[k]) } else { None } }
    #[inline(always)]
    pub fn insert(&mut self, k: u32, v: u64) { let i = k as usize & 0xFFFF; self.v[i] = v; if !self.on[i] { self.on[i] = true; self.set.push(i as u32); } }
    pub fn clear(&mut self) { for k in self.set.drain(..) { self.v[k as usize] = 0; self.on[k as usize] = false; } }
    pub fn keys(&self) -> Vec<u32> { let mut k = self.set.clone(); k.sort_unstable(); k }
}

/// What a CPU's cached translations are valid for (sys.rs, "translation caches").
pub struct Regime {
    /// Live epochs of the lower (TTBR0) and upper (TTBR1) half; a cached translation counts only while its epoch is the live one of its half.
    pub(crate) ep: [u32; 2],
    pub(crate) gen: u32,
    /// Address spaces (TTBR0 value, ASID included) seen lately and their lower-half epochs, so switching back finds the translations again.
    pub(crate) spaces: Box<[(u64, u32)]>,
    /// The upper half has cached a non-global translation (an ASID flush must then drop that half too).
    pub(crate) hi_ng: bool,
    /// VA ranges (first, last page number) mapped by blocks that were cached: a flush by address inside one drops the whole half.
    pub(crate) big: Vec<(u64, u64)>,
}
impl Default for Regime { fn default() -> Self { Regime { ep: [0; 2], gen: 0, spaces: vec![(0, 0); sys::SPACES].into_boxed_slice(), hi_ng: false, big: Vec::new() } } }

/// Page numbers are already well distributed; a multiplicative hash beats SipHash here.
#[derive(Default)]
pub struct PageHasher(u64);
impl std::hash::Hasher for PageHasher {
    fn finish(&self) -> u64 { self.0 }
    fn write(&mut self, bytes: &[u8]) { for &b in bytes { self.0 = (self.0 << 8 | b as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15); } }
    fn write_u64(&mut self, v: u64) { self.0 = (self.0.rotate_left(29) ^ v).wrapping_mul(0x9E37_79B9_7F4A_7C15); }
    fn write_usize(&mut self, v: usize) { self.write_u64(v as u64); }
}

const TCR_EL1: u32 = (3 << 14) | (0 << 11) | (2 << 7) | (0 << 3) | 2;
const APGAKEYLO: u32 = (3 << 14) | (0 << 11) | (2 << 7) | (3 << 3) | 0;
const APGAKEYHI: u32 = (3 << 14) | (0 << 11) | (2 << 7) | (3 << 3) | 1;

#[inline(always)]
fn wmask(bits: u32) -> u64 { if bits == 64 { u64::MAX } else { 0xFFFF_FFFF } }
#[inline(always)]
fn sign_bit(bits: u32) -> u64 { 1u64 << (bits - 1) }
#[inline(always)]
pub(crate) fn sext(val: u64, bits: u32) -> u64 {
    if bits >= 64 { return val; }
    let s = 64 - bits;
    (((val << s) as i64) >> s) as u64
}
#[inline(always)]
fn sval(val: u64, bits: u32) -> i64 { if bits == 64 { val as i64 } else { (val as u32) as i32 as i64 } }
#[inline(always)]
fn sext_imm(v: u32, bits: u32) -> u64 { sext(v as u64, bits) }

fn shift_reg(val: u64, ty: u32, amt: u32, bits: u32) -> u64 {
    let mask = wmask(bits);
    let val = val & mask;
    let amt = amt & (bits - 1);
    match ty {
        0 => (val << amt) & mask,
        1 => val >> amt,
        2 => ((sval(val, bits) >> amt) as u64) & mask,
        _ => if amt == 0 { val } else { ((val >> amt) | (val << (bits - amt))) & mask },
    }
}

fn decode_bitmask(nbit: u32, immr: u32, imms: u32, bits: u32) -> Option<u64> {
    let len = if nbit != 0 { 6 } else {
        let mut l = 0;
        for i in (1..=5).rev() { if (imms >> i) & 1 == 0 { l = i; break; } }
        if l == 0 { return None; }
        l
    };
    let esize = 1u32 << len;
    if esize > bits { return None; }
    let levels = esize - 1;
    let s = imms & levels;
    let r = immr & levels;
    if s == levels { return None; }
    let emask: u64 = if esize == 64 { u64::MAX } else { (1u64 << esize) - 1 };
    let mut welem: u64 = if s + 1 == 64 { u64::MAX } else { (1u64 << (s + 1)) - 1 };
    if r != 0 { welem = ((welem >> r) | (welem << (esize - r))) & emask; }
    let mut out = 0u64;
    let mut i = 0;
    while i < bits { out |= welem << i; i += esize; }
    Some(out & wmask(bits))
}

impl Default for Machine { fn default() -> Self { Self::new() } }

impl Machine {
    #[inline(always)] pub fn sp(&self) -> u64 { self.r[32] }
    #[inline(always)] pub fn set_sp(&mut self, v: u64) { self.r[32] = v; }
    pub fn new() -> Self {
        Machine {
            r: [0; 34], vr: [0; 32], pc: 0, nf: 0, zf: 0, cf: 0, vf: 0, fk: 0, fa: 0, fb: 0, icount: 0,
            status: Status::Ready, last_insn: 0,
            sysregs: SysMap::default(), uart_rx: Default::default(),
            pages: HashMap::default(), slabs: Vec::new(), slab_used: 0, slab_len: 0, pc_keys: [u64::MAX; PCACHE], pc_ptrs: [std::ptr::null_mut(); PCACHE],
            sp_alt: 0, spsel: 1, cur_el: 1, daif: 0x3C0, irq_pin: false, idle_skip: 0,
            fire_at_vt: f64::INFINITY, cntv_deadline: None, tpi: 41, tpd: 1, mmu_on: false, in_gl: false,
            gxf_bank: SysMap::default(), gxf_enters: 0, exc_count: 0, async_count: 0, idle_pc: None, host_mmio: false,
            idle_loop_skips: 0, no_skip: false, zva_size: 64, pending: None, in_step: false, quiet_walk: false,
            last_walk_level: 3, last_walk_perm: 0, access_write: false, access_fetch: false,
            tlb: vec![sys::TlbEnt::EMPTY; sys::TLBN].into_boxed_slice(), reg: Regime { ep: [1, 2], ..Default::default() }, ep_last: 2, ep_gen: 0,
            pac_lo: (1u64 << 39) - 1, pac_hi: (1u64 << 39) - 1, tbi: [0; 2], mmu_stat: [0; 5], pc_ring: [0; 64], pc_ring_idx: 0, svc_ring: Vec::new(), svc_idx: 0, svc_on: false, svc_break: Vec::new(), svc_hit: false, svc_thread: 0,
            dcache: vec![(u32::MAX, fast::D_EMPTY); fast::DCACHE].into_boxed_slice(),
            vrc: vec![VEnt::EMPTY; VC].into_boxed_slice(), vwc: vec![VEnt::EMPTY; VC].into_boxed_slice(),
            vfc: vec![VEnt::EMPTY; VC].into_boxed_slice(), tagk: [1 << 52 | 1 << 62, 2 << 52 | 1 << 62], jumps: vec![Jump::EMPTY; VC].into_boxed_slice(), code_bits: vec![0; 1 << 14].into_boxed_slice(), code_gen: Default::default(), code_epoch: 1, jit_on: false, jit_exit: 0, jit_miss: 0, jit_dead: Vec::new(), jit_slots: Vec::new(), jit_grown: false, jit_threshold: fast::JIT_THRESHOLD, jit_since: 0, jit_left: 0, jit_end: 0, bp: 0, bp_hit: false, jit_queue: Vec::new(), jit_wait: Vec::new(), jit_id: 0, regions: vec![fast::REGION_EMPTY; fast::RN].into_boxed_slice(), reached: Default::default(), jit_chain: false, poll_chunk: 0, poll_addr: u64::MAX, poll_val: 0, poll_n: 0,
            decoded: pages::Decoded::new(), page_hits: 0,
        }
    }

    pub fn nzcv(&self) -> u32 { let (n, z, c, v) = self.flags(); ((n as u32) << 3) | ((z as u32) << 2) | ((c as u32) << 1) | v as u32 }
    pub(crate) fn set_nzcv(&mut self, f: u32) { self.fk = 0; self.nf = (f >> 3 & 1) as u8; self.zf = (f >> 2 & 1) as u8; self.cf = (f >> 1 & 1) as u8; self.vf = (f & 1) as u8; }
    /// The flags as (N, Z, C, V).
    pub(crate) fn flags(&self) -> (bool, bool, bool, bool) {
        let (a, b) = (self.fa, self.fb);
        match self.fk {
            0 => (self.nf != 0, self.zf != 0, self.cf != 0, self.vf != 0),
            1 => { let r = a.wrapping_sub(b); (r >> 63 != 0, r == 0, a >= b, ((a ^ b) & (a ^ r)) >> 63 != 0) }
            2 => { let r = a.wrapping_add(b); (r >> 63 != 0, r == 0, r < a, (!(a ^ b) & (a ^ r)) >> 63 != 0) }
            _ => (a >> 63 != 0, a == 0, false, false),
        }
    }

    // ---------------- memory ----------------
    #[inline(always)]
    fn is_ram(a: u64) -> bool { (DRAM_BASE..DRAM_END).contains(&a) }

    #[inline(always)]
    fn page(&mut self, addr: u64, create: bool) -> Option<&mut [u8; 4096]> {
        let key = addr >> 12;
        let slot = ((key ^ (key >> 8) ^ (key >> 16)) as usize) & (PCACHE - 1);
        if self.pc_keys[slot] == key {
            // SAFETY: see the field comment — the pointer targets a live, pinned Box.
            return Some(unsafe { &mut *self.pc_ptrs[slot] });
        }
        self.page_slow(key, slot, create)
    }
    #[inline(never)]
    fn page_slow(&mut self, key: u64, slot: usize, create: bool) -> Option<&mut [u8; 4096]> {
        let p: *mut [u8; 4096] = match self.pages.get(&key) {
            Some(p) => *p,
            None if create => {
                // Pages come from slabs of SLAB zeroed pages: one allocation per 1 MB instead of one per page.
                // Slabs grow geometrically (half the pages so far, at least SLAB), so wasm memory grows in a few
                // large steps: each memory.grow costs the JS engine a garbage collection.
                if self.slab_used == self.slab_len {
                    let len = SLAB.max(self.pages.len() / 2).min(65536);
                    self.slabs.push(vec![[0u8; 4096]; len].into_boxed_slice());
                    self.slab_used = 0; self.slab_len = len;
                    let n = self.pages.len(); if n >= 4096 && n.is_power_of_two() { self.pages.reserve(n); }
                }
                let p: *mut [u8; 4096] = &mut self.slabs.last_mut().unwrap()[self.slab_used];
                self.slab_used += 1;
                self.pages.insert(key, p);
                p
            }
            None => return None,     // absent pages are not cached: a later write creates them
        };
        self.pc_keys[slot] = key;
        self.pc_ptrs[slot] = p;
        Some(unsafe { &mut *p })
    }

    /// (page number, host pointer) of every RAM page as little-endian u64 pairs, by page number.
    pub fn ram_pages(&self) -> Vec<u8> {
        let mut v: Vec<(u64, u64)> = self.pages.iter().map(|(k, p)| (*k, *p as usize as u64)).collect(); v.sort_unstable();
        v.iter().flat_map(|(k, p)| k.to_le_bytes().into_iter().chain(p.to_le_bytes())).collect()
    }
    pub fn clear_ram(&mut self) { self.pages.clear(); self.slabs.clear(); self.slab_used = 0; self.slab_len = 0; self.code_bits.fill(0); self.code_gen.clear(); self.drop_all_records(); self.pc_keys = [u64::MAX; PCACHE]; self.drop_translations(); }
    /// A write landed in host page `p`: if blocks were built from it, drop them. The page is then ordinary memory until it runs again.
    #[inline(always)]
    fn note_write(&mut self, p: *mut u8) {
        let i = p as usize >> 12;
        if self.code_bits[(i >> 6) & 0x3FFF] >> (i & 63) & 1 != 0 { self.code_written(p); }
    }
    #[inline(never)]
    fn code_written(&mut self, p: *mut u8) {
        let i = p as usize >> 12;
        self.code_bits[(i >> 6) & 0x3FFF] &= !(1 << (i & 63));
        *self.code_gen.entry(p as usize).or_insert(0) += 1;
        self.code_epoch = self.code_epoch.wrapping_add(1);
        self.drop_records(p as usize);
        self.jumps.fill(Jump::EMPTY);
        #[cfg(feature = "prof")] crate::prof::ev(9);
    }
    #[inline(always)]
    fn is_code_page(&self, p: *mut u8) -> bool { let i = p as usize >> 12; self.code_bits[(i >> 6) & 0x3FFF] >> (i & 63) & 1 != 0 }
    /// Page `p` now holds blocks: drop it from the write cache so writes reach note_write().
    pub(crate) fn mark_code_page(&mut self, p: *mut u8) {
        if !self.is_code_page(p) {
            let i = p as usize >> 12;
            self.code_bits[(i >> 6) & 0x3FFF] |= 1 << (i & 63);
            for e in self.vwc.iter_mut() { if e.ptr == p { *e = VEnt::EMPTY; } }
        }
    }
    pub(crate) fn vrc_ptr(&self) -> *const u8 { self.vrc.as_ptr() as *const u8 }
    pub(crate) fn vfc_ptr(&self) -> *const u8 { self.vfc.as_ptr() as *const u8 }
    pub(crate) fn jumps_ptr(&self) -> *const u8 { self.jumps.as_ptr() as *const u8 }
    pub(crate) fn vwc_ptr(&self) -> *const u8 { self.vwc.as_ptr() as *const u8 }
    /// Empties every translation cache (both CPUs').
    pub(crate) fn drop_translations(&mut self) {
        self.vrc.fill(VEnt::EMPTY); self.vwc.fill(VEnt::EMPTY); self.vfc.fill(VEnt::EMPTY); self.jumps.fill(Jump::EMPTY); self.tlb.fill(sys::TlbEnt::EMPTY);
    }
    /// Drops what the caches hold for the 4 KiB page at `va`, whatever address space or CPU it belongs to.
    pub(crate) fn drop_va(&mut self, va: u64) {
        let s = vslot(va); self.vrc[s] = VEnt::EMPTY; self.vwc[s] = VEnt::EMPTY; self.vfc[s] = VEnt::EMPTY; self.jumps[s] = Jump::EMPTY;
    }
    /// The epoch cached translations of `va` must carry.
    #[inline(always)]
    pub(crate) fn epoch(&self, va: u64) -> u32 { self.reg.ep[(va >> 55) as usize & 1] }
    #[inline(always)]
    pub(crate) fn vtag(&self, va: u64) -> u64 { (va >> 12) | self.tagk[(va >> 55) as usize & 1] }
    /// Must follow every change of the EL, the MMU switch or a live epoch.
    #[inline(always)]
    pub(crate) fn upd_tags(&mut self) {
        let k = (self.cur_el as u64 & 1) << 62 | (self.mmu_on as u64) << 63;
        self.tagk = [k | (self.reg.ep[0] as u64) << 52, k | (self.reg.ep[1] as u64) << 52];
    }
    /// Remembers that VA page `va` maps to RAM page `pa` (for the given cache).
    #[inline(never)]
    fn vfill(&mut self, which: u8, va: u64, pa: u64) {
        if !self.in_step || !Self::is_ram(pa) { return; }
        let Some(p) = self.page(pa, which == 1).map(|p| p.as_mut_ptr()) else { return };
        if which == 1 && self.is_code_page(p) { return; }
        let e = VEnt { tag: self.vtag(va), delta: (p as usize).wrapping_sub(va as usize & !0xFFF), ptr: p };
        let s = vslot(va);
        match which { 0 => self.vrc[s] = e, 1 => self.vwc[s] = e, _ => self.vfc[s] = e }
    }

    fn mmio_read<H: Host>(&mut self, h: &mut H, addr: u64, size: u32) -> u64 {
        #[cfg(feature = "prof")] crate::prof::ev(7);
        if self.host_mmio {
            let v = h.mmio_read(addr, size);
            if let Some(p) = h.irq_pin() { self.irq_pin = p; }
            if self.poll_chunk != 0 {
                if addr == self.poll_addr && v == self.poll_val {
                    self.poll_n += 1;
                    if self.poll_n >= 32 { self.idle_skip += self.poll_chunk; self.poll_n = 0; }
                } else { self.poll_addr = addr; self.poll_val = v; self.poll_n = 0; }
            }
            return v;
        }
        if (UART_BASE..UART_BASE + 0x1000).contains(&addr) {
            let off = addr - UART_BASE;
            if off == UART_UTRSTAT { return 0x6 | if self.uart_rx.is_empty() { 0 } else { 1 }; }
            if off == UART_URXH { return self.uart_rx.pop_front().unwrap_or(0) as u64; }
            return 0;
        }
        h.mmio_read(addr, size)
    }
    fn mmio_write<H: Host>(&mut self, h: &mut H, addr: u64, val: u64, size: u32) {
        if self.host_mmio {
            self.poll_n = 0; self.poll_addr = u64::MAX;
            h.mmio_write(addr, val, size);
            if let Some(p) = h.irq_pin() { self.irq_pin = p; }
            return;
        }
        if (UART_BASE..UART_BASE + 0x1000).contains(&addr) {
            if addr - UART_BASE == UART_UTXH { h.uart_tx(val as u8); }
            return;
        }
        h.mmio_write(addr, val, size)
    }

    /// Copies RAM [addr, addr+out.len()) into `out` (unbacked pages read as zero). For the framebuffer view.
    pub fn read_block(&mut self, addr: u64, out: &mut [u8]) {
        let mut i = 0usize;
        while i < out.len() {
            let a = addr + i as u64; let off = (a & 0xFFF) as usize; let n = (4096 - off).min(out.len() - i);
            match if Self::is_ram(a) { self.page(a, false) } else { None } { Some(p) => out[i..i + n].copy_from_slice(&p[off..off + n]), None => out[i..i + n].fill(0) }
            i += n;
        }
    }
    pub fn read_phys<H: Host>(&mut self, h: &mut H, addr: u64, size: u32) -> u64 {
        if !Self::is_ram(addr) { return self.mmio_read(h, addr, size); }
        let off = (addr & 0xFFF) as usize;
        let sz = size as usize;
        if off + sz <= 4096 {
            let Some(p) = self.page(addr, false) else { return 0 };
            return match sz {
                8 => u64::from_le_bytes(p[off..off + 8].try_into().unwrap()),
                4 => u32::from_le_bytes(p[off..off + 4].try_into().unwrap()) as u64,
                2 => u16::from_le_bytes(p[off..off + 2].try_into().unwrap()) as u64,
                1 => p[off] as u64,
                _ => { let mut b = [0u8; 8]; b[..sz].copy_from_slice(&p[off..off + sz]); u64::from_le_bytes(b) }
            };
        }
        let mut v = 0u64;
        for i in (0..size as u64).rev() {
            let a = addr + i;
            let byte = self.page(a, false).map(|p| p[(a & 0xFFF) as usize]).unwrap_or(0);
            v = (v << 8) | byte as u64;
        }
        v
    }

    pub fn write_phys<H: Host>(&mut self, h: &mut H, addr: u64, val: u64, size: u32) {
        if !Self::is_ram(addr) { self.mmio_write(h, addr, val, size); return; }
        let off = (addr & 0xFFF) as usize;
        let sz = size as usize;
        if off + sz <= 4096 {
            let p = self.page(addr, true).unwrap();
            let pp = p.as_mut_ptr();
            match sz {
                8 => p[off..off + 8].copy_from_slice(&val.to_le_bytes()),
                4 => p[off..off + 4].copy_from_slice(&(val as u32).to_le_bytes()),
                2 => p[off..off + 2].copy_from_slice(&(val as u16).to_le_bytes()),
                1 => p[off] = val as u8,
                _ => p[off..off + sz].copy_from_slice(&val.to_le_bytes()[..sz]),
            }
            self.note_write(pp);
            return;
        }
        for i in 0..size as u64 {
            let a = addr + i;
            let p = self.page(a, true).unwrap();
            p[(a & 0xFFF) as usize] = (val >> (8 * i)) as u8;
            let pp = p.as_mut_ptr();
            self.note_write(pp);
        }
    }

    /// Virtual read (emu.js readMem). Err = fault pending (instruction aborts).
    #[inline(always)]
    pub fn read_mem<H: Host>(&mut self, h: &mut H, addr: u64, size: u32) -> Result<u64, sys::Exc> {
        let off = addr & 0xFFF;
        if off + size as u64 <= 4096 {
            let e = self.vrc[vslot(addr)];
            if e.tag == self.vtag(addr) { return Ok(unsafe { load_n(e.delta.wrapping_add(addr as usize) as *const u8, size) }); }
        }
        self.read_mem_slow(h, addr, size)
    }
    #[inline(never)]
    fn read_mem_slow<H: Host>(&mut self, h: &mut H, addr: u64, size: u32) -> Result<u64, sys::Exc> {
        #[cfg(feature = "prof")] crate::prof::ev(2);
        if !self.mmu_on {
            let v = self.read_phys(h, addr, size);
            if (addr & 0xFFF) + size as u64 <= 4096 { self.vfill(0, addr, addr); }
            return Ok(v);
        }
        if size > 1 && (addr & 0xFFF) as u32 + size > 4096 {          // page-crossing: per byte, high to low
            let mut v = 0u64;
            for i in (0..size as u64).rev() { v = (v << 8) | self.read_mem(h, addr.wrapping_add(i), 1)?; }
            return Ok(v);
        }
        self.access_write = false;
        match self.translate(h, addr)? {
            Some(pa) => { let v = self.read_phys(h, pa, size); self.vfill(0, addr, pa); Ok(v) }
            None => Ok(0),
        }
    }
    /// Virtual write (emu.js writeMem).
    #[inline(always)]
    pub fn write_mem<H: Host>(&mut self, h: &mut H, addr: u64, val: u64, size: u32) -> Result<(), sys::Exc> {
        let off = addr & 0xFFF;
        if off + size as u64 <= 4096 {
            let e = self.vwc[vslot(addr)];
            if e.tag == self.vtag(addr) { unsafe { store_n(e.delta.wrapping_add(addr as usize) as *mut u8, val, size) }; return Ok(()); }
        }
        self.write_mem_slow(h, addr, val, size)
    }
    #[inline(never)]
    fn write_mem_slow<H: Host>(&mut self, h: &mut H, addr: u64, val: u64, size: u32) -> Result<(), sys::Exc> {
        #[cfg(feature = "prof")] crate::prof::ev(3);
        if !self.mmu_on {
            self.write_phys(h, addr, val, size);
            if (addr & 0xFFF) + size as u64 <= 4096 { self.vfill(1, addr, addr); }
            return Ok(());
        }
        if size > 1 && (addr & 0xFFF) as u32 + size > 4096 {          // page-crossing: per byte, low to high
            for i in 0..size as u64 { self.write_mem(h, addr.wrapping_add(i), (val >> (8 * i)) & 0xFF, 1)?; }
            return Ok(());
        }
        self.access_write = true;
        if let Some(pa) = self.translate(h, addr)? { self.write_phys(h, pa, val, size); self.vfill(1, addr, pa); }
        Ok(())
    }

    pub fn load_bytes(&mut self, addr: u64, bytes: &[u8]) {
        let mut off = 0usize;
        while off < bytes.len() {
            let a = addr + off as u64;
            let po = (a & 0xFFF) as usize;
            let n = (4096 - po).min(bytes.len() - off);
            if Self::is_ram(a) {
                let p = self.page(a, true).unwrap();
                p[po..po + n].copy_from_slice(&bytes[off..off + n]);
                let pp = p.as_mut_ptr();
                self.note_write(pp);
            }
            off += n;
        }
    }

    // ---------------- registers & flags ----------------
    #[inline(always)]
    pub(crate) fn get(&self, i: u32, is_sp: bool) -> u64 { if i == 31 { if is_sp { self.r[32] } else { 0 } } else { self.r[i as usize] } }
    #[inline(always)]
    pub(crate) fn set(&mut self, i: u32, val: u64, is_sp: bool) {
        if i == 31 { if is_sp { self.r[32] = val; } return; }
        self.r[i as usize] = val;
    }
    pub(crate) fn flags_add(&mut self, a: u64, b: u64, bits: u32) { let s = 64 - bits; self.fa = a << s; self.fb = b << s; self.fk = 2; }
    #[inline(always)]
    pub(crate) fn flags_sub(&mut self, a: u64, b: u64, bits: u32) { let s = 64 - bits; self.fa = a << s; self.fb = b << s; self.fk = 1; }
    #[inline(always)]
    pub(crate) fn flags_logic(&mut self, r: u64, bits: u32) { self.fa = r << (64 - bits); self.fk = 3; }
    #[inline(never)]
    fn cond_slow(&self, cond: u32) -> bool {
        let (n, z, c, v) = self.flags();
        match cond >> 1 { 0 => z, 1 => c, 2 => n, 3 => v, 4 => c && !z, 5 => n == v, 6 => n == v && !z, _ => true }
    }
    #[inline(always)]
    pub(crate) fn cond_holds(&self, cond: u32) -> bool {
        let (a, b) = (self.fa, self.fb);
        let r = if self.fk == 1 {
            match cond >> 1 {
                0 => a == b,
                1 => a >= b,
                2 => (a.wrapping_sub(b) as i64) < 0,
                3 => ((a ^ b) & (a ^ a.wrapping_sub(b))) >> 63 != 0,
                4 => a > b,
                5 => a as i64 >= b as i64,
                6 => a as i64 > b as i64,
                _ => true,
            }
        } else { self.cond_slow(cond) };
        if (cond & 1) != 0 && cond != 15 { !r } else { r }
    }
    #[inline(always)]
    pub(crate) fn pac_strip(&self, p: u64) -> u64 { if (p >> 55) & 1 == 1 { p | !self.pac_hi } else { p & self.pac_lo } }
    /// Authentication / XPACD of a data pointer: with top byte ignore on, bits 63:56 are the program's tag and stay.
    #[inline(always)]
    pub(crate) fn pac_strip_data(&self, p: u64) -> u64 {
        let s = self.pac_strip(p);
        s ^ ((s ^ p) & self.tbi[(p >> 55) as usize & 1])
    }
    pub(crate) fn upd_pac(&mut self) {
        let tcr = self.sysregs.val(TCR_EL1);
        let m = |t: u64| { let t = if t == 0 { 25 } else { t }; (1u64 << (64 - t)) - 1 };
        self.pac_lo = m(tcr & 0x3F); self.pac_hi = m((tcr >> 16) & 0x3F);
        self.tbi = [37, 38].map(|b| if tcr >> b & 1 != 0 { 0xFF << 56 } else { 0 });
    }

    #[inline(always)]
    pub(crate) fn undef(&mut self, insn: u32) -> Result<bool, sys::Exc> { self.undef_r(insn) }

    /// emu.js fetchInsn. Ok(None): the fetch failed without an exception (status = trap).
    #[inline(always)]
    fn fetch<H: Host>(&mut self, h: &mut H) -> Result<Option<u32>, sys::Exc> {
        let pc = self.pc;
        if pc & 0xFFF <= 4092 {
            let e = self.vfc[vslot(pc)];
            if e.tag == self.vtag(pc) { return Ok(Some(unsafe { load_n(e.ptr.add((pc & 0xFFF) as usize), 4) } as u32)); }
        }
        self.fetch_slow(h)
    }
    #[inline(never)]
    fn fetch_slow<H: Host>(&mut self, h: &mut H) -> Result<Option<u32>, sys::Exc> {
        #[cfg(feature = "prof")] crate::prof::ev(4);
        let pc = self.pc;
        let pa = if self.mmu_on {
            self.access_fetch = true;
            let r = self.translate(h, pc);
            self.access_fetch = false;
            match r? { Some(pa) => pa, None => return Ok(None) }
        } else { pc };
        if !Self::is_ram(pa) || (pa & 0xFFF) > 4092 { return Ok(Some(self.read_mem(h, pc, 4)? as u32)); }
        let o = (pa & 0xFFF) as usize;
        let w = match self.page(pa, false) {
            Some(p) => u32::from_le_bytes([p[o], p[o + 1], p[o + 2], p[o + 3]]),
            None => return Ok(Some(0)),
        };
        self.vfill(2, pc, pa);
        Ok(Some(w))
    }

    /// Runs up to `max` instructions (emu.js run): async interrupts, idle skip, step.
    pub fn run<H: Host>(&mut self, h: &mut H, max: u64) -> Status {
        let mut n = 0;
        self.jit_install(h);
        while n < max {
            if self.status != Status::Ready { break; }
            if self.bp != 0 && self.pc == self.bp { self.status = Status::Halted; self.bp_hit = true; break; }
            if self.daif != 0x3C0 {
                if self.daif & 0x40 == 0 && self.vt() >= self.fire_at_vt && self.deliver_async(true) {}
                else if self.daif & 0x80 == 0 && self.irq_pin { self.deliver_async(false); }
            }
            if let Some(ip) = self.idle_pc {
                if self.pc == ip && !self.irq_pin && self.fire_at_vt != f64::INFINITY && self.vt() < self.fire_at_vt {
                    if self.no_skip { self.status = Status::Wfi; break; }
                    self.idle_skip = (self.fire_at_vt - self.icount as f64) as u64;
                    self.idle_loop_skips += 1;
                }
            }
            self.pc_ring[self.pc_ring_idx] = self.pc; self.pc_ring_idx = (self.pc_ring_idx + 1) & 63;
            if self.daif & 0x80 != 0 || !self.irq_pin {
                if let Some((k, go)) = self.run_block(h, max - n) {
                    if k > 0 { n += k; if !go { break; } continue; }
                }
            }
            #[cfg(feature = "prof")] crate::prof::ev(5);
            if !self.step(h) { break; }
            n += 1;
        }
        self.status
    }

    /// One instruction (emu.js step): fetch, execute, deliver a pending fault.
    pub fn step<H: Host>(&mut self, h: &mut H) -> bool {
        let start = self.pc;
        self.in_step = true;
        let r = match self.fetch(h) {
            Ok(None) => Ok(false),
            Ok(Some(_)) if self.status == Status::Trap => Ok(false),
            Ok(Some(insn)) => self.exec_d(h, insn),
            Err(e) => Err(e),
        };
        self.in_step = false;
        self.finish(r, start)
    }

    /// Executes `insn` as if fetched at the current PC.
    pub fn exec<H: Host>(&mut self, h: &mut H, insn: u32) -> bool {
        let start = self.pc;
        self.in_step = true;
        let r = self.exec_d(h, insn);
        self.in_step = false;
        self.finish(r, start)
    }

    pub(crate) fn finish_pub(&mut self, r: Result<bool, sys::Exc>, start: u64) -> bool { self.finish(r, start) }
    /// Host pointer of the RAM page holding `pc`, if the fetch cache has it for the current state.
    pub(crate) fn fetch_ptr(&self, pc: u64) -> Option<*mut u8> {
        let e = self.vfc[vslot(pc)];
        if e.tag == self.vtag(pc) { Some(e.ptr) } else { None }
    }
    #[inline(always)]
    fn finish(&mut self, r: Result<bool, sys::Exc>, start: u64) -> bool {
        match r {
            Ok(b) => b,
            Err(()) => {
                let rec = self.pending.take().unwrap_or_default();
                if self.deliver_exception(rec, start) { self.status = Status::Ready; true } else { self.status = Status::Trap; false }
            }
        }
    }

    /// Executes one instruction word at the current PC (mirrors emu.js stepBody).
    pub(crate) fn exec_r<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        self.icount += 1;
        let pc = self.pc;
        let next = pc.wrapping_add(4);
        let rd = insn & 31;
        let rn = (insn >> 5) & 31;
        let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1;
        let bits = if sf != 0 { 64 } else { 32 };
        let wm = wmask(bits);
        let op0 = (insn >> 25) & 0xF;   // A64 top-level encoding group

        // exceptions, hints, barriers, MSR/MRS/SYS, GXF (sys.rs)
        if op0 == 0 || op0 == 10 || op0 == 11 {
            if let Some(r) = self.sys_insn(h, insn)? { return Ok(r); }
        }

        // AdvSIMD/FP (simd.rs): op0 x111, plus the load/store space (SIMD&FP forms).
        // Words it does not claim fall through to the integer decoder, as in emu.js.
        if op0 & 7 == 7 || op0 & 5 == 4 {
            if let Some(r) = self.simd(h, insn)? { return Ok(r); }
        }

        if op0 == 8 || op0 == 9 {
        // --- ADR / ADRP ---
        if insn & 0x1F00_0000 == 0x1000_0000 {
            let imm = sext_imm(((insn >> 3) & 0x1F_FFFC) | ((insn >> 29) & 3), 21);
            let r = if sf != 0 { (pc & !0xFFF).wrapping_add(imm << 12) } else { pc.wrapping_add(imm) };
            self.set(rd, r, false);
            self.pc = next; return Ok(true);
        }

        // --- data-processing immediate ---
        let dpi = (insn >> 25) & 0xF;
        if dpi == 8 || dpi == 9 {
            let op6 = (insn >> 23) & 0x3F;
            match op6 {
                0x22 | 0x23 => {
                    let is_sub = (insn >> 30) & 1 != 0;
                    let set_f = (insn >> 29) & 1 != 0;
                    let mut imm = ((insn >> 10) & 0xFFF) as u64;
                    if (insn >> 22) & 1 != 0 { imm <<= 12; }
                    let a = self.get(rn, true) & wm;
                    let r = if is_sub { a.wrapping_sub(imm) } else { a.wrapping_add(imm) };
                    if set_f { if is_sub { self.flags_sub(a, imm, bits) } else { self.flags_add(a, imm, bits) } }
                    if !(set_f && rd == 31) { self.set(rd, r & wm, !set_f); }
                    self.pc = next; return Ok(true);
                }
                0x24 => {
                    let opc = (insn >> 29) & 3;
                    let Some(imm) = decode_bitmask((insn >> 22) & 1, (insn >> 16) & 0x3F, (insn >> 10) & 0x3F, bits) else { return self.undef(insn) };
                    let a = self.get(rn, false) & wm;
                    let r = (match opc { 1 => a | imm, 2 => a ^ imm, _ => a & imm }) & wm;
                    if opc == 3 { self.flags_logic(r, bits); if rd != 31 { self.set(rd, r, false); } } else { self.set(rd, r, true); }
                    self.pc = next; return Ok(true);
                }
                0x25 => {
                    let opc = (insn >> 29) & 3;
                    let hw = ((insn >> 21) & 3) * 16;
                    let imm16 = ((insn >> 5) & 0xFFFF) as u64;
                    let r = match opc {
                        2 => imm16 << hw,
                        0 => !(imm16 << hw),
                        3 => (self.get(rd, false) & !(0xFFFFu64 << hw)) | (imm16 << hw),
                        _ => return self.undef(insn),
                    };
                    self.set(rd, r & wm, false);
                    self.pc = next; return Ok(true);
                }
                0x26 => { return self.h_bfm(h, insn); }
                0x27 => { return self.h_extr(h, insn); }
                _ => {}
            }
        }

        }

        if op0 == 10 || op0 == 11 {
        // --- branches ---
        if insn & 0x7C00_0000 == 0x1400_0000 {
            let imm = sext_imm(insn & 0x3FF_FFFF, 26);
            if insn >> 31 != 0 { self.set(30, next, false); }
            self.pc = pc.wrapping_add(imm << 2); return Ok(true);
        }
        if insn & 0xFF00_0010 == 0x5400_0000 {
            let imm = sext_imm((insn >> 5) & 0x7FFFF, 19);
            self.pc = if self.cond_holds(insn & 0xF) { pc.wrapping_add(imm << 2) } else { next }; return Ok(true);
        }
        if insn & 0x7E00_0000 == 0x3400_0000 {
            let imm = sext_imm((insn >> 5) & 0x7FFFF, 19);
            let isz = self.get(rd, false) & wm == 0;
            let take = if (insn >> 24) & 1 != 0 { !isz } else { isz };
            self.pc = if take { pc.wrapping_add(imm << 2) } else { next }; return Ok(true);
        }
        if insn & 0x7E00_0000 == 0x3600_0000 {
            let bpos = ((insn >> 31) << 5) | ((insn >> 19) & 0x1F);
            let imm = sext_imm((insn >> 5) & 0x3FFF, 14);
            let bit = (self.get(rd, false) >> bpos) & 1;
            let take = if (insn >> 24) & 1 != 0 { bit == 1 } else { bit == 0 };
            self.pc = if take { pc.wrapping_add(imm << 2) } else { next }; return Ok(true);
        }
        if insn & 0xFFFF_FC1F == 0xD61F_0000 { self.pc = self.get(rn, false); return Ok(true); }
        if insn & 0xFFFF_FC1F == 0xD63F_0000 { let t = self.get(rn, false); self.set(30, next, false); self.pc = t; return Ok(true); }
        if insn == 0xD65F_0BFF || insn == 0xD65F_0FFF { self.pc = self.pac_strip(self.get(30, false)); return Ok(true); }
        {
            let top = insn & 0xFFFF_0000;
            if (top == 0xD71F_0000 || top == 0xD73F_0000) && (insn >> 11) & 1 == 1 {
                let t = self.pac_strip(self.get(rn, false));
                if top == 0xD73F_0000 { self.set(30, next, false); }
                self.pc = t; return Ok(true);
            }
            if (top == 0xD61F_0000 || top == 0xD63F_0000) && (insn >> 10) & 3 == 2 && insn & 31 == 31 {
                let t = self.pac_strip(self.get(rn, false));
                if top == 0xD63F_0000 { self.set(30, next, false); }
                self.pc = t; return Ok(true);
            }
        }
        if insn & 0xFFFF_FC1F == 0xD65F_0000 { self.pc = self.get(rn, false); return Ok(true); }

        }

        if op0 & 5 == 4 {
        // --- LDPSW ---
        {
            let top = insn >> 22;
            if top == 0x1A3 || top == 0x1A5 || top == 0x1A7 {
                let rt2 = (insn >> 10) & 31;
                let imm = sext_imm((insn >> 15) & 0x7F, 7).wrapping_mul(4);
                let base = self.get(rn, true);
                let addr = base.wrapping_add(imm);
                let a0 = if top == 0x1A3 { base } else { addr };
                let w1 = sext(self.read_mem(h, a0, 4)?, 32);
                let w2 = sext(self.read_mem(h, a0.wrapping_add(4), 4)?, 32);
                self.set(rd, w1, false); self.set(rt2, w2, false);
                if top != 0x1A5 { self.set(rn, addr, true); }
                self.pc = next; return Ok(true);
            }
        }
        // --- load/store pair ---
        if insn & 0x7A00_0000 == 0x2800_0000 {
            let opc = (insn >> 30) & 3;
            if opc == 1 || opc == 3 { return self.undef(insn); }
            let size: u32 = if opc == 2 { 8 } else { 4 };
            let l = (insn >> 22) & 1;
            let mode = (insn >> 23) & 7;
            let rt2 = (insn >> 10) & 31;
            let imm = sext_imm((insn >> 15) & 0x7F, 7).wrapping_mul(size as u64);
            let base = self.get(rn, true);
            if !matches!(mode, 0 | 1 | 2 | 3 | 6 | 7) { return self.undef(insn); }
            let addr = base.wrapping_add(imm);
            let is_pre = mode == 3 || mode == 7;
            let is_post = mode == 1 || mode == 5;
            let a0 = if is_post { base } else { addr };
            if l != 0 {
                let v1 = self.read_mem(h, a0, size)?;
                self.set(rd, v1, false);
                let v2 = self.read_mem(h, a0.wrapping_add(size as u64), size)?;
                self.set(rt2, v2, false);
            } else {
                let v1 = self.get(rd, false);
                let v2 = self.get(rt2, false);
                self.write_mem(h, a0, v1, size)?;
                self.write_mem(h, a0.wrapping_add(size as u64), v2, size)?;
            }
            if is_pre || is_post { self.set(rn, addr, true); }
            self.pc = next; return Ok(true);
        }

        // --- STLUR / LDAPUR ---
        if insn & 0x3F00_0000 == 0x1900_0000 && (insn >> 21) & 1 == 0 {
            let size = (insn >> 30) & 3;
            let bytes = 1u32 << size;
            let imm = sext_imm((insn >> 12) & 0x1FF, 9);
            let addr = self.get(rn, true).wrapping_add(imm);
            let b23 = (insn >> 23) & 1;
            let b22 = (insn >> 22) & 1;
            if b23 == 0 && b22 == 0 { let v = self.get(rd, false); self.write_mem(h, addr, v, bytes)?; }
            else if b23 == 0 { let v = self.read_mem(h, addr, bytes)?; self.set(rd, v, false); }
            else {
                if size == 3 { return self.undef(insn); }
                let mut v = sext(self.read_mem(h, addr, bytes)?, bytes * 8);
                if b22 != 0 { v &= 0xFFFF_FFFF; }
                self.set(rd, v, false);
            }
            self.pc = next; return Ok(true);
        }
        // --- LDR literal ---
        if insn & 0x3F00_0000 == 0x1800_0000 {
            let opc = (insn >> 30) & 3;
            if opc == 3 { self.pc = next; return Ok(true); }
            let imm = sext_imm((insn >> 5) & 0x7FFFF, 19);
            let addr = pc.wrapping_add(imm << 2);
            let v = match opc { 0 => self.read_mem(h, addr, 4)?, 1 => self.read_mem(h, addr, 8)?, _ => sext(self.read_mem(h, addr, 4)?, 32) };
            self.set(rd, v, false);
            self.pc = next; return Ok(true);
        }
        // --- LSE atomics ---
        if insn & 0x3F20_0C00 == 0x3820_0000 {
            let size = (insn >> 30) & 3;
            let bytes = 1u32 << size;
            let addr = self.get(rn, true);
            let rs = (insn >> 16) & 31;
            let o3 = (insn >> 15) & 1;
            let opc = (insn >> 12) & 7;
            let m = wmask_bytes(bytes);
            let nb = bytes * 8;
            let old = self.read_mem(h, addr, bytes)? & m;
            let opnd = self.get(rs, false) & m;
            if o3 == 1 && opc == 4 && rs == 31 { self.set(rd, old, false); self.pc = next; return Ok(true); } // LDAPR
            let sg = |x: u64| sval_n(x, nb);
            let nv = if o3 != 0 {
                if opc != 0 { return self.undef(insn); }
                opnd
            } else {
                match opc {
                    0 => old.wrapping_add(opnd) & m,
                    1 => old & !opnd & m,
                    2 => old ^ opnd,
                    3 => old | opnd,
                    4 => if sg(old) >= sg(opnd) { old } else { opnd },
                    5 => if sg(old) <= sg(opnd) { old } else { opnd },
                    6 => if old >= opnd { old } else { opnd },
                    _ => if old <= opnd { old } else { opnd },
                }
            };
            self.write_mem(h, addr, nv, bytes)?;
            self.set(rd, old, false);
            self.pc = next; return Ok(true);
        }
        // --- LDRAA / LDRAB ---
        if insn & 0xFFA0_0400 == 0xF820_0400 {
            let imm = sext_imm((insn >> 12) & 0x1FF, 9);
            // the base is what is authenticated; the loaded value is not touched
            let addr = self.pac_strip_data(self.get(rn, true)).wrapping_add(imm << 3);
            let v = self.read_mem(h, addr, 8)?;
            self.set(rd, v, false);
            if (insn >> 11) & 1 != 0 { self.set(rn, addr, true); }
            self.pc = next; return Ok(true);
        }
        // --- load/store single ---
        if insn & 0x3B00_0000 == 0x3900_0000 || insn & 0x3B00_0000 == 0x3800_0000 { return self.h_ldst(h, insn); }
        // --- exclusives / CAS / LDAR / STLR ---
        if insn & 0x3F00_0000 == 0x0800_0000 {
            let size = (insn >> 30) & 3;
            let bytes = 1u32 << size;
            let addr = self.get(rn, true);
            let rs = (insn >> 16) & 31;
            let rt2 = (insn >> 10) & 31;
            let m = wmask_bytes(bytes);
            let kind = (insn >> 21) & 3;
            let bit23 = (insn >> 23) & 1;
            let o3 = (insn >> 15) & 1;
            // CASP / CASPA / CASPL / CASPAL: bit 31 = 0, bit 23 = 0, bit 21 = 1, Rt2 = 11111; bit 30 = 64-bit pair.
            // (Exclusive pairs LDXP/STXP have bit 31 = 1.) Was decoded as LDXP/STXP, which corrupted
            // OSAtomicDequeue's {head, gen} pair and killed launchd (STAGE5-LOG r54).
            if insn >> 31 == 0 && bit23 == 0 && (insn >> 21) & 1 == 1 && rt2 == 31 {
                if rs & 1 == 1 || rd & 1 == 1 { return self.undef(insn); }
                let eb = if (insn >> 30) & 1 == 1 { 8u32 } else { 4 };
                let em = wmask_bytes(eb);
                let (e1, e2) = (self.get(rs, false) & em, self.get(rs + 1, false) & em);
                let o1 = self.read_mem(h, addr, eb)? & em;
                let o2 = self.read_mem(h, addr.wrapping_add(eb as u64), eb)? & em;
                if o1 == e1 && o2 == e2 {
                    let (n1, n2) = (self.get(rd, false) & em, self.get(rd + 1, false) & em);
                    self.write_mem(h, addr, n1, eb)?;
                    self.write_mem(h, addr.wrapping_add(eb as u64), n2, eb)?;
                }
                self.set(rs, o1, false); self.set(rs + 1, o2, false);
                self.pc = next; return Ok(true);
            }
            if bit23 == 1 && (kind == 1 || kind == 3) {
                if rt2 != 31 { return self.undef(insn); }
                let expected = self.get(rs, false) & m;
                let old = self.read_mem(h, addr, bytes)? & m;
                if old == expected { let v = self.get(rd, false) & m; self.write_mem(h, addr, v, bytes)?; }
                self.set(rs, old, false);
                self.pc = next; return Ok(true);
            }
            if bit23 == 1 && rs == 31 && rt2 == 31 && (kind == 0 || kind == 2) {
                let _ = o3;
                if kind == 0 { let v = self.get(rd, false); self.write_mem(h, addr, v, bytes)?; }
                else { let v = self.read_mem(h, addr, bytes)?; self.set(rd, v, false); }
                self.pc = next; return Ok(true);
            }
            if bit23 == 1 { return self.undef(insn); }
            match kind {
                0 => { let v = self.get(rd, false); self.write_mem(h, addr, v, bytes)?; if rs != 31 { self.set(rs, 0, false); } }
                1 => {
                    let v1 = self.get(rd, false); let v2 = self.get(rt2, false);
                    self.write_mem(h, addr, v1, bytes)?;
                    self.write_mem(h, addr.wrapping_add(bytes as u64), v2, bytes)?;
                    if rs != 31 { self.set(rs, 0, false); }
                }
                2 => { let v = self.read_mem(h, addr, bytes)?; self.set(rd, v, false); }
                _ => {
                    let v1 = self.read_mem(h, addr, bytes)?; self.set(rd, v1, false);
                    let v2 = self.read_mem(h, addr.wrapping_add(bytes as u64), bytes)?; self.set(rt2, v2, false);
                }
            }
            self.pc = next; return Ok(true);
        }

        }

        if op0 & 7 == 5 {
        // --- data-processing register ---
        // --- PACGA ---
        if insn & 0xFFE0_FC00 == 0x9AC0_3000 {
            let klo = self.sysregs.val(APGAKEYLO);
            let khi = self.sysregs.val(APGAKEYHI);
            let mut x = self.get(rn, false) ^ klo;
            let m = self.get(rm, false);
            for i in 0..6u64 {
                // JS: BigInt(i * 0x9E3779B97F4A7C15) — a double product, rounded; reproduce exactly.
                let k = js_bigint_of_double((i as f64) * (0x9E37_79B9_7F4A_7C15u64 as f64));
                x = x.wrapping_add(m ^ khi ^ k);
                x = x.rotate_left(23);
                x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
                x ^= x >> 29;
                x = x.rotate_left(41);
                x = x.wrapping_mul(0x94D0_49BB_1331_11EB);
                x ^= x >> 32;
            }
            self.set(rd, x, false);
            self.pc = next; return Ok(true);
        }
        if insn & 0x1FE0_0000 == 0x0B20_0000 { return self.h_addx(h, insn); }
        if insn & 0x1F20_0000 == 0x0B00_0000 {
            let is_sub = (insn >> 30) & 1 != 0;
            let set_f = (insn >> 29) & 1 != 0;
            let sht = (insn >> 22) & 3;
            let amt = (insn >> 10) & 0x3F;
            if sht == 3 { return self.undef(insn); }
            let b = shift_reg(self.get(rm, false), sht, amt, bits);
            let a = self.get(rn, false) & wm;
            let r = if is_sub { a.wrapping_sub(b) } else { a.wrapping_add(b) };
            if set_f { if is_sub { self.flags_sub(a, b, bits) } else { self.flags_add(a, b, bits) } }
            if !(set_f && rd == 31) { self.set(rd, r & wm, false); }
            self.pc = next; return Ok(true);
        }
        if insn & 0x1F00_0000 == 0x0A00_0000 {
            let opc = (insn >> 29) & 3;
            let sht = (insn >> 22) & 3;
            let mut b = shift_reg(self.get(rm, false), sht, (insn >> 10) & 0x3F, bits);
            if (insn >> 21) & 1 != 0 { b = !b & wm; }
            let a = self.get(rn, false) & wm;
            let r = (match opc { 1 => a | b, 2 => a ^ b, _ => a & b }) & wm;
            if opc == 3 { self.flags_logic(r, bits); }
            if !(opc == 3 && rd == 31) { self.set(rd, r, false); }
            self.pc = next; return Ok(true);
        }
        if insn & 0x1FE0_0000 == 0x1A00_0000 {
            let is_sub = (insn >> 30) & 1 != 0;
            let set_f = (insn >> 29) & 1 != 0;
            let a = self.get(rn, false) & wm;
            let mut b = self.get(rm, false) & wm;
            if is_sub { b = !b & wm; }
            let cin = self.flags().2 as u64;
            let r = a.wrapping_add(b).wrapping_add(cin);
            if set_f {
                let full = a as u128 + b as u128 + cin as u128;
                self.fk = 0;
                self.nf = ((r & sign_bit(bits)) != 0) as u8;
                self.zf = ((r & wm) == 0) as u8;
                self.cf = ((full >> bits) & 1) as u8;
                self.vf = (((!(a ^ b)) & (a ^ r) & sign_bit(bits)) != 0) as u8;
            }
            self.set(rd, r & wm, false);
            self.pc = next; return Ok(true);
        }
        if insn & 0x3FE0_0000 == 0x3A40_0000 { return self.h_ccmp(h, insn); }
        if insn & 0x1FE0_0000 == 0x1A80_0000 {
            let op = (insn >> 30) & 1;
            let op2 = (insn >> 10) & 3;
            let cond = (insn >> 12) & 0xF;
            let a = self.get(rn, false) & wm;
            let b = self.get(rm, false) & wm;
            let alt = match (op, op2) {
                (0, 0) => b,
                (0, 1) => b.wrapping_add(1),
                (1, 0) => !b,
                (1, 1) => b.wrapping_neg(),
                _ => return self.undef(insn),
            };
            let r = if self.cond_holds(cond) { a } else { alt };
            self.set(rd, r & wm, false);
            self.pc = next; return Ok(true);
        }
        if insn & 0xFFFF_0000 == 0xDAC1_0000 { return self.h_pacstrip(h, insn); }
        if insn & 0x5FE0_0000 == 0x5AC0_0000 { return self.h_dp1(h, insn); }
        if insn & 0x1FE0_0000 == 0x1AC0_0000 { return self.h_dp2(h, insn); }
        if insn & 0x1FE0_0000 == 0x1B00_0000 {
            let ra = (insn >> 10) & 31;
            let o0 = (insn >> 15) & 1;
            let prod = (self.get(rn, false) & wm).wrapping_mul(self.get(rm, false) & wm);
            let acc = self.get(ra, false) & wm;
            self.set(rd, (if o0 != 0 { acc.wrapping_sub(prod) } else { acc.wrapping_add(prod) }) & wm, false);
            self.pc = next; return Ok(true);
        }
        if insn >> 31 == 1 && matches!(insn & 0x1FE0_0000, 0x1B20_0000 | 0x1B40_0000 | 0x1BA0_0000 | 0x1BC0_0000) { return self.h_mull(h, insn); }

        }

        self.undef(insn)
    }
}

impl Machine {
    // Decoder arms shared by exec_r and the fast path (fast.rs), so both run the same code.
    #[inline(always)]
    pub(crate) fn h_bfm<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

                    let opc = (insn >> 29) & 3;
                    if (insn >> 22) & 1 != sf { return self.undef(insn); }
                    let immr = (insn >> 16) & 0x3F;
                    let imms = (insn >> 10) & 0x3F;
                    let src = self.get(rn, false) & wm;
                    let lowmask = |w: u32| if w >= 64 { u64::MAX } else { (1u64 << w) - 1 };
                    let r = if imms >= immr {
                        let width = imms - immr + 1;
                        let m = lowmask(width);
                        let field = (src >> immr) & m;
                        match opc { 1 => ((self.get(rd, false) & wm) & !m) | field, 0 => sext(field, width) & wm, _ => field }
                    } else {
                        // emu.js shifts by (bits - immr) as a BigInt; for the reserved 32-bit
                        // encodings with immr >= 32 that amount is negative (= right shift).
                        let sh = bits as i32 - immr as i32;
                        let shl = |v: u64| if sh >= 64 { 0 } else if sh >= 0 { v << sh } else { v >> (-sh) };
                        let m = shl(lowmask(imms + 1));
                        let field = shl(src) & m;
                        match opc {
                            1 => ((self.get(rd, false) & wm) & !m) | field,
                            0 => { let fv = src & lowmask(imms + 1); shl(sext(fv, imms + 1)) & wm }
                            _ => field,
                        }
                    };
                    self.set(rd, r & wm, false);
                    self.pc = next; return Ok(true);
                
    }

    #[inline(always)]
    pub(crate) fn h_extr<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

                    let lsb = (insn >> 10) & 0x3F;
                    let hi = (self.get(rn, false) & wm) as u128;
                    let lo = (self.get(rm, false) & wm) as u128;
                    let concat = (hi << bits) | lo;
                    self.set(rd, ((concat >> lsb) as u64) & wm, false);
                    self.pc = next; return Ok(true);
                
    }

    #[inline(always)]
    pub(crate) fn h_ldst<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let size = (insn >> 30) & 3;
            let opc = (insn >> 22) & 3;
            let bytes = 1u32 << size;
            let unsigned_off = insn & 0x3B00_0000 == 0x3900_0000;
            if size == 3 && opc == 2 { self.pc = next; return Ok(true); } // PRFM (imm, unscaled, register): a hint, never faults (r122: opc 2, not 3)
            let base = self.get(rn, true);
            let mut wb: Option<u64> = None;
            let addr;
            if unsigned_off {
                addr = base.wrapping_add((((insn >> 10) & 0xFFF) * bytes) as u64);
            } else if (insn >> 21) & 1 != 0 && (insn >> 10) & 3 == 2 {
                let opt = (insn >> 13) & 7;
                let sh = if (insn >> 12) & 1 != 0 { size } else { 0 };
                let mut ext = self.get(rm, false);
                match opt {
                    2 => ext &= 0xFFFF_FFFF,
                    6 => ext = sext(ext & 0xFFFF_FFFF, 32),
                    3 | 7 => {}
                    _ => return self.undef(insn),
                }
                addr = base.wrapping_add(ext << sh);
            } else {
                let imm = sext_imm((insn >> 12) & 0x1FF, 9);
                match (insn >> 10) & 3 {
                    0 => addr = base.wrapping_add(imm),
                    3 => { addr = base.wrapping_add(imm); wb = Some(addr); }
                    1 => { addr = base; wb = Some(base.wrapping_add(imm)); }
                    _ => return self.undef(insn),
                }
            }
            if opc == 0 {
                let v = self.get(rd, false);
                self.write_mem(h, addr, v, bytes)?;
            } else {
                let raw = self.read_mem(h, addr, bytes)?;
                let val = match opc { 1 => raw, 2 => sext(raw, bytes * 8), _ => sext(raw, bytes * 8) & 0xFFFF_FFFF };   // opc 2: Xt, 3: Wt
                self.set(rd, if sf != 0 || opc == 2 { val } else { val & 0xFFFF_FFFF }, false);
            }
            if let Some(w) = wb { self.set(rn, w, true); }
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_addx<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let is_sub = (insn >> 30) & 1 != 0;
            let set_f = (insn >> 29) & 1 != 0;
            let opt = (insn >> 13) & 7;
            let sh = (insn >> 10) & 7;
            let from = [8u32, 16, 32, 64][(opt & 3) as usize];
            let mut ext = self.get(rm, false) & wmask_bits(from);
            if opt >= 4 { ext = sext(ext, from); }
            let ext = ext.wrapping_shl(sh);
            let a = self.get(rn, true) & wm;
            let r = if is_sub { a.wrapping_sub(ext) } else { a.wrapping_add(ext) };
            if set_f { if is_sub { self.flags_sub(a, ext, bits) } else { self.flags_add(a, ext, bits) } }
            if !(set_f && rd == 31) { self.set(rd, r & wm, !set_f); }
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_ccmp<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let is_sub = (insn >> 30) & 1 != 0;
            let cond = (insn >> 12) & 0xF;
            let nzcv = insn & 0xF;
            let a = self.get(rn, false) & wm;
            let b = if (insn >> 11) & 1 == 1 { ((insn >> 16) & 0x1F) as u64 } else { self.get(rm, false) & wm };
            if self.cond_holds(cond) {
                if is_sub { self.flags_sub(a, b, bits) } else { self.flags_add(a, b, bits) }
            } else {
                self.set_nzcv(nzcv);
            }
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_pacstrip<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let pop = (insn >> 10) & 0x3F;
            if (4..=7).contains(&pop) || (12..=15).contains(&pop) || pop == 16 || pop == 17 {
                let v = self.get(rd, false);
                let v = if matches!(pop, 6 | 7 | 14 | 15 | 17) { self.pac_strip_data(v) } else { self.pac_strip(v) };
                self.set(rd, v, false);
            }
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_dp1<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let opc = (insn >> 10) & 0x3F;
            let a = self.get(rn, false) & wm;
            let r = match opc {
                0 => if bits == 64 { a.reverse_bits() } else { (a as u32).reverse_bits() as u64 },
                1 => {
                    let mut r = 0u64;
                    let mut i = 0;
                    while i < bits { r |= ((a >> i) & 0xFF) << (i + 8) | ((a >> (i + 8)) & 0xFF) << i; i += 16; }
                    r
                }
                2 => if bits == 64 { a.swap_bytes().rotate_left(32) } else { (a as u32).swap_bytes() as u64 },   // REV32 on X: each word on its own
                3 => a.swap_bytes(),
                4 => if bits == 64 { a.leading_zeros() as u64 } else { (a as u32).leading_zeros() as u64 },
                5 => {
                    let sign = (a >> (bits - 1)) & 1;
                    let mut r = (bits - 1) as u64;
                    let mut i = bits as i32 - 2;
                    while i >= 0 {
                        if (a >> i) & 1 != sign { r = (bits as i32 - 2 - i) as u64; break; }
                        i -= 1;
                    }
                    r
                }
                _ => return self.undef(insn),
            };
            self.set(rd, r & wm, false);
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_dp2<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let opc = (insn >> 10) & 0x3F;
            let a = self.get(rn, false) & wm;
            let b = self.get(rm, false) & wm;
            let r = match opc {
                2 => if b == 0 { 0 } else { a / b },
                3 => if b == 0 { 0 } else { (sval(a, bits).wrapping_div(sval(b, bits))) as u64 & wm },
                8..=11 => shift_reg(a, opc - 8, (b & (bits as u64 - 1)) as u32, bits),
                16..=23 if (sf == 1) == (opc & 3 == 3) => {   // CRC32B/H/W/X and CRC32C..: reflected polynomial, no pre/post inversion
                    let poly = if opc >= 20 { 0x82F6_3B78u32 } else { 0xEDB8_8320 };
                    let v = self.get(rm, false); let mut c = self.get(rn, false) as u32;
                    for i in 0..1u32 << (opc & 3) { c ^= (v >> (8 * i)) as u8 as u32; for _ in 0..8 { c = if c & 1 != 0 { (c >> 1) ^ poly } else { c >> 1 }; } }
                    c as u64
                }
                _ => return self.undef(insn),
            };
            self.set(rd, r & wm, false);
            self.pc = next; return Ok(true);
        
    }

    #[inline(always)]
    pub(crate) fn h_mull<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, sys::Exc> {
        let _ = &h;
        let pc = self.pc; let next = pc.wrapping_add(4);
        let rd = insn & 31; let rn = (insn >> 5) & 31; let rm = (insn >> 16) & 31;
        let sf = (insn >> 31) & 1; let bits = if sf != 0 { 64 } else { 32 }; let wm = wmask(bits);
        let _ = (pc, next, rd, rn, rm, sf, bits, wm);

            let op31 = (insn >> 21) & 7;
            let o0 = (insn >> 15) & 1;
            let ra = (insn >> 10) & 31;
            let r = if op31 == 2 || op31 == 6 {
                if ra != 31 { return self.undef(insn); }
                let a = self.get(rn, false);
                let b = self.get(rm, false);
                if op31 == 2 { (((a as i64 as i128) * (b as i64 as i128)) >> 64) as u64 }
                else { (((a as u128) * (b as u128)) >> 64) as u64 }
            } else {
                let a32 = self.get(rn, false) & 0xFFFF_FFFF;
                let b32 = self.get(rm, false) & 0xFFFF_FFFF;
                let prod = if op31 == 1 { ((a32 as u32 as i32 as i64) * (b32 as u32 as i32 as i64)) as u64 } else { a32.wrapping_mul(b32) };
                let acc = self.get(ra, false);
                if o0 != 0 { acc.wrapping_sub(prod) } else { acc.wrapping_add(prod) }
            };
            self.set(rd, r, false);
            self.pc = next; return Ok(true);
        
    }
}

#[inline(always)]
fn wmask_bytes(bytes: u32) -> u64 { wmask_bits(bytes * 8) }
#[inline(always)]
fn wmask_bits(b: u32) -> u64 { if b >= 64 { u64::MAX } else { (1u64 << b) - 1 } }
#[inline(always)]
fn sval_n(x: u64, nb: u32) -> i64 { sext(x, nb) as i64 }

/// Reproduces JS `BigInt(d) & (2^64-1)` for a finite, integral, non-negative double.
fn js_bigint_of_double(d: f64) -> u64 {
    if d == 0.0 { return 0; }
    let b = d.to_bits();
    let exp = ((b >> 52) & 0x7FF) as i32 - 1075;
    let mant = (b & ((1u64 << 52) - 1)) | (1u64 << 52);
    if exp >= 64 { 0 } else if exp >= 0 { mant.wrapping_shl(exp as u32) } else { mant >> (-exp) }
}

pub mod wasm_api;
mod simd;
mod neon;
mod fast;
mod pages;
mod vec;
mod jit;
#[cfg(feature = "prof")]
pub mod prof;
pub mod sys;

/// The per-CPU half of a Machine: everything a second ARM64 core needs of its own while it shares
/// physical RAM (pages, code_bits) and the decode/block caches' backing store with the first.
/// `Machine::swap_ctx` exchanges it with the live CPU state; the caches that depend on the
/// translation regime (TLB, VA->host-page caches, built blocks) are invalidated by epoch bumps.
pub struct CpuCtx {
    pub r: [u64; 34], pub vr: [u128; 32], pub pc: u64, pub nzcv: [u8; 4],
    pub pac_lo: u64, pub pac_hi: u64, pub tbi: [u64; 2], pub icount: u64, pub status: Status, pub last_insn: u32,
    pub sysregs: SysMap,
    pub sp_alt: u64, pub spsel: u8, pub cur_el: u8, pub daif: u32, pub irq_pin: bool, pub idle_skip: u64,
    pub fire_at_vt: f64, pub cntv_deadline: Option<i128>, pub mmu_on: bool, pub in_gl: bool,
    pub gxf_bank: SysMap, pub gxf_enters: u64,
    pub exc_count: u64, pub async_count: u64, pub idle_pc: Option<u64>,
    pub(crate) pending: Option<sys::Fault>,
    pub(crate) reg: Regime,
    pub pc_ring: [u64; 64], pub pc_ring_idx: usize, pub bp: u64, pub bp_hit: bool,
}
impl CpuCtx {
    /// A core held in reset: EL1, interrupts masked, MMU off, SP_EL1 selected.
    pub fn new() -> Self {
        CpuCtx { r: [0; 34], vr: [0; 32], pc: 0, nzcv: [0; 4], pac_lo: (1u64 << 39) - 1, pac_hi: (1u64 << 39) - 1, tbi: [0; 2],
            icount: 0, status: Status::Ready, last_insn: 0, sysregs: SysMap::default(), sp_alt: 0, spsel: 1, cur_el: 1,
            daif: 0x3C0, irq_pin: false, idle_skip: 0, fire_at_vt: f64::INFINITY, cntv_deadline: None, mmu_on: false,
            in_gl: false, gxf_bank: SysMap::default(), gxf_enters: 0, exc_count: 0, async_count: 0, idle_pc: None,
            pending: None, reg: Regime::default(), pc_ring: [0; 64], pc_ring_idx: 0, bp: 0, bp_hit: false }
    }
}
impl Default for CpuCtx { fn default() -> Self { Self::new() } }

impl Machine {
    /// Exchange the live CPU with `o` (the other core). RAM is shared; every cache keyed by the
    /// translation regime carries epochs (Regime) that only its own CPU has, so nothing needs flushing.
    pub fn swap_ctx(&mut self, o: &mut CpuCtx) {
        use std::mem::swap;
        swap(&mut self.r, &mut o.r); swap(&mut self.vr, &mut o.vr); swap(&mut self.pc, &mut o.pc);
        let f = self.nzcv(); let [n, z, c, v] = o.nzcv.map(|x| x as u32); self.set_nzcv(n << 3 | z << 2 | c << 1 | v);
        o.nzcv = [(f >> 3 & 1) as u8, (f >> 2 & 1) as u8, (f >> 1 & 1) as u8, (f & 1) as u8];
        swap(&mut self.pac_lo, &mut o.pac_lo); swap(&mut self.pac_hi, &mut o.pac_hi); swap(&mut self.tbi, &mut o.tbi);
        swap(&mut self.icount, &mut o.icount); swap(&mut self.status, &mut o.status); swap(&mut self.last_insn, &mut o.last_insn);
        swap(&mut self.sysregs, &mut o.sysregs); swap(&mut self.sp_alt, &mut o.sp_alt); swap(&mut self.spsel, &mut o.spsel);
        swap(&mut self.cur_el, &mut o.cur_el); swap(&mut self.daif, &mut o.daif); swap(&mut self.irq_pin, &mut o.irq_pin);
        swap(&mut self.idle_skip, &mut o.idle_skip); swap(&mut self.fire_at_vt, &mut o.fire_at_vt);
        swap(&mut self.cntv_deadline, &mut o.cntv_deadline); swap(&mut self.mmu_on, &mut o.mmu_on); swap(&mut self.in_gl, &mut o.in_gl);
        swap(&mut self.gxf_bank, &mut o.gxf_bank); swap(&mut self.gxf_enters, &mut o.gxf_enters);
        swap(&mut self.exc_count, &mut o.exc_count); swap(&mut self.async_count, &mut o.async_count);
        swap(&mut self.idle_pc, &mut o.idle_pc); swap(&mut self.pending, &mut o.pending);
        swap(&mut self.pc_ring, &mut o.pc_ring); swap(&mut self.pc_ring_idx, &mut o.pc_ring_idx);
        swap(&mut self.bp, &mut o.bp); swap(&mut self.bp_hit, &mut o.bp_hit);
        swap(&mut self.reg, &mut o.reg);
        if self.reg.ep[0] == 0 || self.reg.gen != self.ep_gen { self.flush_tlb(); }      // just out of reset, or its epochs were recycled meanwhile
        self.upd_tags();
    }
}
