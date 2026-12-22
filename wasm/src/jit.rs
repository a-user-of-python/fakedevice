//! Page JIT: compiles the code reached so far in a hot 4 KB page into one WebAssembly function `(machine, left) -> left`,
//! where `left` is the number of instructions that may still run. The host compiles functions in batches (one module each)
//! against the core's own memory and puts them into the core's function table; the core calls them by index.
//!
//! Shape: the page is cut into runs of instructions, each starting at an entry (a branch target, a return address, a place the
//! interpreter entered). A br_table on the PC picks the run; a direct branch forward inside the page is a wasm branch, a
//! backward or indirect one goes through the br_table again, and one to another page tail-calls that page's function if
//! Machine::jumps has it. A run takes its whole length off `left` up front, so the budget is checked once per run; whoever
//! leaves a run early gives the rest back.
//!
//! Guest state lives in the Machine and is written there at once (registers, flags as an operand pair), so nothing has to be
//! saved before a fallback or exit. Within a run, registers already loaded or written are kept in wasm locals.
//! Loads and stores go through the interpreter's host-page caches (vrc / vwc) inline. Whatever the code does not handle
//! (a cache miss, a page-crossing access, MMIO, system words, most NEON) is run by Machine::jit_step, i.e. by the interpreter, and
//! the page goes on unless that changed something the run loop must act on. So faults and code-page writes take
//! the interpreter's path, and the result is the same instruction by instruction.
use crate::fast::D;
use crate::Machine;

// ---- wasm opcodes ----
const I32_CONST: u8 = 0x41; const I64_CONST: u8 = 0x42;
const LGET: u8 = 0x20; const LSET: u8 = 0x21; const LTEE: u8 = 0x22;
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
const I64_EQ: u8 = 0x51; const I32_MUL: u8 = 0x6c; const I32_SHR_U: u8 = 0x76; const I32_AND_: u8 = 0x71; const I32_EQ_: u8 = 0x46; const RETURN_CALL: u8 = 0x12; const I32_GE_U: u8 = 0x4f; const I32_LT_U: u8 = 0x49;
const BRT: u8 = BR_TABLE;

// params: 0 machine base, 1 instructions left; locals: i64 2..=8, i32 9..=11
const LBASE: u32 = 0; const LLEFT: u32 = 1;
const LA: u32 = 2; const LB: u32 = 3; const LR: u32 = 4; const LADDR: u32 = 5; const LPC: u32 = 6;
/// Operands of the last flag-setting instruction of this run, as in Machine::fa / fb.
const LFA: u32 = 7; const LFB: u32 = 8;
const LE: u32 = 9; const LP: u32 = 10; const LS: u32 = 11;
/// NBASE i32 locals: host addresses worked out once for several accesses off the same base (G::reach).
const LBS: u32 = 12; const NBASE: u32 = 6;
/// First of 34 i64 locals holding Machine::r[0..34) within a run.
const LRC: u32 = LBS + NBASE;
const NREG: u32 = 34;
const CALL: u8 = 0x10; const I32_SUB: u8 = 0x6b; const I64_LT_S: u8 = 0x53; const I64_GT_S: u8 = 0x55; const I64_GE_S: u8 = 0x59; const T_I32: u8 = 0x7f;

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
pub(crate) struct Addrs { r: u32, fk: u32, fa: u32, fb: u32, pc: u32, tagk: u32, miss: u32, left: u32, chain: bool, tbi: u32, sys: u32, zva: bool, vrc: u32, vwc: u32, jumps: u32, nf: [u32; 4], pac_lo: u32, pac_hi: u32, vr: u32 }
impl Addrs {
    pub(crate) fn of(m: &Machine) -> Addrs {
        macro_rules! at { ($f:ident) => { std::mem::offset_of!(Machine, $f) as u32 } }
        Addrs { r: at!(r), fk: at!(fk), fa: at!(fa), fb: at!(fb), pc: at!(pc), tagk: at!(tagk), miss: at!(jit_miss), left: at!(jit_left), chain: m.jit_chain,
            vrc: m.vrc_ptr() as usize as u32, vwc: m.vwc_ptr() as usize as u32, jumps: m.jumps_ptr() as usize as u32,
            nf: [at!(nf), at!(zf), at!(cf), at!(vf)], pac_lo: at!(pac_lo), pac_hi: at!(pac_hi), vr: at!(vr),
            tbi: at!(tbi), sys: at!(sysregs) + std::mem::offset_of!(crate::SysMap, v) as u32, zva: m.zva_size == 64 }
    }
}
// functions every module imports
const F_STEP: u32 = 0; const F_COND: u32 = 1; const F_SIMD: u32 = 2; const F_GO: u32 = 3; const NIMPORT: u32 = 4;

/// A memory access of a run: bytes lo..hi from value `val`.
struct Acc { val: u32, store: bool, lo: i64, hi: i64 }
/// How to do it: alone (local 0), or through local `l`, which holds the host address of byte `lo` of the span lo..hi all accesses
/// sharing it cover (0 if the span is not one cached page), and which the first of them sets.
#[derive(Clone, Copy)]
struct Place { l: u32, first: bool, lo: i64, hi: i64 }
/// Longest span looked up at once: a span that crosses a page sends all its accesses to the interpreter.
const SPAN: i64 = 512;

/// Lets accesses of the same kind off the same value share one lookup.
fn plan(acc: &[Acc]) -> Vec<Place> {
    struct Set { val: u32, store: bool, lo: i64, hi: i64, first: usize, last: usize, n: u32, l: u32 }
    let mut sets: Vec<Set> = Vec::new(); let mut of = Vec::new();
    for (i, a) in acc.iter().enumerate() {
        let k = sets.iter().rposition(|s| s.val == a.val && s.store == a.store).filter(|&k| sets[k].hi.max(a.hi) - sets[k].lo.min(a.lo) <= SPAN);
        match k {
            Some(k) => { let s = &mut sets[k]; s.lo = s.lo.min(a.lo); s.hi = s.hi.max(a.hi); s.last = i; s.n += 1; of.push(k); }
            None => { of.push(sets.len()); sets.push(Set { val: a.val, store: a.store, lo: a.lo, hi: a.hi, first: i, last: i, n: 1, l: 0 }); }
        }
    }
    let mut busy = [None::<usize>; NBASE as usize];                 // the access each local is needed up to
    for s in sets.iter_mut().filter(|s| s.n > 1) {
        if let Some(l) = busy.iter().position(|b| b.map_or(true, |b| b < s.first)) { busy[l] = Some(s.last); s.l = LBS + l as u32; }
    }
    of.iter().enumerate().map(|(i, &k)| { let s = &sets[k]; Place { l: s.l, first: s.first == i, lo: s.lo, hi: s.hi } }).collect()
}

/// `have`: registers whose local is current; `fl`: what LFA / LFB hold (Machine::fk), if known; `rest`: instructions of the run after this one.
/// `org`: what each register is relative to: a value (by number) plus a constant, so accesses off one base can be told.
/// `acc`: the run's memory accesses with a known base, in order; `plan`: how to do them, once they are all known.
struct G<'a> { org: [(u32, i64); NREG as usize], vals: u32, acc: Vec<Acc>, plan: Vec<Place>, e: E, a: &'a Addrs, page: u64, depth: u32, have: u64, fl: Option<u8>, rest: u32, run: usize, nrun: usize, entry_of: &'a [u32] }

impl<'a> G<'a> {
    // ---- guest state through the machine pointer ----
    fn ld_reg(&mut self, slot: u8) {
        if slot == 31 { self.e.i64c(0); return; }
        if self.have >> slot & 1 != 0 { self.e.get(LRC + slot as u32); return; }
        self.have |= 1 << slot;
        self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.r + 8 * slot as u32); self.e.b(LTEE); self.e.u((LRC + slot as u32) as u64);
    }
    fn st_reg(&mut self, slot: u8, l: u32) {
        if slot == 33 { return; }
        self.have |= 1 << slot; self.new_val(slot);
        self.e.get(LBASE); self.e.get(l); self.e.b(LTEE); self.e.u((LRC + slot as u32) as u64); self.e.mem(I64_STORE, 3, self.a.r + 8 * slot as u32);
    }
    /// Brings a register's local up to date after a fallback changed the register.
    fn reload(&mut self, slot: u8) {
        if slot >= 33 || slot == 31 { return; }
        self.have |= 1 << slot;
        self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.r + 8 * slot as u32); self.e.set(LRC + slot as u32);
    }
    fn new_val(&mut self, slot: u8) { self.vals += 1; self.org[slot as usize] = (self.vals, 0); }
    /// Nothing is known about any register any more.
    fn forget(&mut self) { self.have = 0; self.fl = None; for i in 0..NREG as u8 { self.new_val(i); } }
    fn mask(&mut self, w64: bool) { if !w64 { self.e.i64c(0xFFFF_FFFF); self.e.b(I64_AND); } }
    // ---- control ----
    fn open_if(&mut self) { self.e.b(IF); self.e.b(VOID); self.depth += 1; }
    fn else_(&mut self) { self.e.b(ELSE); }
    fn close(&mut self) { self.e.b(END); self.depth -= 1; }
    // Labels outside the current run k: the starts of runs k+1.., then MISS, RET, OUT, STOP, LOOP.
    fn br(&mut self, outer: usize) { self.e.b(BR); self.e.u((self.depth as usize + outer) as u64); }
    fn miss(&self) -> usize { self.nrun - 1 - self.run }
    fn br_ret(&mut self) { let l = self.miss() + 1; self.br(l); }
    fn br_out(&mut self) { let l = self.miss() + 2; self.br(l); }
    fn br_loop(&mut self) { let l = self.miss() + 4; self.br(l); }
    /// Gives back the instructions of the run that will not run.
    fn give_back(&mut self, n: u32) { if n != 0 { self.e.get(LLEFT); self.e.i32c(n); self.e.b(I32_ADD); self.e.set(LLEFT); } }
    /// Leaves for `target`, a VA known now.
    fn go(&mut self, target: u64) {
        if target & !0xFFF == self.page {
            let o = (target & 0xFFF) as usize >> 2; let r = self.entry_of[o] as usize;
            if r != NO_RUN && r > self.run { self.br(r - self.run - 1); return; }
            self.e.i64c(target); self.e.set(LPC);
            if r == NO_RUN { let l = self.miss(); self.br(l); } else { self.br_loop(); }
        } else { self.e.i64c(target); self.e.set(LPC); self.br_out(); }
    }
    /// Runs the word at page offset `off` in the interpreter; returns from the page if that says so.
    fn step(&mut self, insn: u32, off: u32) { self.fallback(F_STEP, insn, off); }
    fn fallback(&mut self, f: u32, insn: u32, off: u32) {
        let stop = self.depth as usize + self.miss() + 3;
        self.e.get(LBASE); self.e.i32c(insn); self.e.i32c(off | self.rest << 12); self.e.get(LLEFT);
        self.e.b(CALL); self.e.u(f as u64); self.e.b(I32_EQZ); self.e.b(BR_IF); self.e.u(stop as u64);
    }
    /// Pushes whether the `size` bytes at guest VA LADDR hit cache `cache`, leaving the offset of their entry in LE. A page-crossing
    /// access compares the first page's entry with the last page's tag, so it never hits. `hi`: the VA is surely in the upper half
    /// (as stacks of privileged code are). Unprivileged code only has a use for the lower half: anything else misses.
    fn probe(&mut self, size: u32, cache: u32, hi: bool) {
        let k = self.a.tagk; let user = self.page >> 55 & 1 == 0; let e = &mut self.e;
        e.get(LADDR); e.i64c(8); e.b(I64_SHR_U); e.b(I32_WRAP); e.i32c((crate::VC as u32 - 1) << 4); e.b(I32_AND); e.b(LTEE); e.u(LE as u64);
        e.mem(I64_LOAD, 3, cache);
        e.get(LADDR); if size > 1 { e.i64c(size as u64 - 1); e.b(I64_ADD); } e.i64c(12); e.b(I64_SHR_U);
        if user { e.get(LBASE); e.mem(I64_LOAD, 3, k); } else if hi { e.get(LBASE); e.mem(I64_LOAD, 3, k + 8); }
        else { e.get(LADDR); e.i64c(52); e.b(I64_SHR_U); e.b(I32_WRAP); e.i32c(8); e.b(I32_AND); e.get(LBASE); e.b(I32_ADD); e.mem(I64_LOAD, 3, k); }
        e.b(I64_OR); e.b(I64_EQ);
    }
    fn host_addr(&mut self, cache: u32) { let e = &mut self.e; e.get(LE); e.mem(I32_LOAD, 2, cache + 8); e.get(LADDR); e.b(I32_WRAP); e.b(I32_ADD); }
    /// Opens the `if` for an access of `size` bytes at `base` (register, offset; without one, at LADDR) that the caches can serve.
    /// Inside, the bytes are at the returned offset from the returned local.
    fn reach(&mut self, base: Option<(u8, u64)>, size: u32, store: bool) -> (u32, u32) {
        let cache = if store { self.a.vwc } else { self.a.vrc };
        let mut hi = false;
        if let Some((r, off)) = base {
            hi = r == 32;
            let (val, d) = self.org[r as usize]; let lo = d.wrapping_add(off as i64);
            let p = self.plan.get(self.acc.len()).copied().unwrap_or(Place { l: 0, first: false, lo: 0, hi: 0 });
            self.acc.push(Acc { val, store, lo, hi: lo + size as i64 });
            let at = |g: &mut Self, off: u64| { g.ld_reg(r); if off != 0 { g.e.i64c(off); g.e.b(I64_ADD); } g.e.set(LADDR); };
            if p.l != 0 {
                if p.first {
                    at(self, p.lo.wrapping_sub(d) as u64);
                    self.probe((p.hi - p.lo) as u32, cache, hi);
                    self.e.b(IF); self.e.b(T_I32); self.host_addr(cache); self.e.b(ELSE); self.e.i32c(0); self.e.b(END); self.e.b(LTEE); self.e.u(p.l as u64);
                } else { self.e.get(p.l); }
                self.open_if();
                return (p.l, (lo - p.lo) as u32);
            }
            at(self, off);
        }
        self.probe(size, cache, hi);
        self.open_if();
        self.host_addr(cache); self.e.set(LP);
        (LP, 0)
    }
    fn load_n(&mut self, size: u32, off: u32) {
        match size { 8 => self.e.mem(I64_LOAD, 0, off), 4 => self.e.mem(I64_LOAD32_U, 0, off), 2 => self.e.mem(I64_LOAD16_U, 0, off), _ => self.e.mem(I64_LOAD8_U, 0, off) }
    }
    fn store_n(&mut self, size: u32, off: u32) {
        match size { 8 => self.e.mem(I64_STORE, 0, off), 4 => self.e.mem(I64_STORE32, 0, off), 2 => self.e.mem(I64_STORE16, 0, off), _ => self.e.mem(I64_STORE8, 0, off) }
    }
    /// Pushes cond_holds(cond) as i32.
    fn cond(&mut self, cond: u32) {
        if cond >> 1 == 7 { self.e.i32c(1); return; }
        match self.fl {
            Some(1) => { self.cond_sub(cond); }
            Some(3) if cond >> 1 != 1 && cond >> 1 != 3 && cond >> 1 != 4 => {
                // of the logical result r = LFA: Z, N; V = 0
                self.e.get(LFA);
                match cond >> 1 { 0 => self.e.b(I64_EQZ), 2 => { self.e.i64c(0); self.e.b(I64_LT_S); } 5 => { self.e.i64c(0); self.e.b(I64_GE_S); } _ => { self.e.i64c(0); self.e.b(I64_GT_S); } }
                if cond & 1 != 0 { self.e.b(I32_EQZ); }
            }
            Some(_) => { self.e.get(LBASE); self.e.i32c(cond); self.e.b(CALL); self.e.u(F_COND as u64); }
            None => {
                // set before this run: most likely by a subtraction
                self.e.get(LBASE); self.e.mem(I32_LOAD8_U, 0, self.a.fk); self.e.i32c(1); self.e.b(I32_EQ);
                self.e.b(IF); self.e.b(T_I32);
                self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.fa); self.e.set(LFA); self.e.get(LBASE); self.e.mem(I64_LOAD, 3, self.a.fb); self.e.set(LFB);
                self.cond_sub(cond);
                self.e.b(ELSE); self.e.get(LBASE); self.e.i32c(cond); self.e.b(CALL); self.e.u(F_COND as u64); self.e.b(END);
            }
        }
    }
    /// cond of the subtraction LFA - LFB.
    fn cond_sub(&mut self, cond: u32) {
        let e = &mut self.e;
        e.get(LFA);
        match cond >> 1 {
            2 => { e.get(LFB); e.b(I64_SUB); e.i64c(0); e.b(I64_LT_S); }
            3 => { e.get(LFB); e.b(I64_XOR); e.get(LFA); e.get(LFA); e.get(LFB); e.b(I64_SUB); e.b(I64_XOR); e.b(I64_AND); e.i64c(0); e.b(I64_LT_S); }
            c => { e.get(LFB); e.b(match c { 0 => I64_EQ, 1 => I64_GE_U, 4 => I64_GT_U, 5 => I64_GE_S, _ => I64_GT_S }); }
        }
        if cond & 1 != 0 { e.b(I32_EQZ); }
    }
    /// Machine::flags_add / flags_sub (kind 2 / 1) of LA and LB, or flags_logic (kind 3) of LR.
    fn set_flags(&mut self, kind: u8, w64: bool) {
        let (fk, fa, fb) = (self.a.fk, self.a.fa, self.a.fb); let e = &mut self.e;
        e.get(if kind == 3 { LR } else { LA }); if !w64 { e.i64c(32); e.b(I64_SHL); } e.set(LFA);
        if kind != 3 { e.get(LB); if !w64 { e.i64c(32); e.b(I64_SHL); } e.set(LFB); e.get(LBASE); e.get(LFB); e.mem(I64_STORE, 3, fb); }
        e.get(LBASE); e.get(LFA); e.mem(I64_STORE, 3, fa);
        e.get(LBASE); e.i32c(kind as u32); e.mem(I32_STORE8, 0, fk);
        self.fl = Some(kind);
    }
    fn flags_arith(&mut self, w64: bool, sub: bool) { self.set_flags(if sub { 1 } else { 2 }, w64); }
    fn flags_logic(&mut self, w64: bool) { self.set_flags(3, w64); }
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
    /// Loads (opc != 0) or stores r[rt] at `base` (see reach), as the interpreter's single LDR/STR. `wb`: the base register to set to LB.
    fn ldst_body(&mut self, base: Option<(u8, u64)>, rt_read: u8, rt_write: u8, bytes: u32, opc: u8, sf: bool, wb: Option<u8>, wb_by: u64, insn: u32, off: u32) {
        if opc == 0 { self.ld_reg(rt_read); self.e.set(LR); }
        let org = wb.map(|b| self.moved(b, wb_by));
        let (l, at) = self.reach(base, bytes, opc == 0);
        self.e.get(l);
        if opc == 0 { self.e.get(LR); self.store_n(bytes, at); }
        else {
            self.load_n(bytes, at);
            if opc != 1 && bytes < 8 { self.e.b(match bytes { 1 => I64_EXT8_S, 2 => I64_EXT16_S, _ => I64_EXT32_S }); }
            // opc 2: sign-extend to 64 (Xt); opc 3: to 32 (Wt); opc 1: zero-extended
            if opc == 3 { self.mask(false); }
            let _ = sf; self.e.set(LR); self.st_reg(rt_write, LR);
        }
        if let Some(b) = wb { self.st_reg(b, LB); }
        self.else_();
        self.step(insn, off);
        if opc != 0 { self.reload(rt_write); }
        if let Some(b) = wb { self.reload(b); }
        self.close();
        if let (Some(b), Some(o)) = (wb, org) { self.org[b as usize] = o; }
    }
    /// What register `b` is relative to once `by` is added to it.
    fn moved(&self, b: u8, by: u64) -> (u32, i64) { let (v, d) = self.org[b as usize]; (v, d.wrapping_add(by as i64)) }

    /// Emits one instruction; false if only the interpreter runs it.
    fn insn(&mut self, x: &D, w: u32, pc: u64) -> bool {
        use crate::fast::JitOp as J;
        let next = pc.wrapping_add(4); let off = pc as u32 & 0xFFF;
        let (rd, rn, rm) = (x.a(), x.b(), x.c());
        let w64 = x.sf();
        if let Some(k) = x.pac_branch() {
            self.ld_reg(if k == 0 { 30 } else { rn }); self.e.set(LA); self.pac_strip(); self.e.set(LPC);
            if k == 2 { self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); }
            self.br_loop();
            return true;
        }
        match crate::fast::jit_kind(x) {
            J::None => { return self.simd_op(w, off) || self.hcall(x, w, off) || self.vector(w, off) || self.sync_op(w, off) || self.other(w, off); }
            J::AddI(sub, flags) => {
                self.ld_reg(rn); self.mask(w64); self.e.set(LA); self.e.i64c(x.imm()); self.e.set(LB);
                self.e.get(LA); self.e.get(LB); self.e.b(if sub { I64_SUB } else { I64_ADD }); self.e.set(LR);
                if flags { self.flags_arith(w64, sub); }
                let org = self.moved(rn, if sub { x.imm().wrapping_neg() } else { x.imm() });
                self.e.get(LR); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR);
                if w64 { self.org[rd as usize] = org; }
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
            J::MovR => { let org = self.org[rm as usize]; self.ld_reg(rm); self.mask(w64); self.e.set(LR); self.st_reg(rd, LR); if w64 { self.org[rd as usize] = org; } }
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
                let wb = if mode == 1 || mode == 3 { self.ld_reg(rn); self.e.i64c(x.imm()); self.e.b(I64_ADD); self.e.set(LB); Some(rn) } else { None };
                self.ldst_body(Some((rn, if mode != 1 { x.imm() } else { 0 })), rd, rd, bytes, opc, sf, wb, x.imm(), w, off);
            }
            J::Pair(load, size, mode) => {
                let wb = mode == 1 || mode == 3;
                if wb { self.ld_reg(rn); self.e.i64c(x.imm()); self.e.b(I64_ADD); self.e.set(LB); }
                let org = self.moved(rn, x.imm());
                if !load { self.ld_reg(rd); self.e.set(LA); self.ld_reg(rm); self.e.set(LR); }
                let (l, at) = self.reach(Some((rn, if mode != 1 { x.imm() } else { 0 })), 2 * size, !load);
                if load {
                    self.e.get(l); self.load_n(size, at); self.e.set(LR); self.e.get(l); self.load_n(size, at + size); self.e.set(LA);
                    self.st_reg(rd, LR); self.st_reg(rm, LA);
                } else {
                    self.e.get(l); self.e.get(LA); self.store_n(size, at); self.e.get(l); self.e.get(LR); self.store_n(size, at + size);
                }
                if wb { self.st_reg(rn, LB); }
                self.else_();
                self.step(w, off);
                if load { self.reload(rd); self.reload(rm); }
                if wb { self.reload(rn); }
                self.close();
                if wb { self.org[rn as usize] = org; }
            }
            J::Branch(kind) => {
                let target = pc.wrapping_add(x.imm());
                match kind {
                    0 => self.go(target),
                    1 => { self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); self.go(target); }
                    2 | 3 | 4 => {
                        match kind {
                            2 => self.cond(x.e_u32()),
                            3 => { self.ld_reg(rd); self.mask(w64); self.e.b(I64_EQZ); if x.is_nz() { self.e.b(I32_EQZ); } }
                            _ => { self.ld_reg(rd); self.e.i64c(1u64 << x.e_u32()); self.e.b(I64_AND); self.e.b(I64_EQZ); if x.is_nz() { self.e.b(I32_EQZ); } }
                        }
                        self.open_if(); self.give_back(self.rest); self.go(target); self.close();
                    }
                    5 => { self.ld_reg(rn); self.e.set(LPC); self.br_loop(); }
                    _ => { self.ld_reg(rn); self.e.set(LPC); self.e.i64c(next); self.e.set(LR); self.st_reg(30, LR); self.br_loop(); }
                }
            }
        }
        true
    }
    /// Pushes Machine::pac_strip(LA): bit 55 set -> LA | !pac_hi, else LA & pac_lo.
    fn pac_strip(&mut self) {
        let (hi, lo) = (self.a.pac_hi, self.a.pac_lo); let e = &mut self.e;
        e.get(LA); e.get(LBASE); e.mem(I64_LOAD, 3, hi); e.i64c(u64::MAX); e.b(I64_XOR); e.b(I64_OR);
        e.get(LA); e.get(LBASE); e.mem(I64_LOAD, 3, lo); e.b(I64_AND);
        e.get(LA); e.i64c(55); e.b(I64_SHR_U); e.i64c(1); e.b(I64_AND); e.b(I32_WRAP); e.b(SELECT);
    }
    /// SIMD&FP register loads/stores (S, D, Q: single and pair, unsigned offset, unscaled, pre/post
    /// index) and vector MOV (ORR Vd.16B, Vn.16B, Vn.16B), on the vector file in Machine::vr.
    /// A scalar load zeroes the rest of the register, as simd.rs does.
    fn simd_op(&mut self, w: u32, off: u32) -> bool {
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
        let wb = mode == 1 || mode == 3;
        if wb { self.ld_reg(base); self.e.i64c(imm); self.e.b(I64_ADD); self.e.set(LB); }
        let org = self.moved(base, imm);
        let (l, at0) = self.reach(Some((base, if mode != 1 { imm } else { 0 })), total, !load);
        for (i, r) in [Some(rt), rt2].iter().enumerate() {
            let Some(r) = *r else { continue };
            let at = at0 + i as u32 * bytes; let v = vr + 16 * r;
            let e = &mut self.e;
            if load {
                match bytes {
                    16 => { e.get(LBASE); e.get(l); e.mem(I64_LOAD, 0, at); e.mem(I64_STORE, 3, v); e.get(LBASE); e.get(l); e.mem(I64_LOAD, 0, at + 8); e.mem(I64_STORE, 3, v + 8); }
                    b => { e.get(LBASE); e.get(l); e.mem(if b == 8 { I64_LOAD } else { I64_LOAD32_U }, 0, at); e.mem(I64_STORE, 3, v); e.get(LBASE); e.i64c(0); e.mem(I64_STORE, 3, v + 8); }
                }
            } else {
                match bytes {
                    16 => { e.get(l); e.get(LBASE); e.mem(I64_LOAD, 3, v); e.mem(I64_STORE, 0, at); e.get(l); e.get(LBASE); e.mem(I64_LOAD, 3, v + 8); e.mem(I64_STORE, 0, at + 8); }
                    b => { e.get(l); e.get(LBASE); e.mem(I64_LOAD, 3, v); e.mem(if b == 8 { I64_STORE } else { I64_STORE32 }, 0, at); }
                }
            }
        }
        if wb { self.st_reg(base, LB); }
        self.else_();
        self.step(w, off);
        if wb { self.reload(base); }
        self.close();
        if wb { self.org[base as usize] = org; }
        true
    }

    /// The decoder arms reached through HCALL records, where they are plain integer operations.
    fn hcall(&mut self, x: &D, insn: u32, off: u32) -> bool {
        let Some(hid) = x.hcall() else { return false };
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
                self.ldst_body(None, rd, rt_write, bytes, opc, w64, None, 0, insn, off);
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
                if flags { self.flags_arith(w64, sub); }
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
                self.flags_arith(w64, sub);
                self.else_();
                // the given flags, as Machine::set_nzcv
                for i in 0..4 { self.e.get(LBASE); self.e.i32c(nzcv >> (3 - i) & 1); self.e.mem(I32_STORE8, 0, self.a.nf[i as usize]); }
                self.e.get(LBASE); self.e.i32c(0); self.e.mem(I32_STORE8, 0, self.a.fk);
                self.close();
                self.fl = None;
            }
            crate::fast::H_PACSTRIP => {
                // AUTI* / XPACI are pac_strip; the data forms look at the top-byte-ignore setting; PAC* leave the register alone
                let mut data = false;
                match (insn >> 10) & 0x3F { 4 | 5 | 12 | 13 | 16 => {} 6 | 7 | 14 | 15 | 17 => data = true, _ => return true }
                if rd == 31 { return true; }
                self.ld_reg(rd); self.e.set(LA); self.pac_strip(); self.e.set(LR);
                if data {                                                    // Machine::pac_strip_data: LR ^ ((LR ^ LA) & tbi[bit 55])
                    let t = self.a.tbi; let e = &mut self.e;
                    e.get(LR); e.get(LR); e.get(LA); e.b(I64_XOR);
                    e.get(LA); e.i64c(52); e.b(I64_SHR_U); e.b(I32_WRAP); e.i32c(8); e.b(I32_AND); e.get(LBASE); e.b(I32_ADD); e.mem(I64_LOAD, 3, t);
                    e.b(I64_AND); e.b(I64_XOR); e.set(LR);
                }
                self.st_reg(rd, LR);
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
                if op31 == 2 { return false; }                             // SMULH
                if op31 == 6 {                                              // UMULH from four 32-bit products
                    self.ld_reg(rn); self.e.set(LA); self.ld_reg(rm); self.e.set(LB);
                    let e = &mut self.e; const M: u64 = 0xFFFF_FFFF;
                    let lo = |e: &mut E, l: u32| { e.get(l); e.i64c(M); e.b(I64_AND); }; let hi = |e: &mut E, l: u32| { e.get(l); e.i64c(32); e.b(I64_SHR_U); };
                    lo(e, LA); lo(e, LB); e.b(I64_MUL); e.i64c(32); e.b(I64_SHR_U); hi(e, LA); lo(e, LB); e.b(I64_MUL); e.b(I64_ADD); e.set(LR);
                    lo(e, LA); hi(e, LB); e.b(I64_MUL); lo(e, LR); e.b(I64_ADD); e.set(LADDR);
                    hi(e, LA); hi(e, LB); e.b(I64_MUL); hi(e, LR); e.b(I64_ADD); hi(e, LADDR); e.b(I64_ADD); e.set(LR);
                    self.st_reg(wz(rd), LR);
                    return true;
                }
                self.ld_reg(ra);
                self.ld_reg(rn); self.mask(false); if op31 == 1 { self.e.b(I64_EXT32_S); }
                self.ld_reg(rm); self.mask(false); if op31 == 1 { self.e.b(I64_EXT32_S); }
                self.e.b(I64_MUL); self.e.b(if o0 != 0 { I64_SUB } else { I64_ADD });
                self.e.set(LR); self.st_reg(wz(rd), LR);
            }
            _ => return false,
        }
        true
    }

    // ---- vector data processing ----
    fn v(&mut self, op: u64) { self.e.b(0xfd); self.e.u(op); }
    fn ld_v(&mut self, r: u32) { self.e.get(LBASE); self.v(0); self.e.u(3); self.e.u((self.a.vr + 16 * r) as u64); }
    /// Everything in the SIMD&FP data-processing space: the common integer operations as wasm vector operations, the rest through Machine::jit_simd.
    fn vector(&mut self, w: u32, off: u32) -> bool {
        if (w >> 25) & 7 != 7 { return false; }
        if self.vector_op(w) { return true; }
        // FMOV between the register files
        let (v, r) = (self.a.vr + 16 * if w >> 16 & 1 != 0 { w & 31 } else { w >> 5 & 31 }, if w >> 16 & 1 != 0 { w >> 5 & 31 } else { w & 31 });
        match w & 0xFFFF_FC00 {
            0x1E26_0000 | 0x9E66_0000 => {
                self.e.get(LBASE); self.e.mem(if w >> 31 != 0 { I64_LOAD } else { I64_LOAD32_U }, 2, v); self.e.set(LR);
                self.st_reg(if r == 31 { 33 } else { r as u8 }, LR); return true;
            }
            0x1E27_0000 | 0x9E67_0000 => {
                self.e.get(LBASE); self.ld_reg(r as u8); self.mask(w >> 31 != 0); self.e.mem(I64_STORE, 3, v);
                self.e.get(LBASE); self.e.i64c(0); self.e.mem(I64_STORE, 3, v + 8); return true;
            }
            _ => {}
        }
        self.fallback(F_SIMD, w, off);
        let fp = w & 0x5F00_0000 == 0x1E00_0000;                    // scalar FP: compares set the flags, conversions write a general register
        if fp { self.fl = None; }
        if fp || w & 0xBFE0_8400 == 0x0E00_0400 { self.have &= !(1 << (w & 31)); self.new_val(w as u8 & 31); }      // ... and so do UMOV / SMOV
        true
    }
    fn vector_op(&mut self, w: u32) -> bool {
        let (rd, rn, rm) = (w & 31, (w >> 5) & 31, (w >> 16) & 31);
        let q = (w >> 30) & 1; let u = (w >> 29) & 1; let size = (w >> 22) & 3;
        let at = self.e.c.len();
        self.e.get(LBASE);                                          // for the store
        let ok = if w & 0x9F20_0400 == 0x0E20_0400 {               // three same
            let opc = (w >> 11) & 31;
            // wasm opcodes for lanes of 8, 16, 32, 64 bits; 0: none
            let ops: [u64; 4] = match (u, opc) {
                (0, 6) => [39, 49, 59, 217], (1, 6) => [40, 50, 60, 0], (0, 7) => [43, 53, 63, 219], (1, 7) => [44, 54, 64, 0],
                (0, 12) => [120, 152, 184, 0], (1, 12) => [121, 153, 185, 0], (0, 13) => [118, 150, 182, 0], (1, 13) => [119, 151, 183, 0],
                (0, 16) => [110, 142, 174, 206], (1, 16) => [113, 145, 177, 209], (1, 17) => [35, 45, 55, 214], (0, 19) => [0, 149, 181, 0],
                _ => [0; 4],
            };
            if opc == 3 {
                match (u, size) {
                    (1, 1) => { self.ld_v(rn); self.ld_v(rm); self.ld_v(rd); self.v(82); }      // BSL: bitselect(n, m, d)
                    (1, 2) => { self.ld_v(rn); self.ld_v(rd); self.ld_v(rm); self.v(82); }      // BIT
                    (1, 3) => { self.ld_v(rd); self.ld_v(rn); self.ld_v(rm); self.v(82); }      // BIF
                    (0, 3) => { self.ld_v(rn); self.ld_v(rm); self.v(77); self.v(80); }         // ORN
                    _ => { self.ld_v(rn); self.ld_v(rm); self.v(if u == 1 { 81 } else { [78, 79, 80][size as usize] }); }
                }
                true
            } else if ops[size as usize] == 0 || (size == 3 && q == 0) { false }
            else { self.ld_v(rn); self.ld_v(rm); self.v(ops[size as usize]); true }
        } else if w & 0xBFE0_FC00 == 0x0E00_0C00 {                 // DUP from a general register
            let l = rm.trailing_zeros();
            if l > 3 || (l == 3 && q == 0) { false } else {
                self.ld_reg(rn as u8); if l < 3 { self.e.b(I32_WRAP); }
                self.v(15 + l as u64); true
            }
        } else if w & 0x9FF8_FC00 == 0x0F00_E400 {                 // MOVI, bytes: the same byte, or a byte of ones for each bit
            let i = ((w >> 16) & 7) << 5 | (w >> 5) & 31;
            self.v(12);
            if u == 0 { for _ in 0..16 { self.e.b(i as u8); } } else { for _ in 0..2 { for k in 0..8 { self.e.b(if i >> k & 1 != 0 { 0xFF } else { 0 }); } } }
            u == 0 || q == 1
        } else { false };
        if !ok { self.e.c.truncate(at); return false; }
        let vr = self.a.vr + 16 * rd;
        self.v(11); self.e.u(3); self.e.u(vr as u64);
        if q == 0 { self.e.get(LBASE); self.e.i64c(0); self.e.mem(I64_STORE, 3, vr + 8); }
        true
    }

    /// Load-acquire / store-release, exclusives (this CPU is alone, so they always succeed), compare-and-swap, the LSE atomics and DC ZVA.
    fn sync_op(&mut self, w: u32, off: u32) -> bool {
        let rd = (w & 31) as u8; let rn = ((w >> 5) & 31) as u8; let rs = ((w >> 16) & 31) as u8;
        let bytes = 1u32 << (w >> 30); let base = if rn == 31 { 32 } else { rn };
        let discard = |r: u8| if r == 31 { 33 } else { r };
        if w & 0xFFFF_FFE0 == 0xD50B_7420 {                         // DC ZVA
            if !self.a.zva { return false; }
            self.ld_reg(rd); self.e.i64c(!63); self.e.b(I64_AND); self.e.set(LADDR);
            self.reach(None, 64, true);
            for i in 0..8 { self.e.get(LP); self.e.i64c(0); self.e.mem(I64_STORE, 0, 8 * i); }
            self.else_(); self.step(w, off); self.close();
            return true;
        }
        if w & 0x3F20_0000 == 0x0800_0000 {                         // one register: LDXR, STXR, LDAR, STLR
            let load = w >> 22 & 1 != 0; let plain = w >> 23 & 1 != 0;
            if plain && (rs != 31 || (w >> 10) & 31 != 31) { return false; }
            self.ldst_body(Some((base, 0)), rd, discard(rd), bytes, load as u8, true, None, 0, w, off);
            if !load && !plain && rs != 31 { self.e.i64c(0); self.e.set(LR); self.st_reg(rs, LR); }
            return true;
        }
        let cas = w & 0x3FA0_7C00 == 0x08A0_7C00;
        let (o3, opc) = (w >> 15 & 1, (w >> 12) & 7);
        let lse = w & 0x3F20_0C00 == 0x3820_0000 && if o3 == 0 { opc < 4 } else { opc == 0 };
        if !cas && !lse { return false; }
        let m = if bytes == 8 { u64::MAX } else { (1u64 << (8 * bytes)) - 1 };
        self.ld_reg(base); self.e.set(LADDR);
        self.ld_reg(rs); self.e.i64c(m); self.e.b(I64_AND); self.e.set(LB);
        if cas { self.ld_reg(rd); self.e.set(LR); }
        let out = discard(if cas { rs } else { rd });
        self.reach(None, bytes, true);
        self.e.get(LP); self.load_n(bytes, 0); self.e.set(LA);
        if cas { self.e.get(LA); self.e.get(LB); self.e.b(I64_EQ); self.open_if(); self.e.get(LP); self.e.get(LR); self.store_n(bytes, 0); self.close(); }
        else {
            self.e.get(LP);
            match (o3, opc) {
                (1, _) => self.e.get(LB),
                (_, 0) => { self.e.get(LA); self.e.get(LB); self.e.b(I64_ADD); }
                (_, 1) => { self.e.get(LA); self.e.get(LB); self.e.i64c(u64::MAX); self.e.b(I64_XOR); self.e.b(I64_AND); }
                (_, 2) => { self.e.get(LA); self.e.get(LB); self.e.b(I64_XOR); }
                _ => { self.e.get(LA); self.e.get(LB); self.e.b(I64_OR); }
            }
            self.store_n(bytes, 0);
        }
        self.st_reg(out, LA);
        self.else_(); self.step(w, off); self.reload(out); self.close();
        true
    }

    /// ADC / SBC (and the flag-setting 64-bit forms) and reads of the thread-pointer registers.
    fn other(&mut self, w: u32, _off: u32) -> bool {
        let rd = (w & 31) as u8; let rn = ((w >> 5) & 31) as u8; let rm = ((w >> 16) & 31) as u8;
        let out = if rd == 31 { 33 } else { rd };
        if w & 0x1FE0_FC00 == 0x1A00_0000 {
            let w64 = w >> 31 != 0; let sub = w >> 30 & 1 != 0; let set = w >> 29 & 1 != 0;
            if set && !w64 { return false; }
            self.ld_reg(rn); self.mask(w64); self.e.set(LA);
            self.ld_reg(rm); if sub { self.e.i64c(u64::MAX); self.e.b(I64_XOR); } self.mask(w64); self.e.set(LB);
            self.cond(2); self.e.b(I64_EXT_U); self.e.get(LA); self.e.b(I64_ADD); self.e.get(LB); self.e.b(I64_ADD); self.mask(w64); self.e.set(LR);
            if set {
                let nf = self.a.nf; let fk = self.a.fk; let e = &mut self.e;
                e.get(LBASE); e.get(LR); e.i64c(63); e.b(I64_SHR_U); e.b(I32_WRAP); e.mem(I32_STORE8, 0, nf[0]);
                e.get(LBASE); e.get(LR); e.b(I64_EQZ); e.mem(I32_STORE8, 0, nf[1]);
                // carry out of the top bit: a & b | (a | b) & !r
                e.get(LBASE); e.get(LA); e.get(LB); e.b(I64_AND); e.get(LA); e.get(LB); e.b(I64_OR); e.get(LR); e.i64c(u64::MAX); e.b(I64_XOR); e.b(I64_AND); e.b(I64_OR);
                e.i64c(63); e.b(I64_SHR_U); e.b(I32_WRAP); e.mem(I32_STORE8, 0, nf[2]);
                e.get(LBASE); e.get(LA); e.get(LR); e.b(I64_XOR); e.get(LB); e.get(LR); e.b(I64_XOR); e.b(I64_AND); e.i64c(63); e.b(I64_SHR_U); e.b(I32_WRAP); e.mem(I32_STORE8, 0, nf[3]);
                e.get(LBASE); e.i32c(0); e.mem(I32_STORE8, 0, fk);
                self.fl = Some(0);
            }
            self.st_reg(out, LR);
            return true;
        }
        if w & 0xFFF0_0000 == 0xD530_0000 {
            // MRS of a register that reads back what was written to it (see Machine::mrs)
            let key = (w >> 5) & 0xFFFF;
            if !crate::sys::reads_plain(key) { return false; }
            self.e.get(LBASE); self.e.mem(I32_LOAD, 2, self.a.sys); self.e.mem(I64_LOAD, 3, 8 * key); self.e.set(LR); self.st_reg(out, LR);
            return true;
        }
        false
    }
}

/// entry_of: a place in the page where no run starts.
const NO_RUN: usize = u32::MAX as usize;

/// Compiles the instructions `seen` of the 4 KB code page at VA `page` (host bytes at `host`). `entry`: where the interpreter's blocks
/// start. Blocks that merely follow a conditional branch are not worth an entry of their own (`all`: take them too).
pub(crate) fn compile_page(m: &Machine, page: u64, host: *const u8, seen: &[bool; 1024], entry: &[bool; 1024], all: bool) -> Vec<u8> {
    let a = Addrs::of(m);
    let word = |o: usize| unsafe { std::ptr::read_unaligned(host.add(4 * o) as *const u32) };
    let ds: Vec<D> = (0..1024).map(|o| crate::fast::decode_pub(if seen[o] { word(o) } else { 0xD503_201F })).collect();
    // 1. where runs start
    let mut start = [false; 1024];
    for o in 0..1024usize {
        if !seen[o] { continue; }
        let after_cond = o > 0 && seen[o - 1] && matches!(crate::fast::jit_kind(&ds[o - 1]), crate::fast::JitOp::Branch(2..=4));
        if o == 0 || !seen[o - 1] || ds[o - 1].ends_block() || (entry[o] && (all || !after_cond)) { start[o] = true; }
        if let crate::fast::JitOp::Branch(0..=4) = crate::fast::jit_kind(&ds[o]) {
            let t = (4 * o as u64).wrapping_add(ds[o].imm());
            if t < 4096 && seen[t as usize >> 2] { start[t as usize >> 2] = true; }
        }
    }
    let runs: Vec<usize> = (0..1024).filter(|&o| start[o]).collect();
    let n = runs.len();
    let mut entry_of = [NO_RUN as u32; 1024];
    for (k, &o) in runs.iter().enumerate() { entry_of[o] = k as u32; }
    // 2. code
    let mut g = G { org: [(0, 0); NREG as usize], vals: 0, acc: Vec::new(), plan: Vec::new(), e: E { c: Vec::new() }, a: &a, page, depth: 0, have: 0, fl: None, rest: 0, run: 0, nrun: n, entry_of: &entry_of };
    g.e.get(LBASE); g.e.mem(I64_LOAD, 3, a.pc); g.e.set(LPC);
    g.e.b(LOOP); g.e.b(VOID);
    for _ in 0..n + 4 { g.e.b(BLOCK); g.e.b(VOID); }                // STOP, OUT, RET, MISS, then the runs, last first
    // dispatch: (LPC - page) rotated right by 2 is below 1024 only for an aligned PC in this page
    g.e.get(LPC); g.e.i64c(page); g.e.b(I64_SUB); g.e.i64c(2); g.e.b(I64_ROTR); g.e.b(LTEE); g.e.u(LA as u64);
    g.e.i64c(1024); g.e.b(I64_GE_U); g.e.b(BR_IF); g.e.u(n as u64 + 2);
    g.e.get(LA); g.e.b(I32_WRAP);
    g.e.b(BRT); let last = runs.last().copied().unwrap_or(0) + 1;
    g.e.u(last as u64); for o in 0..last { g.e.u(if entry_of[o] as usize == NO_RUN { n as u64 } else { entry_of[o] as u64 }); } g.e.u(n as u64);
    for (k, &o0) in runs.iter().enumerate() {
        g.e.b(END);                                                 // run k starts here
        g.run = k; g.depth = 0;
        let mut end = o0 + 1; while end < 1024 && seen[end] && !start[end] { end += 1; }
        let len = (end - o0) as u32;
        g.e.get(LLEFT); g.e.i32c(len); g.e.b(I32_LT_U); g.open_if(); g.e.i64c(page + 4 * o0 as u64); g.e.set(LPC); g.br_ret(); g.close();
        g.e.get(LLEFT); g.e.i32c(len); g.e.b(I32_SUB); g.e.set(LLEFT);
        // twice: the first time only to see the memory accesses
        g.plan.clear();
        let code = g.e.c.len();
        for pass in 0..2 {
            g.acc.clear(); g.forget();
            for o in o0..end {
                g.rest = (end - 1 - o) as u32;
                let (at, acc) = (g.e.c.len(), g.acc.len());
                let w = word(o);
                if !g.insn(&ds[o], w, page + 4 * o as u64) {
                    g.e.c.truncate(at); g.acc.truncate(acc); g.depth = 0;
                    g.step(w, 4 * o as u32);
                    g.forget();
                }
            }
            if pass == 0 { g.plan = plan(&g.acc); if !g.plan.iter().any(|p| p.l != 0) { break; } g.e.c.truncate(code); }
        }
        // off the end: into the next run if it is the next word, else out
        if !ds[end - 1].ends_block() && !(k + 1 < n && runs[k + 1] == end) { g.go(page + 4 * end as u64); }
    }
    let e = &mut g.e;
    e.b(END); e.get(LBASE); e.i32c(1); e.mem(I32_STORE, 2, a.miss);                                      // MISS
    e.b(END); e.get(LBASE); e.get(LPC); e.mem(I64_STORE, 3, a.pc); e.get(LLEFT); e.b(RETURN);           // RET
    e.b(END); e.get(LBASE); e.get(LPC); e.mem(I64_STORE, 3, a.pc);                                      // OUT
    if a.chain {
        // the target page's function, if Machine::jumps has it (it must be another page: an unaligned PC would come straight back here)
        e.get(LPC); e.i64c(3); e.b(I64_AND); e.b(I64_EQZ); e.b(IF); e.b(VOID);
        e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.b(I32_WRAP); e.i32c(crate::VC as u32 - 1); e.b(I32_AND); e.i32c(4); e.b(I32_SHL); e.i32c(a.jumps); e.b(I32_ADD); e.b(LTEE); e.u(LE as u64);
        e.mem(I64_LOAD, 3, 0);
        e.get(LPC); e.i64c(12); e.b(I64_SHR_U); e.get(LPC); e.i64c(52); e.b(I64_SHR_U); e.b(I32_WRAP); e.i32c(8); e.b(I32_AND); e.get(LBASE); e.b(I32_ADD); e.mem(I64_LOAD, 3, a.tagk); e.b(I64_OR); e.b(I64_EQ);
        e.b(IF); e.b(VOID); e.get(LE); e.mem(I32_LOAD, 2, 8); e.b(LTEE); e.u(LS as u64); e.b(IF); e.b(VOID);
        e.get(LBASE); e.get(LLEFT); e.get(LS); e.b(RETURN_CALL); e.u(F_GO as u64);
        e.b(END); e.b(END); e.b(END);
    }
    e.get(LLEFT); e.b(RETURN);
    e.b(END); e.get(LBASE); e.mem(I32_LOAD, 2, a.left); e.b(RETURN);                                     // STOP: a fallback said so and left everything ready
    e.b(END); e.i32c(0); e.b(END);                                  // end of the loop, never reached; end of the function
    let code = std::mem::take(&mut g.e.c);
    let mut f = E { c: Vec::new() };
    f.u(3); f.u((LE - LA) as u64); f.b(0x7e); f.u((LRC - LE) as u64); f.b(0x7f); f.u(NREG as u64); f.b(0x7e);
    f.c.extend(code);
    let mut o = E { c: Vec::new() }; o.u(f.c.len() as u64); o.c.extend(f.c); o.c
}

/// One module for a batch of compiled pages, exporting function i as "i". (A module per page would cost milliseconds each.)
/// It does not import the core's function table: the engine keeps a copy of an imported table for every module, a megabyte each.
/// So the host puts the functions into the table, and pages reach each other through `go`, a function of a module that has it.
pub(crate) fn module(fns: &[Vec<u8>]) -> Vec<u8> {
    let mut m = vec![0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    let sec = |m: &mut Vec<u8>, id: u8, content: &[u8]| { m.push(id); let mut e = E { c: Vec::new() }; e.u(content.len() as u64); m.extend(e.c); m.extend(content); };
    // types: 0 (i32, i32) -> i32, 1 (i32 x 4) -> i32, 2 (i32 x 3) -> i32
    sec(&mut m, 1, &[3, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f]);
    let mut imp = vec![1 + NIMPORT as u8]; let name = |imp: &mut Vec<u8>, n: &str| for s in ["env", n] { imp.push(s.len() as u8); imp.extend(s.as_bytes()); };
    name(&mut imp, "mem"); imp.extend([0x02, 0x00, 0x00]);
    name(&mut imp, "step"); imp.extend([0x00, 0x01]);                                // function 0: Machine::jit_step
    name(&mut imp, "cond"); imp.extend([0x00, 0x00]);                                // function 1: Machine::cond_holds
    name(&mut imp, "simd"); imp.extend([0x00, 0x01]);                                // function 2: Machine::jit_simd
    name(&mut imp, "go"); imp.extend([0x00, 0x02]);                                  // function 3: tail-calls table function `arg 2` with (arg 0, arg 1)
    sec(&mut m, 2, &imp);
    let n = fns.len() as u64;
    let mut f = E { c: Vec::new() }; f.u(n); for _ in 0..n { f.u(0); }
    sec(&mut m, 3, &f.c);
    let mut ex = E { c: Vec::new() }; ex.u(n);
    for i in 0..n { let s = i.to_string(); ex.u(s.len() as u64); ex.c.extend(s.as_bytes()); ex.b(0); ex.u(i + NIMPORT as u64); }
    sec(&mut m, 7, &ex.c);
    let mut code = E { c: Vec::new() }; code.u(n); for b in fns { code.c.extend_from_slice(b); }
    sec(&mut m, 10, &code.c);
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
