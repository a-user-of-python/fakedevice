//! Page JIT: compiles every instruction of a hot 4 KB code page into one WebAssembly function
//! `(machine: i32, budget: i32) -> i32`. The host (JS) compiles it against the core's own memory
//! and installs it in the core's function table; the core calls it by table index.
//!
//! Each instruction of the page has an entry point (a br_table dispatch on the PC); straight-line
//! code falls through, and branches re-dispatch, so loops inside the page never leave the
//! function. Guest state (Machine::r, flags, pc, icount) is read and written in place through the
//! machine pointer the core passes in. Guest memory goes through the interpreter's virtual-page
//! caches (vrc / vwc), inline. The code never calls back into the core: before any instruction it
//! does not handle (unsupported op, cache miss, page-crossing access, the idle PC, the budget
//! reached, leaving the page) it stores that instruction's PC, adds the completed count to icount
//! and returns it. The interpreter then runs that instruction itself, so faults, MMIO, system
//! instructions and code-page writes all take the exact interpreter path. An instruction is only
//! abandoned before it has changed any state, so the replay is exact.
use crate::fast::D;
use crate::Machine;

// ---- wasm opcodes ----
const I32_CONST: u8 = 0x41; const I64_CONST: u8 = 0x42;
const LGET: u8 = 0x20; const LSET: u8 = 0x21;
const I64_ADD: u8 = 0x7c; const I64_SUB: u8 = 0x7d; const I64_MUL: u8 = 0x7e; const I64_AND: u8 = 0x83;
const I64_OR: u8 = 0x84; const I64_XOR: u8 = 0x85; const I64_SHL: u8 = 0x86; const I64_SHR_S: u8 = 0x87;
const I64_SHR_U: u8 = 0x88; const I64_ROTR: u8 = 0x8a;
const I64_EQZ: u8 = 0x50; const I64_NE: u8 = 0x52; const I64_LT_U: u8 = 0x54; const I64_GT_U: u8 = 0x56; const I64_GE_U: u8 = 0x5a;
const I32_EQZ: u8 = 0x45; const I32_EQ: u8 = 0x46; const I32_NE: u8 = 0x47; const I32_AND: u8 = 0x71;
const I32_OR: u8 = 0x72; const I32_XOR: u8 = 0x73; const I32_SHL: u8 = 0x74; const I32_ADD: u8 = 0x6a; const I32_ROTR: u8 = 0x78;
const I32_WRAP: u8 = 0xa7; const I64_EXT_U: u8 = 0xad;
const I64_EXT8_S: u8 = 0xc2; const I64_EXT16_S: u8 = 0xc3; const I64_EXT32_S: u8 = 0xc4;
const I32_LOAD: u8 = 0x28; const I64_LOAD: u8 = 0x29; const I32_LOAD8_U: u8 = 0x2d;
const I64_LOAD8_U: u8 = 0x31; const I64_LOAD16_U: u8 = 0x33; const I64_LOAD32_U: u8 = 0x35;
const I64_STORE: u8 = 0x37; const I32_STORE8: u8 = 0x3a; const I64_STORE8: u8 = 0x3c; const I64_STORE16: u8 = 0x3d; const I64_STORE32: u8 = 0x3e;
const IF: u8 = 0x04; const END: u8 = 0x0b; const RETURN: u8 = 0x0f; const SELECT: u8 = 0x1b;
const VOID: u8 = 0x40;

const BR_IF: u8 = 0x0d; const I32_STORE: u8 = 0x36; const LOOP: u8 = 0x03; const BLOCK: u8 = 0x02; const BR: u8 = 0x0c; const BR_TABLE: u8 = 0x0e; const ELSE: u8 = 0x05;
const I64_DIV_U: u8 = 0x80; const I64_DIV_S: u8 = 0x7f; const I64_CLZ: u8 = 0x79; const I32_CLZ: u8 = 0x67;
const I64_EQ: u8 = 0x51; const I32_MUL: u8 = 0x6c; const I32_SHR_U: u8 = 0x76; const I32_AND_: u8 = 0x71; const I32_EQ_: u8 = 0x46; const RETURN_CALL_INDIRECT: u8 = 0x13; const I32_GE_U: u8 = 0x4f; const I32_LT_U: u8 = 0x49;

// params: 0 machine base (i32), 1 budget (i32); locals: i64 2..=7, i32 8..=12
const LBASE: u32 = 0; const LBUDGET: u32 = 1;
const LA: u32 = 2; const LB: u32 = 3; const LR: u32 = 4; const LADDR: u32 = 5; const LADDR2: u32 = 6; const LPC: u32 = 7;
const LE: u32 = 8; const LP: u32 = 9; const LP2: u32 = 10; const LN: u32 = 11;
/// Instructions already added to icount (and taken off LBUDGET) before an interpreter fallback.
const LT: u32 = 12;
/// First of 34 i64 locals caching Machine::r[0..34) while a page runs (register caching, `jit_rc`).
const LRC: u32 = 13;
const NREG: u32 = 34;
const CALL: u8 = 0x10; const I32_SUB: u8 = 0x6b;


struct E { c: Vec<u8> }
impl E {
    fn b(&mut self, x: u8) { self.c.push(x); }
    fn u(&mut self, mut v: u64) { loop { let b = (v & 0x7f) as u8; v >>= 7; if v == 0 { self.b(b); break; } self.b(b | 0x80); } }
    fn s(&mut self, mut v: i64) {
        loop {
            let b = (v & 0x7f) as u8; v >>= 7;
            if (v == 0 && b & 0x40 == 0) || (v == -1 && b & 0x40 != 0) { self.b(b); break; }
            self.b(b | 0x80);
        }
    }
    fn i32c(&mut self, v: u32) { self.b(I32_CONST); self.s(v as i32 as i64); }
    fn i64c(&mut self, v: u64) { self.b(I64_CONST); self.s(v as i64); }
    fn get(&mut self, l: u32) { self.b(LGET); self.u(l as u64); }
    fn set(&mut self, l: u32) { self.b(LSET); self.u(l as u64); }
    fn mem(&mut self, op: u8, align: u32, off: u32) { self.b(op); self.u(align as u64); self.u(off as u64); }
}

/// Field offsets (from the machine pointer) and the cache arrays' absolute addresses.
pub(crate) struct Addrs { r: u32, n: u32, z: u32, c: u32, v: u32, pc: u32, icount: u32, mem_epoch: u32, code_epoch: u32, jit_acc: u32, vfc: u32, links: u32, chain: bool, vrc: u32, vwc: u32, pac_lo: u32, pac_hi: u32, helper: u32, vr: u32 }
impl Addrs {
    pub(crate) fn of(m: &Machine) -> Addrs {
        Addrs {
            r: std::mem::offset_of!(Machine, r) as u32, n: std::mem::offset_of!(Machine, n) as u32,
            z: std::mem::offset_of!(Machine, z) as u32, c: std::mem::offset_of!(Machine, c) as u32,
            v: std::mem::offset_of!(Machine, v) as u32, pc: std::mem::offset_of!(Machine, pc) as u32,
            icount: std::mem::offset_of!(Machine, icount) as u32, mem_epoch: std::mem::offset_of!(Machine, mem_epoch) as u32,
            code_epoch: std::mem::offset_of!(Machine, code_epoch) as u32, jit_acc: std::mem::offset_of!(Machine, jit_acc) as u32,
            vfc: m.vfc_ptr() as usize as u32, links: m.links_ptr() as usize as u32, chain: m.jit_chain && cfg!(target_arch = "wasm32"),
            vrc: m.vrc_ptr() as usize as u32, vwc: m.vwc_ptr() as usize as u32,
            pac_lo: std::mem::offset_of!(Machine, pac_lo) as u32, pac_hi: std::mem::offset_of!(Machine, pac_hi) as u32, vr: std::mem::offset_of!(Machine, vr) as u32,
            #[cfg(target_arch = "wasm32")]
            helper: 1,
            #[cfg(not(target_arch = "wasm32"))]
            helper: 0,
        }
    }
}

struct G<'a> { e: E, a: &'a Addrs, hi: u64, depth: u32, rc: bool, used: u64, dirty: u64, used_all: u64, dirty_all: u64 }

impl<'a> G<'a> {
    // ---- guest state through the machine pointer ----
    fn ld_reg(&mut self, slot: u8) {
        if slot == 31 { self.e.i64c(0); return; }
        if self.rc { self.used |= 1 << slot; self.e.get(LRC + slot as u32); return; }
        self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.r + 8 * slot as u32);
    }
    fn st_reg(&mut self, slot: u8, l: u32) {
        if self.rc { self.used |= 1 << slot; self.dirty |= 1 << slot; self.e.get(l); self.e.set(LRC + slot as u32); return; }
        self.e.get(LBASE); self.e.get(l); self.e.mem(I64_STORE, 3, self.a.r + 8 * slot as u32);
    }
    /// Register caching: write the cached registers in `mask` back to the machine / reload them from it.
    fn spill(&mut self, mask: u64) {
        for s in 0..NREG { if mask >> s & 1 != 0 { self.e.get(LBASE); self.e.get(LRC + s); self.e.mem(I64_STORE, 3, self.a.r + 8 * s); } }
    }
    fn reload(&mut self, mask: u64) {
        for s in 0..NREG { if mask >> s & 1 != 0 { self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.r + 8 * s); self.e.set(LRC + s); } }
    }
    fn mask(&mut self, w64: bool) { if !w64 { self.e.i64c(0xFFFF_FFFF); self.e.b(I64_AND); } }
    fn flag(&mut self, off: u32, emit_i32: impl FnOnce(&mut Self)) { self.e.get(LBASE); emit_i32(self); self.e.mem(I32_STORE8, 0, off); }
    fn ld_flag(&mut self, off: u32) { self.e.get(LBASE); self.e.mem(I32_LOAD8_U, 0, off); }
    // ---- control ----
    fn open_if(&mut self) { self.e.b(IF); self.e.b(VOID); self.depth += 1; }
    fn else_(&mut self) { self.e.b(ELSE); }
    fn close(&mut self) { self.e.b(END); self.depth -= 1; }
    /// Leave the function before the instruction at `pc` (none of it done).
    fn exit_at(&mut self, pc: u64) { self.e.i64c(pc); self.e.set(LPC); self.e.b(BR); self.e.u(self.depth as u64); }
    /// The instruction completed and the next PC is in LPC: count it, re-dispatch.
    fn redispatch(&mut self) { self.count(); self.e.b(BR); self.e.u(self.depth as u64 + 1); }
    /// Page chaining: the target PC is outside this page (LP2 == 1024), the budget has room and the target page is
    /// compiled and still valid (fetch cache, region link table): store pc/icount, hand the instruction count to
    /// Machine::jit_acc and tail-call the target page. Anything else falls through to the normal exit.
    fn chain(&mut self, va_page: u64, rc: bool, dirty_all: u64) {
        let (vfc, links, hi) = (self.a.vfc, self.a.links, self.hi);
        let e = &mut self.e;
        e.get(LP2); e.i32c(1024); e.b(I32_EQ_);
        e.get(LN); e.get(LBUDGET); e.b(I32_LT_U); e.b(I32_AND_);
        e.get(LPC); e.i64c(3); e.b(I64_AND); e.b(I64_EQZ); e.b(I32_AND_);
        e.b(IF); e.b(VOID); e.b(BLOCK); e.b(VOID);
        // fetch cache entry of the target page
        e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.get(LPC); e.i64c(20); e.b(I64_SHR_U); e.b(I64_XOR);
        e.i64c((crate::VC - 1) as u64); e.b(I64_AND); e.b(I32_WRAP); e.i32c(4); e.b(I32_SHL); e.i32c(vfc); e.b(I32_ADD); e.set(LE);
        e.get(LE); e.mem(I64_LOAD, 3, crate::VENT_TAG); e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.i64c(hi); e.b(I64_OR); e.b(I64_NE);
        e.get(LE); e.mem(I32_LOAD, 2, crate::VENT_EP); e.get(LBASE); e.mem(I32_LOAD, 2, self.a.mem_epoch); e.b(I32_NE); e.b(I32_OR);
        e.b(BR_IF); e.u(0);
        e.get(LE); e.mem(I32_LOAD, 2, crate::VENT_PTR); e.set(LP);
        // link slot = rslot(pc, host)
        e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.get(LPC); e.i64c(22); e.b(I64_SHR_U); e.b(I64_XOR); e.b(I32_WRAP);
        e.get(LP); e.i32c(12); e.b(I32_SHR_U); e.i32c(0x9E37); e.b(I32_MUL); e.b(I32_XOR);
        e.i32c(crate::fast::RN as u32 - 1); e.b(I32_AND_); e.i32c(24); e.b(I32_MUL); e.i32c(links); e.b(I32_ADD); e.set(LE);
        e.get(LE); e.mem(I64_LOAD, 3, 0); e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.i64c(hi); e.b(I64_OR); e.b(I64_NE); e.b(BR_IF); e.u(0);
        e.get(LE); e.mem(I32_LOAD, 2, 8); e.get(LP); e.b(I32_NE); e.b(BR_IF); e.u(0);
        e.get(LE); e.mem(I32_LOAD, 2, 12); e.get(LBASE); e.mem(I32_LOAD, 2, self.a.code_epoch); e.b(I32_NE); e.b(BR_IF); e.u(0);
        e.get(LE); e.mem(I32_LOAD, 2, 16); e.b(I32_EQZ); e.b(BR_IF); e.u(0);
        let _ = va_page;
        // commit: pc, icount += LN, jit_acc += LN + LT
        let (icount, mpc, acc) = (self.a.icount, self.a.pc, self.a.jit_acc);
        e.get(LBASE); e.get(LPC); e.mem(I64_STORE, 3, mpc);
        e.get(LBASE); e.get(LBASE); e.mem(I64_LOAD, 3, icount); e.get(LN); e.b(I64_EXT_U); e.b(I64_ADD); e.mem(I64_STORE, 3, icount);
        e.get(LBASE); e.get(LBASE); e.mem(I32_LOAD, 2, acc); e.get(LN); e.b(I32_ADD); e.get(LT); e.b(I32_ADD); e.mem(I32_STORE, 2, acc);
        if rc { let _ = dirty_all; }
        if rc { self.spill(dirty_all); }
        let e = &mut self.e;
        e.get(LBASE); e.get(LBUDGET); e.get(LN); e.b(I32_SUB);
        e.get(LE); e.mem(I32_LOAD, 2, 16);
        e.b(RETURN_CALL_INDIRECT); e.u(0); e.u(0);
        e.b(END); e.b(END);
    }
    /// Runs word `insn` at `pc` in the interpreter (Machine::jit_safe through the function table):
    /// icount is brought up to date first; if the word did not simply fall through, leave with the
    /// PC it left in the machine.
    fn safe(&mut self, insn: u32, pc: u64) {
        let (icount, mpc, helper) = (self.a.icount, self.a.pc, self.a.helper);
        let e = &mut self.e;
        e.get(LBASE); e.get(LBASE); e.mem(I64_LOAD, 3, icount); e.get(LN); e.b(I64_EXT_U); e.b(I64_ADD); e.mem(I64_STORE, 3, icount);
        e.get(LT); e.get(LN); e.b(I32_ADD); e.i32c(1); e.b(I32_ADD); e.set(LT);
        e.get(LBUDGET); e.get(LN); e.b(I32_SUB); e.i32c(1); e.b(I32_SUB); e.set(LBUDGET);
        e.i32c(0); e.set(LN);
        e.get(LBASE); e.i64c(pc); e.mem(I64_STORE, 3, mpc);
        if self.rc { let d = self.dirty_all; self.spill(d); }
        let e = &mut self.e;
        let _ = helper; e.get(LBASE); e.i32c(insn); e.b(CALL); e.u(0);              // import 0: env.h = krnl_jit_safe
        if self.rc { let u = self.used_all; self.reload(u); }
        self.e.b(I32_EQZ);
        self.open_if(); self.e.get(LBASE); self.e.mem(I64_LOAD, 3, mpc); self.e.set(LPC); self.e.b(BR); self.e.u(self.depth as u64); self.close();
    }
    fn count(&mut self) { self.e.get(LN); self.e.i32c(1); self.e.b(I32_ADD); self.e.set(LN); }
    /// Guest VA in local `la` (size bytes) through cache `cache` -> host address in i32 local `lp`;
    /// leaves before instruction `pc` on a miss or a page-crossing access.
    fn translate(&mut self, la: u32, size: u32, cache: u32, lp: u32, pc: u64) {
        self.e.get(la); self.e.i64c(0xFFF); self.e.b(I64_AND); self.e.i64c(size as u64); self.e.b(I64_ADD); self.e.i64c(4096); self.e.b(I64_GT_U);
        self.open_if(); self.exit_at(pc); self.close();
        let e = &mut self.e;
        e.get(la); e.i64c(12); e.b(I64_SHR_U); e.get(la); e.i64c(20); e.b(I64_SHR_U); e.b(I64_XOR);
        e.i64c((crate::VC - 1) as u64); e.b(I64_AND); e.b(I32_WRAP); e.i32c(4); e.b(I32_SHL); e.i32c(cache); e.b(I32_ADD); e.set(LE);
        e.get(LE); e.mem(I64_LOAD, 3, crate::VENT_TAG); e.get(la); e.i64c(12); e.b(I64_SHR_U); e.i64c(self.hi); e.b(I64_OR); e.b(I64_NE);
        e.get(LE); e.mem(I32_LOAD, 2, crate::VENT_EP); e.get(LBASE); e.mem(I32_LOAD, 2, self.a.mem_epoch); e.b(I32_NE); e.b(I32_OR);
        self.open_if(); self.exit_at(pc); self.close();
        let e = &mut self.e;
        e.get(LE); e.mem(I32_LOAD, 2, crate::VENT_PTR); e.get(la); e.b(I32_WRAP); e.i32c(0xFFF); e.b(I32_AND); e.b(I32_ADD); e.set(lp);
    }
    fn load_n(&mut self, lp: u32, size: u32) {
        self.e.get(lp);
        match size { 8 => self.e.mem(I64_LOAD, 0, 0), 4 => self.e.mem(I64_LOAD32_U, 0, 0), 2 => self.e.mem(I64_LOAD16_U, 0, 0), _ => self.e.mem(I64_LOAD8_U, 0, 0) }
    }
    fn store_n(&mut self, lp: u32, lv: u32, size: u32) {
        self.e.get(lp); self.e.get(lv);
        match size { 8 => self.e.mem(I64_STORE, 0, 0), 4 => self.e.mem(I64_STORE32, 0, 0), 2 => self.e.mem(I64_STORE16, 0, 0), _ => self.e.mem(I64_STORE8, 0, 0) }
    }
    /// Pushes cond_holds(cond) as i32.
    fn cond(&mut self, cond: u32) {
        let (n, z, c, v) = (self.a.n, self.a.z, self.a.c, self.a.v);
        match cond >> 1 {
            0 => self.ld_flag(z), 1 => self.ld_flag(c), 2 => self.ld_flag(n), 3 => self.ld_flag(v),
            4 => { self.ld_flag(c); self.ld_flag(z); self.e.i32c(1); self.e.b(I32_XOR); self.e.b(I32_AND); }
            5 => { self.ld_flag(n); self.ld_flag(v); self.e.b(I32_EQ); }
            6 => { self.ld_flag(n); self.ld_flag(v); self.e.b(I32_EQ); self.ld_flag(z); self.e.i32c(1); self.e.b(I32_XOR); self.e.b(I32_AND); }
            _ => self.e.i32c(1),
        }
        if cond & 1 != 0 && cond != 15 { self.e.b(I32_EQZ); }
    }
    fn nez(&mut self) { self.e.b(I64_EQZ); self.e.b(I32_EQZ); }
    fn nz(&mut self, w64: bool) {
        let bits = if w64 { 64 } else { 32 };
        let (n, z) = (self.a.n, self.a.z);
        self.flag(n, |g| { g.e.get(LR); g.e.i64c(bits - 1); g.e.b(I64_SHR_U); g.e.i64c(1); g.e.b(I64_AND); g.e.b(I32_WRAP); });
        self.flag(z, |g| { g.e.get(LR); g.mask(w64); g.e.b(I64_EQZ); });
    }
    /// flags_add / flags_sub of a=LA, b=LB (both masked), r=LR (unmasked result).
    fn flags_arith(&mut self, w64: bool, sub: bool) {
        let sign = if w64 { 1u64 << 63 } else { 1u64 << 31 };
        self.nz(w64);
        let (c, v) = (self.a.c, self.a.v);
        if sub {
            self.flag(c, |g| { g.e.get(LA); g.e.get(LB); g.e.b(I64_GE_U); });
            self.flag(v, |g| { g.e.get(LA); g.e.get(LB); g.e.b(I64_XOR); g.e.get(LA); g.e.get(LR); g.e.b(I64_XOR); g.e.b(I64_AND); g.e.i64c(sign); g.e.b(I64_AND); g.nez(); });
        } else {
            if w64 { self.flag(c, |g| { g.e.get(LR); g.e.get(LA); g.e.b(I64_LT_U); }); }
            else { self.flag(c, |g| { g.e.get(LR); g.e.i64c(32); g.e.b(I64_SHR_U); g.e.i64c(1); g.e.b(I64_AND); g.e.b(I32_WRAP); }); }
            self.flag(v, |g| { g.e.get(LA); g.e.get(LB); g.e.b(I64_XOR); g.e.i64c(u64::MAX); g.e.b(I64_XOR); g.e.get(LA); g.e.get(LR); g.e.b(I64_XOR); g.e.b(I64_AND); g.e.i64c(sign); g.e.b(I64_AND); g.nez(); });
        }
    }
    fn flags_logic(&mut self, w64: bool) {
        self.nz(w64);
        let (c, v) = (self.a.c, self.a.v);
        self.flag(c, |g| g.e.i32c(0)); self.flag(v, |g| g.e.i32c(0));
    }
    /// shift_reg(r[slot], ty, amt, bits) -> LB.
    fn shifted(&mut self, slot: u8, ty: u32, amt: u32, w64: bool) {
        let bits = if w64 { 64 } else { 32 };
        let amt = amt & (bits - 1);
        self.ld_reg(slot); self.mask(w64);
        match ty {
            0 => { if amt != 0 { self.e.i64c(amt as u64); self.e.b(I64_SHL); self.mask(w64); } }
            1 => { if amt != 0 { self.e.i64c(amt as u64); self.e.b(I64_SHR_U); } }
            2 => { if !w64 { self.e.b(I64_EXT32_S); } if amt != 0 { self.e.i64c(amt as u64); self.e.b(I64_SHR_S); } self.mask(w64); }
            _ => if amt != 0 {
                if w64 { self.e.i64c(amt as u64); self.e.b(I64_ROTR); } else { self.e.b(I32_WRAP); self.e.i32c(amt); self.e.b(I32_ROTR); self.e.b(I64_EXT_U); }
            },
        }
        self.e.set(LB);
    }
    /// Loads (opc != 0) or stores r[rt] at the VA in LADDR, as the interpreter's single LDR/STR.
    fn ldst_body(&mut self, rt_read: u8, rt_write: u8, bytes: u32, opc: u8, sf: bool, pc: u64) {
        let cache = if opc == 0 { self.a.vwc } else { self.a.vrc };
        self.translate(LADDR, bytes, cache, LP, pc);
        if opc == 0 { self.ld_reg(rt_read); self.e.set(LR); self.store_n(LP, LR, bytes); return; }
        self.load_n(LP, bytes);
        if opc != 1 && bytes < 8 {
            self.e.b(match bytes { 1 => I64_EXT8_S, 2 => I64_EXT16_S, _ => I64_EXT32_S });
        }
        // opc 2: sign-extend to 64 (Xt); opc 3: to 32 (Wt); opc 1: zero-extended, 32-bit unless sf
        if !(sf || opc == 2) { self.e.i64c(0xFFFF_FFFF); self.e.b(I64_AND); }
        self.e.set(LR); self.st_reg(rt_write, LR);
    }

    /// Emits one instruction. Returns false if it is not handled (the caller emits an exit).
    fn insn(&mut self, x: &D, pc: u64) -> bool {
        use crate::fast::JitOp as J;
        let next = pc.wrapping_add(4);
        let (rd, rn, rm) = (x.a(), x.b(), x.c());
        let w64 = x.sf();
        if let Some(k) = x.pac_branch() {
            // target = pac_strip(reg): bit 55 set -> reg | !pac_hi, else reg & pac_lo (Machine::pac_strip)
            self.ld_reg(if k == 0 { 30 } else { rn }); self.e.set(LA);
            self.e.get(LA); self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.pac_hi); self.e.i64c(u64::MAX); self.e.b(I64_XOR); self.e.b(I64_OR);
            self.e.get(LA); self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.pac_lo); self.e.b(I64_AND);
            self.e.get(LA); self.e.i64c(55); self.e.b(I64_SHR_U); self.e.i64c(1); self.e.b(I64_AND); self.e.b(I32_WRAP);
            self.e.b(SELECT); self.e.set(LPC);
            if k == 2 { self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); }
            self.redispatch();
            return true;
        }
        match crate::fast::jit_kind(x) {
            J::None => { if !self.simd_mem(x.insn(), pc) { return self.hcall(x, pc); } }
            J::AddI(sub, flags) => {
                self.ld_reg(rn); self.mask(w64); self.e.set(LA); self.e.i64c(x.imm()); self.e.set(LB);
                self.e.get(LA); self.e.get(LB); self.e.b(if sub { I64_SUB } else { I64_ADD }); self.e.set(LR);
                if flags { self.flags_arith(w64, sub); }
                self.e.get(LR); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::AddR(sub, flags, sht, amt) => {
                self.shifted(rm, sht, amt, w64);
                self.ld_reg(rn); self.mask(w64); self.e.set(LA);
                self.e.get(LA); self.e.get(LB); self.e.b(if sub { I64_SUB } else { I64_ADD }); self.e.set(LR);
                if flags { self.flags_arith(w64, sub); }
                self.e.get(LR); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::MovI => { self.e.i64c(x.imm()); self.e.set(LR); self.st_reg(rd, LR); }
            J::MovK(hw) => {
                self.ld_reg(rm); self.e.i64c(!(0xFFFFu64 << hw)); self.e.b(I64_AND); self.e.i64c(x.imm() << hw); self.e.b(I64_OR);
                self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::LogI(opc) => {
                self.ld_reg(rn); self.mask(w64); self.e.i64c(x.imm());
                self.e.b(match opc { 1 => I64_OR, 2 => I64_XOR, _ => I64_AND }); self.mask(w64); self.e.set(LR);
                if opc == 3 { self.flags_logic(w64); }
                self.st_reg(rd, LR);
            }
            J::LogR(opc, inv, sht, amt) => {
                self.shifted(rm, sht, amt, w64);
                if inv { self.e.get(LB); self.e.i64c(u64::MAX); self.e.b(I64_XOR); self.mask(w64); self.e.set(LB); }
                self.ld_reg(rn); self.mask(w64); self.e.get(LB);
                self.e.b(match opc { 1 => I64_OR, 2 => I64_XOR, _ => I64_AND }); self.mask(w64); self.e.set(LR);
                if opc == 3 { self.flags_logic(w64); }
                self.st_reg(rd, LR);
            }
            J::MovR => { self.ld_reg(rm); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR); }
            J::Adr(page) => {
                let v = if page { (pc & !0xFFF).wrapping_add(x.imm() << 12) } else { pc.wrapping_add(x.imm()) };
                self.e.i64c(v); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::Csel(cond, variant) => {
                self.ld_reg(rn); self.mask(w64); self.ld_reg(rm); self.mask(w64);
                match variant { 0 => {}, 2 => { self.e.i64c(1); self.e.b(I64_ADD); }, 1 => { self.e.i64c(u64::MAX); self.e.b(I64_XOR); },
                    _ => { self.e.set(LB); self.e.i64c(0); self.e.get(LB); self.e.b(I64_SUB); } }
                self.cond(cond); self.e.b(SELECT); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::Madd(sub, ra) => {
                self.ld_reg(ra); self.mask(w64);
                self.ld_reg(rn); self.mask(w64); self.ld_reg(rm); self.mask(w64); self.e.b(I64_MUL);
                self.e.b(if sub { I64_SUB } else { I64_ADD }); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
            }
            J::Nop => {}
            J::LdSt(bytes, opc, mode, sf) => {
                self.ld_reg(rn); self.e.set(LA);
                self.e.get(LA); if mode != 1 { self.e.i64c(x.imm()); self.e.b(I64_ADD); } self.e.set(LADDR);
                self.ldst_body(rd, rd, bytes, opc, sf, pc);
                if mode == 1 || mode == 3 { self.e.get(LA); self.e.i64c(x.imm()); self.e.b(I64_ADD); self.e.set(LR); self.st_reg(rn, LR); }
            }
            J::Pair(load, size, mode) => {
                self.ld_reg(rn); self.e.i64c(x.imm()); self.e.b(I64_ADD); self.e.set(LB);
                if mode == 1 { self.ld_reg(rn); } else { self.e.get(LB); }
                self.e.set(LADDR);
                self.e.get(LADDR); self.e.i64c(size as u64); self.e.b(I64_ADD); self.e.set(LADDR2);
                let cache = if load { self.a.vrc } else { self.a.vwc };
                self.translate(LADDR, size, cache, LP, pc);
                self.translate(LADDR2, size, cache, LP2, pc);
                if load {
                    self.load_n(LP, size); self.e.set(LR); self.st_reg(rd, LR);
                    self.load_n(LP2, size); self.e.set(LR); self.st_reg(rm, LR);
                } else {
                    self.ld_reg(rd); self.e.set(LA); self.ld_reg(rm); self.e.set(LR);
                    self.store_n(LP, LA, size); self.store_n(LP2, LR, size);
                }
                if mode == 1 || mode == 3 { self.st_reg(rn, LB); }
            }
            J::Branch(kind) => {
                let target = pc.wrapping_add(x.imm());
                match kind {
                    0 => { self.e.i64c(target); self.e.set(LPC); self.redispatch(); }
                    1 => { self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); self.e.i64c(target); self.e.set(LPC); self.redispatch(); }
                    2 | 3 | 4 => {
                        match kind {
                            2 => self.cond(x.e_u32()),
                            3 => { self.ld_reg(rd); self.mask(w64); self.e.b(I64_EQZ); if x.is_nz() { self.e.b(I32_EQZ); } }
                            _ => { self.ld_reg(rd); self.e.i64c(x.e_u32() as u64); self.e.b(I64_SHR_U); self.e.i64c(1); self.e.b(I64_AND); self.e.b(I64_EQZ); if x.is_nz() { self.e.b(I32_EQZ); } }
                        }
                        self.open_if(); self.e.i64c(target); self.e.set(LPC); self.redispatch(); self.close();
                        self.count();                      // not taken: falls through to the next instruction
                    }
                    5 => { self.ld_reg(rn); self.e.set(LPC); self.redispatch(); }
                    _ => { self.ld_reg(rn); self.e.set(LPC); self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); self.redispatch(); }
                }
                return true;
            }
        }
        self.count();
        true
    }

    /// SIMD&FP register loads/stores (S, D, Q: single and pair, unsigned offset, unscaled, pre/post
    /// index) and vector MOV (ORR Vd.16B, Vn.16B, Vn.16B), on the vector file in Machine::vr.
    /// A scalar load zeroes the rest of the register, as simd.rs does.
    fn simd_mem(&mut self, w: u32, pc: u64) -> bool {
        let vr = self.a.vr;
        let rt = w & 31; let rn = (w >> 5) & 31;
        if w & 0xFFE0_FC00 == 0x4EA0_1C00 && (w >> 16) & 31 == rn {
            for off in [0u32, 8] { self.e.get(LBASE); self.e.get(LBASE); self.e.mem(I64_LOAD, 3, vr + 16 * rn + off); self.e.mem(I64_STORE, 3, vr + 16 * rt + off); }
            return true;
        }
        let base = if rn == 31 { 32u8 } else { rn as u8 };
        // (bytes per register, load, mode: 0 offset / 1 post / 3 pre, immediate, second register)
        let (bytes, load, mode, imm, rt2): (u32, bool, u32, u64, Option<u32>);
        let sizeopc = |size: u32, opc: u32| -> Option<(u32, bool)> {
            match (size, opc) { (0, 2) => Some((16, false)), (0, 3) => Some((16, true)), (3, 0) => Some((8, false)), (3, 1) => Some((8, true)),
                                (2, 0) => Some((4, false)), (2, 1) => Some((4, true)), _ => None }
        };
        if (w >> 24) & 0x3F == 0x3D {                                   // LDR/STR (immediate, unsigned offset)
            let Some((b, l)) = sizeopc(w >> 30, (w >> 22) & 3) else { return false };
            bytes = b; load = l; mode = 0; imm = (((w >> 10) & 0xFFF) * b) as u64; rt2 = None;
        } else if (w >> 24) & 0x3F == 0x3C && (w >> 21) & 1 == 0 {      // LDUR/STUR, post-, pre-index
            let Some((b, l)) = sizeopc(w >> 30, (w >> 22) & 3) else { return false };
            let m = (w >> 10) & 3; if m == 2 { return false; }
            bytes = b; load = l; mode = m; imm = crate::fast::sext9((w >> 12) & 0x1FF); rt2 = None;
        } else if (w >> 26) & 0xF == 0b1011 {                           // LDP/STP/LDNP/STNP (SIMD&FP)
            let b = match w >> 30 { 0 => 4, 1 => 8, 2 => 16, _ => return false };
            let m = (w >> 23) & 7; if m > 3 { return false; }
            let r2 = (w >> 10) & 31; let l = (w >> 22) & 1 != 0;
            if l && r2 == rt { return false; }
            bytes = b; load = l; mode = if m == 1 { 1 } else if m == 3 { 3 } else { 0 };
            imm = (((((w >> 15) & 0x7F) as i64) << 57 >> 57) as u64).wrapping_mul(b as u64); rt2 = Some(r2);
        } else { return false; }
        let total = if rt2.is_some() { 2 * bytes } else { bytes };
        self.ld_reg(base); self.e.set(LA);
        self.e.get(LA); if mode != 1 { self.e.i64c(imm); self.e.b(I64_ADD); } self.e.set(LADDR);
        let cache = if load { self.a.vrc } else { self.a.vwc };
        self.translate(LADDR, total, cache, LP, pc);
        let regs = [Some(rt), rt2];
        for (i, r) in regs.iter().enumerate() {
            let Some(r) = *r else { continue };
            let off = i as u32 * bytes; let v = vr + 16 * r;
            let e = &mut self.e;
            if load {
                match bytes {
                    16 => { e.get(LBASE); e.get(LP); e.mem(I64_LOAD, 0, off); e.mem(I64_STORE, 3, v); e.get(LBASE); e.get(LP); e.mem(I64_LOAD, 0, off + 8); e.mem(I64_STORE, 3, v + 8); }
                    8 => { e.get(LBASE); e.get(LP); e.mem(I64_LOAD, 0, off); e.mem(I64_STORE, 3, v); e.get(LBASE); e.i64c(0); e.mem(I64_STORE, 3, v + 8); }
                    _ => { e.get(LBASE); e.get(LP); e.mem(I64_LOAD32_U, 0, off); e.mem(I64_STORE, 3, v); e.get(LBASE); e.i64c(0); e.mem(I64_STORE, 3, v + 8); }
                }
            } else {
                match bytes {
                    16 => { e.get(LP); e.get(LBASE); e.mem(I64_LOAD, 3, v); e.mem(I64_STORE, 0, off); e.get(LP); e.get(LBASE); e.mem(I64_LOAD, 3, v + 8); e.mem(I64_STORE, 0, off + 8); }
                    8 => { e.get(LP); e.get(LBASE); e.mem(I64_LOAD, 3, v); e.mem(I64_STORE, 0, off); }
                    _ => { e.get(LP); e.get(LBASE); e.mem(I64_LOAD, 3, v); e.mem(I64_STORE32, 0, off); }
                }
            }
        }
        if mode == 1 || mode == 3 { self.e.get(LA); self.e.i64c(imm); self.e.b(I64_ADD); self.e.set(LR); self.st_reg(base, LR); }
        true
    }

    /// The decoder arms reached through HCALL records, where they are plain integer operations.
    fn hcall(&mut self, x: &D, pc: u64) -> bool {
        let Some(hid) = x.hcall() else { return false };
        let insn = x.insn();
        let rd = (insn & 31) as u8; let rn = ((insn >> 5) & 31) as u8; let rm = ((insn >> 16) & 31) as u8;
        let w64 = insn >> 31 != 0; let bits: u32 = if w64 { 64 } else { 32 };
        let wm = if w64 { u64::MAX } else { 0xFFFF_FFFF };
        let wz = |r: u8| if r == 31 { 33 } else { r };
        let sp = |r: u8| if r == 31 { 32 } else { r };
        let lowmask = |w: u32| if w >= 64 { u64::MAX } else { (1u64 << w) - 1 };
        match hid {
            crate::fast::H_BFM => {
                let opc = (insn >> 29) & 3;
                if (insn >> 22) & 1 != (insn >> 31) || opc == 3 { return false; }
                let immr = (insn >> 16) & 0x3F; let imms = (insn >> 10) & 0x3F;
                self.ld_reg(rn); self.e.i64c(wm); self.e.b(I64_AND); self.e.set(LA);               // src
                if imms >= immr {
                    let width = imms - immr + 1; let m = lowmask(width);
                    self.e.get(LA); if immr != 0 { self.e.i64c(immr as u64); self.e.b(I64_SHR_U); } self.e.i64c(m); self.e.b(I64_AND);
                    match opc {
                        1 => { self.e.set(LB); self.ld_reg(rd); self.e.i64c(wm & !m); self.e.b(I64_AND); self.e.get(LB); self.e.b(I64_OR); }
                        0 => { if width < 64 { self.e.i64c(64 - width as u64); self.e.b(I64_SHL); self.e.i64c(64 - width as u64); self.e.b(I64_SHR_S); } }
                        _ => {}
                    }
                } else {
                    let sh = bits as i32 - immr as i32;
                    let shl = |v: u64| if sh >= 64 { 0 } else if sh >= 0 { v << sh } else { v >> (-sh) };
                    let m = shl(lowmask(imms + 1));
                    let emit_shl = |g: &mut Self| { if sh >= 64 { g.e.b(0x1a); g.e.i64c(0); } else if sh > 0 { g.e.i64c(sh as u64); g.e.b(I64_SHL); } else if sh < 0 { g.e.i64c((-sh) as u64); g.e.b(I64_SHR_U); } };
                    match opc {
                        1 => { self.e.get(LA); emit_shl(self); self.e.i64c(m); self.e.b(I64_AND); self.e.set(LB);
                               self.ld_reg(rd); self.e.i64c(wm & !m); self.e.b(I64_AND); self.e.get(LB); self.e.b(I64_OR); }
                        0 => { let w = imms + 1;
                               self.e.get(LA); self.e.i64c(lowmask(w)); self.e.b(I64_AND);
                               if w < 64 { self.e.i64c(64 - w as u64); self.e.b(I64_SHL); self.e.i64c(64 - w as u64); self.e.b(I64_SHR_S); }
                               emit_shl(self); }
                        _ => { self.e.get(LA); emit_shl(self); self.e.i64c(m); self.e.b(I64_AND); }
                    }
                }
                self.e.i64c(wm); self.e.b(I64_AND); self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            crate::fast::H_EXTR => {
                let lsb = (insn >> 10) & 0x3F;
                if w64 {
                    if lsb == 0 { self.ld_reg(rm); }
                    else { self.ld_reg(rm); self.e.i64c(lsb as u64); self.e.b(I64_SHR_U); self.ld_reg(rn); self.e.i64c(64 - lsb as u64); self.e.b(I64_SHL); self.e.b(I64_OR); }
                } else {
                    self.ld_reg(rn); self.mask(false); self.e.i64c(32); self.e.b(I64_SHL); self.ld_reg(rm); self.mask(false); self.e.b(I64_OR);
                    if lsb != 0 { self.e.i64c(lsb as u64); self.e.b(I64_SHR_U); }
                    self.mask(false);
                }
                self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            crate::fast::H_LDST => {
                // register offset only (the decoder routes the other forms elsewhere)
                if insn & 0x3B20_0C00 != 0x3820_0800 { return false; }
                let size = (insn >> 30) & 3; let opc = ((insn >> 22) & 3) as u8; let bytes = 1u32 << size;
                if size == 3 && opc == 2 { return false; }   // PRFM (register): interpreter treats it as a no-op
                let opt = (insn >> 13) & 7; let sh = if (insn >> 12) & 1 != 0 { size } else { 0 };
                if !matches!(opt, 2 | 3 | 6 | 7) { return false; }
                self.ld_reg(rm);
                match opt { 2 => { self.mask(false); } 6 => { self.e.b(I64_EXT32_S); } _ => {} }
                if sh != 0 { self.e.i64c(sh as u64); self.e.b(I64_SHL); }
                self.ld_reg(sp(rn)); self.e.b(I64_ADD); self.e.set(LADDR);
                let rt_write = wz(rd);
                self.ldst_body(rd, rt_write, bytes, opc, w64, pc);
            }
            crate::fast::H_ADDX => {
                let sub = (insn >> 30) & 1 != 0; let flags = (insn >> 29) & 1 != 0;
                let opt = (insn >> 13) & 7; let sh = (insn >> 10) & 7;
                let from = [8u32, 16, 32, 64][(opt & 3) as usize];
                self.ld_reg(rm);
                if from < 64 {
                    if opt >= 4 { self.e.b(match from { 8 => I64_EXT8_S, 16 => I64_EXT16_S, _ => I64_EXT32_S }); }
                    else { self.e.i64c(lowmask(from)); self.e.b(I64_AND); }
                }
                if sh != 0 { self.e.i64c(sh as u64); self.e.b(I64_SHL); }
                self.e.set(LB);
                self.ld_reg(sp(rn)); self.mask(w64); self.e.set(LA);
                self.e.get(LA); self.e.get(LB); self.e.b(if sub { I64_SUB } else { I64_ADD }); self.e.set(LR);
                if flags { self.flags_arith_ext(w64, sub); }
                self.e.get(LR); self.mask(w64); self.e.set(LR);
                self.st_reg(if flags { wz(rd) } else { sp(rd) }, LR);
            }
            crate::fast::H_CCMP => {
                let sub = (insn >> 30) & 1 != 0; let cond = (insn >> 12) & 0xF; let nzcv = insn & 0xF;
                self.ld_reg(rn); self.mask(w64); self.e.set(LA);
                if (insn >> 11) & 1 == 1 { self.e.i64c(((insn >> 16) & 0x1F) as u64); } else { self.ld_reg(rm); self.mask(w64); }
                self.e.set(LB);
                self.cond(cond);
                self.open_if();
                self.e.get(LA); self.e.get(LB); self.e.b(if sub { I64_SUB } else { I64_ADD }); self.e.set(LR);
                self.flags_arith(w64, sub);
                self.else_();
                let (n, z, c, v) = (self.a.n, self.a.z, self.a.c, self.a.v);
                self.flag(n, |g| g.e.i32c((nzcv >> 3) & 1)); self.flag(z, |g| g.e.i32c((nzcv >> 2) & 1));
                self.flag(c, |g| g.e.i32c((nzcv >> 1) & 1)); self.flag(v, |g| g.e.i32c(nzcv & 1));
                self.close();
            }
            crate::fast::H_DP2 => {
                let opc = (insn >> 10) & 0x3F;
                if !matches!(opc, 2 | 3 | 8..=11) { return false; }
                self.ld_reg(rn); self.mask(w64); self.e.set(LA);
                self.ld_reg(rm); self.mask(w64); self.e.set(LB);
                match opc {
                    2 => { self.e.get(LB); self.e.b(I64_EQZ); self.open_if(); self.e.i64c(0); self.e.set(LR); self.else_();
                           self.e.get(LA); self.e.get(LB); self.e.b(I64_DIV_U); self.e.set(LR); self.close(); }
                    3 => {
                        if w64 {
                            self.e.get(LB); self.e.b(I64_EQZ); self.open_if(); self.e.i64c(0); self.e.set(LR); self.else_();
                            self.e.get(LA); self.e.i64c(1u64 << 63); self.e.b(I64_EQ); self.e.get(LB); self.e.i64c(u64::MAX); self.e.b(I64_EQ); self.e.b(I32_AND);
                            self.open_if(); self.e.get(LA); self.e.set(LR); self.else_();
                            self.e.get(LA); self.e.get(LB); self.e.b(I64_DIV_S); self.e.set(LR); self.close();
                            self.close();
                        } else {
                            self.e.get(LB); self.e.b(I64_EQZ); self.open_if(); self.e.i64c(0); self.e.set(LR); self.else_();
                            self.e.get(LA); self.e.b(I64_EXT32_S); self.e.get(LB); self.e.b(I64_EXT32_S); self.e.b(I64_DIV_S); self.mask(false); self.e.set(LR); self.close();
                        }
                    }
                    _ => {
                        let ty = opc - 8;
                        self.e.get(LA);
                        self.e.get(LB); self.e.i64c(bits as u64 - 1); self.e.b(I64_AND); self.e.set(LB);
                        match ty {
                            0 => { self.e.get(LB); self.e.b(I64_SHL); self.mask(w64); }
                            1 => { self.e.get(LB); self.e.b(I64_SHR_U); }
                            2 => { if !w64 { self.e.b(I64_EXT32_S); } self.e.get(LB); self.e.b(I64_SHR_S); self.mask(w64); }
                            _ => { if w64 { self.e.get(LB); self.e.b(I64_ROTR); } else { self.e.b(I32_WRAP); self.e.get(LB); self.e.b(I32_WRAP); self.e.b(I32_ROTR); self.e.b(I64_EXT_U); } }
                        }
                        self.e.set(LR);
                    }
                }
                self.e.get(LR); self.e.i64c(wm); self.e.b(I64_AND); self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            crate::fast::H_DP1 => {
                if (insn >> 10) & 0x3F != 4 { return false; }                // CLZ only
                self.ld_reg(rn); self.mask(w64);
                if w64 { self.e.b(I64_CLZ); } else { self.e.b(I32_WRAP); self.e.b(I32_CLZ); self.e.b(I64_EXT_U); }
                self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            crate::fast::H_MULL => {
                let op31 = (insn >> 21) & 7; let o0 = (insn >> 15) & 1; let ra = ((insn >> 10) & 31) as u8;
                if op31 == 2 || op31 == 6 { return false; }                // UMULH / SMULH
                self.ld_reg(ra);
                self.ld_reg(rn); self.mask(false); if op31 == 1 { self.e.b(I64_EXT32_S); }
                self.ld_reg(rm); self.mask(false); if op31 == 1 { self.e.b(I64_EXT32_S); }
                self.e.b(I64_MUL); self.e.b(if o0 != 0 { I64_SUB } else { I64_ADD });
                self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            _ => return false,
        }
        self.count();
        true
    }
    /// flags for the extended-register add/sub: same rules, a and b masked to the width.
    fn flags_arith_ext(&mut self, w64: bool, sub: bool) {
        // flags_add/flags_sub mask a and b themselves (b = ext, unmasked, here)
        self.e.get(LB); self.mask(w64); self.e.set(LB);
        self.flags_arith(w64, sub);
    }
}

/// Compiles the instructions at `pcs` (sorted, all in the 4 KB code page at VA `va_page`, host
/// bytes at `host`) for code tagged `tag`. Every listed instruction is an entry point. `idle`: the
/// idle PC, before which the code always leaves (the run loop handles it).
pub(crate) fn compile_page(m: &Machine, va_page: u64, tag: u64, host: *const u8, idle: Option<u64>, pcs: &[u64]) -> Vec<u8> {
    let a = Addrs::of(m);
    let hi = tag & !((1u64 << 52) - 1);
    if !m.jit_rc { return module(&gen_page(&a, hi, va_page, host, idle, pcs, false, 0, 0).0); }
    // Register caching: pass 1 finds the registers the page reads and writes; pass 2 loads those into locals on
    // entry, writes the written ones back on every exit, and syncs them around interpreter fallbacks.
    let (_, used, dirty) = gen_page(&a, hi, va_page, host, idle, pcs, true, 0, 0);
    module(&gen_page(&a, hi, va_page, host, idle, pcs, true, used, dirty).0)
}

fn gen_page(a: &Addrs, hi: u64, va_page: u64, host: *const u8, idle: Option<u64>, pcs: &[u64], rc: bool, used_all: u64, dirty_all: u64) -> (Vec<u8>, u64, u64) {
    let mut g = G { e: E { c: Vec::new() }, a, hi, depth: 0, rc, used: 0, dirty: 0, used_all, dirty_all };
    let n = pcs.len();
    // label of each page slot: its position in `pcs`, or n (-> $X)
    let mut slot = vec![n as u32; 1024];
    for (k, &pc) in pcs.iter().enumerate() { slot[((pc - va_page) >> 2) as usize] = k as u32; }
    if rc { g.reload(used_all); }
    g.e.get(LBASE); g.e.mem(I64_LOAD, 3, a.pc); g.e.set(LPC);
    g.e.b(LOOP); g.e.b(VOID);
    g.e.b(BLOCK); g.e.b(VOID);                                   // $X: exit
    for _ in 0..n { g.e.b(BLOCK); g.e.b(VOID); }
    // dispatch: LP2 = page slot of LPC when it is in the page, aligned and the budget is not used
    // up; otherwise 1024 (-> $X, which leaves with pc = LPC).
    g.e.i32c(1024); g.e.set(LP2);
    g.e.get(LPC); g.e.i64c(va_page); g.e.b(I64_SUB); g.e.set(LA);
    g.e.get(LA); g.e.i64c(4096); g.e.b(I64_LT_U); g.e.get(LPC); g.e.i64c(3); g.e.b(I64_AND); g.e.b(I64_EQZ); g.e.b(I32_AND);
    g.e.get(LN); g.e.get(LBUDGET); g.e.b(I32_LT_U); g.e.b(I32_AND);
    g.e.b(IF); g.e.b(VOID); g.e.get(LA); g.e.i64c(2); g.e.b(I64_SHR_U); g.e.b(I32_WRAP); g.e.set(LP2); g.e.b(END);
    if a.chain { g.chain(va_page, rc, dirty_all); }
    g.e.get(LP2);
    g.e.b(BR_TABLE); g.e.u(1024); for i in 0..1024 { g.e.u(slot[i] as u64); } g.e.u(n as u64);
    for (k, &pc) in pcs.iter().enumerate() {
        g.e.b(END);                                                 // end of block k: instruction k starts
        g.depth = (n - 1 - k) as u32;                               // labels to $X from here
        if Some(pc) == idle { g.exit_at(pc); continue; }
        g.e.get(LN); g.e.get(LBUDGET); g.e.b(I32_GE_U); g.open_if(); g.exit_at(pc); g.close();
        let w = unsafe { std::ptr::read_unaligned(host.add((pc - va_page) as usize) as *const u32) };
        let x = crate::fast::decode_pub(w);
        let start = g.e.c.len();
        if !g.insn(&x, pc) {
            g.e.c.truncate(start); g.depth = (n - 1 - k) as u32;
            if a.helper == 0 { g.exit_at(pc); continue; }
            g.safe(w, pc);
        }
        // falls through: to the next listed instruction if it is pc + 4, else leave
        let next = pc.wrapping_add(4);
        if pcs.get(k + 1) != Some(&next) { g.exit_at(next); }
    }
    g.depth = 0;
    g.e.b(END);                                                     // end $X
    if rc { g.spill(dirty_all); }
    g.e.get(LBASE); g.e.get(LPC); g.e.mem(I64_STORE, 3, a.pc);
    g.e.get(LBASE); g.e.get(LBASE); g.e.mem(I64_LOAD, 3, a.icount); g.e.get(LN); g.e.b(I64_EXT_U); g.e.b(I64_ADD); g.e.mem(I64_STORE, 3, a.icount);
    g.e.get(LN); g.e.get(LT); g.e.b(I32_ADD); g.e.b(RETURN);
    g.e.b(END);                                                     // end loop
    g.e.i32c(0); g.e.b(END);                                        // end function
    (g.e.c, g.used, g.dirty)
}

fn module(body: &[u8]) -> Vec<u8> {
    let mut m = vec![0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    let sec = |m: &mut Vec<u8>, id: u8, content: Vec<u8>| { m.push(id); let mut e = E { c: Vec::new() }; e.u(content.len() as u64); m.extend(e.c); m.extend(content); };
    sec(&mut m, 1, vec![1, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]);                           // type: (i32, i32) -> i32
    let mut imp = vec![1]; for s in ["env", "mem"] { imp.push(s.len() as u8); imp.extend(s.as_bytes()); }
    imp[0] = 3;
    imp.extend([0x02, 0x00, 0x00]);
    for s in ["env", "tab"] { imp.push(s.len() as u8); imp.extend(s.as_bytes()); }
    imp.extend([0x01, 0x70, 0x00, 0x00]);                                            // table: funcref, min 0 (page chaining)
    for s in ["env", "h"] { imp.push(s.len() as u8); imp.extend(s.as_bytes()); }
    imp.extend([0x00, 0x00]);                                                        // func, type 0 (Machine::jit_safe)
    sec(&mut m, 2, imp);
    sec(&mut m, 3, vec![1, 0]);
    sec(&mut m, 7, vec![1, 1, b'f', 0x00, 0x01]);                                     // f = function 1 (0 is the import)
    let mut f = E { c: Vec::new() };
    f.u(3); f.u(6); f.b(0x7e); f.u(5); f.b(0x7f); f.u(NREG as u64); f.b(0x7e);          // locals: 6 x i64, 5 x i32, 34 x i64 (cached registers)
    f.c.extend_from_slice(body);
    let mut code = E { c: Vec::new() }; code.u(1); code.u(f.c.len() as u64); code.c.extend(f.c);
    sec(&mut m, 10, code.c);
    m
}

/// Calls compiled page `idx` (a function-table index) on machine `m`.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
pub(crate) fn call(idx: u32, m: *mut Machine, budget: u32) -> u32 {
    let f: extern "C" fn(*mut Machine, u32) -> u32 = unsafe { std::mem::transmute(idx as usize) };
    f(m, budget)
}
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn call(_idx: u32, _m: *mut Machine, _budget: u32) -> u32 { 0 }
