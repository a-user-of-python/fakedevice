//! The interpreter for code that is not compiled: runs straight from decoded code pages.
//!
//! Every host page code runs from gets a page of 1024 records, one per instruction word, decoded when the word is first
//! reached. Boot code is mostly run a few times and then left, so what counts is how much memory a run touches: a record is 8
//! bytes (one cache line holds eight instructions), the page is looked up once per visit (Machine::jumps), and branches inside
//! it only move an index. The records do not know the VA: PC-relative ones add the live PC, so all mappings of a page share them.
//!
//! PC and icount are written back only where something can look at them: before a record that may fault, reach a device or
//! run other host code, and at the end. Code pages never use the write cache, so a store that changes code takes the slow
//! path, which drops the page's records and moves code_epoch; the loop stops there.
use crate::fast::*;
use crate::{sext, shift_reg, Host, Machine, Status};

/// Record: op (bit 7: code was entered here from outside the page), registers as Machine::r slots, and an operand per op.
#[derive(Clone, Copy)]
#[repr(C)]
pub(crate) struct R { op: u8, a: u8, b: u8, c: u8, imm: i32 }
const EMPTY: R = R { op: P_NEW, a: 0, b: 0, c: 0, imm: 0 };
const ENTERED: u8 = 0x80;

const P_NEW: u8 = 0;                        // not decoded yet
const P_SLOW: u8 = 1;                       // system word: single-stepped by the run loop
const P_ADDI: u8 = 2; const P_SUBI: u8 = 3; const P_ADDSI: u8 = 4; const P_SUBSI: u8 = 5;                    // c = 64-bit
const P_ADDR: u8 = 6; const P_SUBR: u8 = 7; const P_ADDSR: u8 = 8; const P_SUBSR: u8 = 9;                    // imm = sf | shift type << 1 | amount << 8
const P_MOVS: u8 = 10; const P_MOVU: u8 = 11; const P_MOVZ: u8 = 12; const P_MOVN: u8 = 13;                  // sign-extended, zero-extended, imm << c, !(imm << c)
const P_MOVK: u8 = 14;                                                                                       // b = source, c = shift, imm = value | sf << 16
const P_AND: u8 = 15; const P_ORR: u8 = 16; const P_EOR: u8 = 17; const P_ANDS: u8 = 18;                     // c = sf, imm = index into Machine::masks
const P_LOGR: u8 = 19;                                                                                       // imm = sf | shift type << 1 | opc << 4 | invert << 6 | amount << 8
const P_MOVX: u8 = 20; const P_MOVW: u8 = 21;                                                                // from c
const P_CSEL: u8 = 22;                                                                                       // imm = sf | variant << 1 | cond << 4
const P_MADD: u8 = 23;                                                                                       // imm = sf | sub << 1 | ra << 8
const P_ADR: u8 = 24; const P_ADRP: u8 = 25; const P_NOP: u8 = 26;
const P_UBFX: u8 = 27; const P_SBFX: u8 = 28; const P_UBFIZ: u8 = 29;                                        // c = shift, imm = sf | width << 8
const P_B: u8 = 30; const P_BL: u8 = 31; const P_BCOND: u8 = 32;                                             // imm = words; c = cond
const P_CBZX: u8 = 33; const P_CBNZX: u8 = 34; const P_CBZW: u8 = 35; const P_CBNZW: u8 = 36; const P_TBZ: u8 = 37; const P_TBNZ: u8 = 38;    // c = bit
const P_BR: u8 = 39; const P_BLR: u8 = 40; const P_RETPAC: u8 = 41; const P_BRPAC: u8 = 42; const P_BLRPAC: u8 = 43;
const P_LDX: u8 = 44; const P_LDW: u8 = 45; const P_STX: u8 = 46; const P_STW: u8 = 47;                      // [b + imm]
const P_LDST: u8 = 48;                                                                                       // c = log2 size | opc << 2 | mode << 4 | sf << 6
const P_LDSTR: u8 = 49;                                                                                      // [b + ext(c) << s]: imm = log2 size | opc << 2 | sf << 4 | ext << 5 | s << 8
const P_LDP: u8 = 50; const P_STP: u8 = 51;                                                                  // imm = offset (16 bits) | size << 16 | mode << 24
const P_CALL: u8 = 52;                                                                                       // an integer operation done by exec_op; imm = word
const P_SAFE: u8 = 53;                                                                                       // no fast handler: exec_r; imm = word

const P_VEC: u8 = 54;                                                                                        // SIMD&FP data processing: vec_fast, else as P_SAFE

/// Not a next word: the PC has been set; the word is a system word / not decoded; the flags need working out first; the general decoder's.
const T_LEFT: i32 = i32::MIN; const T_SLOW: i32 = T_LEFT + 1; const T_NEW: i32 = T_LEFT + 2; const T_FLAGS: i32 = T_LEFT + 3; const T_EXEC: i32 = T_LEFT + 4;

/// Pages of records kept, 8 KB each.
const PAGES: usize = 2048;
pub(crate) struct Decoded {
    recs: Vec<R>,
    /// Host page of each page of records (0: free), and the way back: host page number -> index + 1.
    host: Vec<u32>, of: Vec<u16>, next: usize,
    /// Logical immediates, by index (there are 5334 different ones).
    masks: Vec<u64>, mask_of: std::collections::HashMap<u64, u32>,
}
impl Decoded {
    pub(crate) fn new() -> Decoded { Decoded { recs: Vec::new(), host: vec![0; PAGES], of: vec![0; 1 << 20], next: 0, masks: Vec::new(), mask_of: Default::default() } }
    fn page(&mut self, k: usize) -> &mut [R] { &mut self.recs[k << 10..(k + 1) << 10] }
}

/// Why run_page returned.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum End { /// The PC is where the run loop or a page lookup must take over.
    Go, /// The word at the PC is a system word.
    Slow, /// A record did something the run loop must look at.
    Stop, /// exec said stop.
    Halt, /// The record at the PC faulted.
    Fault }

fn record(w: u32, masks: &mut Vec<u64>, mask_of: &mut std::collections::HashMap<u64, u32>) -> R {
    let x = decode_pub(w);
    let sf = x.sf() as i32; let (a, b, c, imm) = (x.a(), x.b(), x.c(), x.imm());
    let r = |op: u8, c: u8, imm: i32| R { op, a, b, c, imm };
    let words = |imm: u64| (imm as i64 >> 2) as i32;
    if x.is_slow() { return r(P_SLOW, 0, 0); }
    if let Some(k) = x.pac_branch() { return r(P_RETPAC + k, 0, 0); }
    match jit_kind(&x) {
        JitOp::AddI(sub, set) => r(P_ADDI + sub as u8 + 2 * set as u8, sf as u8, imm as i32),
        JitOp::AddR(sub, set, sht, amt) => r(P_ADDR + sub as u8 + 2 * set as u8, c, sf | (sht as i32) << 1 | (amt as i32) << 8),
        JitOp::MovI => {
            if imm == imm as i32 as i64 as u64 { return r(P_MOVS, 0, imm as i32); }
            if imm >> 32 == 0 { return r(P_MOVU, 0, imm as i32); }
            for s in [16u8, 32, 48] {
                if imm & !(0xFFFF << s) == 0 { return r(P_MOVZ, s, (imm >> s) as i32); }
                if !imm & !(0xFFFF << s) == 0 { return r(P_MOVN, s, (!imm >> s) as i32); }
            }
            r(P_CALL, 0, w as i32)
        }
        JitOp::MovK(hw) => R { op: P_MOVK, a, b: c, c: hw as u8, imm: imm as i32 | sf << 16 },
        JitOp::LogI(opc) => {
            let k = *mask_of.entry(imm).or_insert_with(|| { masks.push(imm); masks.len() as u32 - 1 });
            r(P_AND + opc as u8, sf as u8, k as i32)
        }
        JitOp::LogR(opc, inv, sht, amt) => r(P_LOGR, c, sf | (sht as i32) << 1 | (opc as i32) << 4 | (inv as i32) << 6 | (amt as i32) << 8),
        JitOp::MovR => r(if x.sf() { P_MOVX } else { P_MOVW }, c, 0),
        JitOp::Adr(page) => r(if page { P_ADRP } else { P_ADR }, 0, imm as i32),
        JitOp::Csel(cond, variant) => r(P_CSEL, c, sf | (variant as i32) << 1 | (cond as i32) << 4),
        JitOp::Madd(sub, ra) => r(P_MADD, c, sf | (sub as i32) << 1 | (ra as i32) << 8),
        JitOp::Nop => r(P_NOP, 0, 0),
        JitOp::LdSt(bytes, opc, mode, sf) => match (bytes, opc, mode) {
            (8, 1, 0) => r(P_LDX, 0, imm as i32), (4, 1, 0) => r(P_LDW, 0, imm as i32), (8, 0, 0) => r(P_STX, 0, imm as i32), (4, 0, 0) => r(P_STW, 0, imm as i32),
            _ => r(P_LDST, bytes.trailing_zeros() as u8 | opc << 2 | mode << 4 | (sf as u8) << 6, imm as i32),
        },
        JitOp::Pair(load, size, mode) => r(if load { P_LDP } else { P_STP }, c, (imm as i32 & 0xFFFF) | (size as i32) << 16 | (mode as i32) << 24),
        JitOp::Branch(k) => match k {
            0 => r(P_B, 0, words(imm)), 1 => r(P_BL, 0, words(imm)), 2 => r(P_BCOND, x.e_u32() as u8, words(imm)),
            3 => r(match (x.sf(), x.is_nz()) { (true, false) => P_CBZX, (true, true) => P_CBNZX, (false, false) => P_CBZW, _ => P_CBNZW }, 0, words(imm)),
            4 => r(if x.is_nz() { P_TBNZ } else { P_TBZ }, x.e_u32() as u8, words(imm)),
            5 => r(P_BR, 0, 0), _ => r(P_BLR, 0, 0),
        },
        JitOp::None => {
            let Some(hid) = x.hcall() else { return r(if w >> 25 & 7 == 7 { P_VEC } else { P_SAFE }, 0, w as i32) };
            let (rd, rn, rm) = ((w & 31) as u8, (w >> 5 & 31) as u8, (w >> 16 & 31) as u8); let sf = (w >> 31) as i32;
            if hid == H_BFM && w >> 22 & 1 == w >> 31 {
                let (opc, immr, imms) = (w >> 29 & 3, w >> 16 & 0x3F, w >> 10 & 0x3F); let bits = 32u32 << sf;
                let to = if rd == 31 { 33 } else { rd };
                if immr < bits && imms < bits {
                    if imms >= immr && opc != 1 && opc != 3 { return R { op: if opc == 2 { P_UBFX } else { P_SBFX }, a: to, b: rn, c: immr as u8, imm: sf | (imms as i32 - immr as i32 + 1) << 8 }; }
                    if imms < immr && opc == 2 { return R { op: P_UBFIZ, a: to, b: rn, c: (bits - immr) as u8, imm: sf | (imms as i32 + 1) << 8 }; }
                }
            }
            if hid == H_LDST && w & 0x3B20_0C00 == 0x3820_0800 {
                let (size, opc, opt) = (w >> 30, w >> 22 & 3, w >> 13 & 7);
                if matches!(opt, 2 | 3 | 6 | 7) && !(size == 3 && opc == 2) {
                    let ext = match opt { 2 => 1, 6 => 2, _ => 0 }; let sh = if w >> 12 & 1 != 0 { size } else { 0 };
                    return R { op: P_LDSTR, a: if opc != 0 && rd == 31 { 33 } else { rd }, b: if rn == 31 { 32 } else { rn }, c: rm, imm: size as i32 | (opc as i32) << 2 | sf << 4 | ext << 5 | (sh as i32) << 8 };
                }
            }
            r(P_CALL, 0, w as i32)
        }
    }
}

impl Machine {
    /// The records of the code page at host address `host`, as an index; made if there are none. The page is a code page from then on.
    pub(crate) fn records_of(&mut self, host: usize) -> usize {
        self.mark_code_page(host as *mut u8);
        let n = host >> 12; let k = self.decoded.of[n] as usize;
        if k != 0 { return k - 1; }
        let d = &mut self.decoded;
        if d.recs.is_empty() { d.recs = vec![EMPTY; PAGES << 10]; }
        let k = d.next; d.next = (k + 1) % PAGES;
        if d.host[k] != 0 { d.of[d.host[k] as usize >> 12] = 0; d.page(k).fill(EMPTY); self.jumps.fill(crate::Jump::EMPTY); }
        let d = &mut self.decoded;
        d.host[k] = host as u32; d.of[n] = k as u16 + 1;
        k
    }
    /// Forgets the records of host page `host`, whose contents changed.
    pub(crate) fn drop_records(&mut self, host: usize) { let k = self.decoded.of[host >> 12] as usize; if k != 0 { self.decoded.page(k - 1).fill(EMPTY); } }
    pub(crate) fn drop_all_records(&mut self) {
        let d = &mut self.decoded;
        for k in 0..PAGES { if d.host[k] != 0 { d.of[d.host[k] as usize >> 12] = 0; d.host[k] = 0; d.page(k).fill(EMPTY); } }
        d.next = 0; self.jumps.fill(crate::Jump::EMPTY);
    }
    /// For the JIT: which words of host page `host` were reached, and which were entered from outside the page.
    pub(crate) fn reached_words(&self, host: usize, seen: &mut [bool; 1024], entry: &mut [bool; 1024]) {
        let k = self.decoded.of[host >> 12] as usize; if k == 0 { return; }
        for (o, r) in self.decoded.recs[(k - 1) << 10..k << 10].iter().enumerate() {
            if r.op & 0x7F != P_NEW { seen[o] = true; if r.op & ENTERED != 0 { entry[o] = true; } }
        }
    }
    /// Decodes word `i` of the page at the PC, and says whether the record was kept. None: the run loop has to look at this PC first (idle PC, breakpoint).
    #[inline(never)]
    fn new_record(&mut self, k: usize, i: usize, first: bool) -> Option<(R, bool)> {
        #[cfg(feature = "prof")] crate::prof::ev(1);
        let at = self.pc & !0xFFF | (i as u64) << 2; let here = Some(at) == self.idle_pc || at == self.bp;
        if here && !first { return None; }
        let d = &mut self.decoded;
        let w = unsafe { std::ptr::read_unaligned((d.host[k] as usize + 4 * i) as *const u32) };
        let r = record(w, &mut d.masks, &mut d.mask_of);
        if !here { let p = &mut d.recs[k << 10 | i]; *p = R { op: r.op | p.op & ENTERED, ..r }; }
        Some((r, !here))
    }

    /// Runs code of the page at the PC from page of records `k`, at most `room` (> 0) instructions, until it leaves the page.
    /// `short`: only up to the next branch. `live`: interrupts are on, so a record that raises one ends the run.
    /// Returns the instructions executed, why it ended, and how many branches were taken inside the page.
    #[inline(never)]
    pub(crate) fn run_page<H: Host>(&mut self, h: &mut H, k: usize, room: u64, short: bool, live: bool) -> (u64, End, u32) {
        let page = self.pc & !0xFFF;
        if self.pc & 3 != 0 { return (0, End::Slow, 0); }
        // SAFETY: records never move, and only the slow paths below change them, always whole; i < 1024 at every access.
        let recs = unsafe { self.decoded.recs.as_mut_ptr().add(k << 10) };
        let mut i = (self.pc & 0xFFF) as i32 >> 2;
        unsafe { if i == 0 || (*recs.add(i as usize - 1)).op & 0x7F != P_SLOW { (*recs.add(i as usize)).op |= ENTERED; } }
        let room = room.min(1 << 20) as u32; let ic0 = self.icount; let cep = self.code_epoch;
        let (daif0, fat0) = (self.daif, self.fire_at_vt.to_bits());
        let mut left = room;
        let most = if short { 1 } else { 256 }; self.page_hits = most;
        // SAFETY (r!, w!): register slots are at most 33 by construction.
        macro_rules! r { ($i:expr) => { unsafe { *self.r.get_unchecked($i as usize) } } }
        macro_rules! w { ($i:expr, $v:expr) => { { let v: u64 = $v; unsafe { *self.r.get_unchecked_mut($i as usize) = v; } } } }
        macro_rules! wm { ($sf:expr) => { u64::MAX >> ((!($sf as u32) & 1) << 5) } }
        // The loop keeps only `i` and `left`: a value needed across a call would be written to the stack at every instruction, so the
        // handlers call nothing. They give the next word's index; what they cannot do goes through one of the T_ codes to the end of the loop.
        let end = 'run: loop {
            if left == 0 { self.pc = page + 4 * i as u64; break End::Go; }
            let x = unsafe { *recs.add(i as usize) };
            #[cfg(feature = "prof")] crate::prof::hit(0, 0);
            let t: i32 = 'op: {
            // a branch: to word i + $d of this page
            macro_rules! jump { ($d:expr) => { {
                let t = i.wrapping_add($d);
                if t as u32 >= 1024 { self.pc = page.wrapping_add((t as i64 * 4) as u64); break 'op T_LEFT; }
                self.page_hits -= 1; if self.page_hits == 0 { self.pc = page + 4 * t as u64; break 'op T_LEFT; }
                break 'op t;
            } } }
            macro_rules! far { ($t:expr) => { { let t: u64 = $t; if t & !0xFFF == page && t & 3 == 0 { jump!(((t & 0xFFF) as i32 >> 2) - i); } self.pc = t; break 'op T_LEFT; } } }
            macro_rules! next { () => { page + 4 * i as u64 + 4 } }
            macro_rules! load { ($addr:expr, $size:expr) => { {
                let (a, s): (u64, u32) = ($addr, $size); let e = unsafe { *self.vrc.get_unchecked(crate::vslot(a)) };
                // the entry of the first byte's page with the last byte's tag: a page-crossing access never hits
                if e.tag != self.vtag(a.wrapping_add(s as u64 - 1)) { break 'op T_EXEC; }
                unsafe { crate::load_n(e.delta.wrapping_add(a as usize) as *const u8, s) }
            } } }
            macro_rules! store { ($addr:expr, $v:expr, $size:expr) => { {
                let (a, v, s): (u64, u64, u32) = ($addr, $v, $size); let e = unsafe { *self.vwc.get_unchecked(crate::vslot(a)) };
                if e.tag != self.vtag(a.wrapping_add(s as u64 - 1)) { break 'op T_EXEC; }
                unsafe { crate::store_n(e.delta.wrapping_add(a as usize) as *mut u8, v, s) }
            } } }
            macro_rules! cond { ($c:expr) => { match self.cond_quick($c) { Some(c) => c, None => break 'op T_FLAGS } } }
            match x.op & 0x7F {
                P_NEW => break 'op T_NEW,
                P_SLOW => break 'op T_SLOW,
                P_ADDI => { let m = wm!(x.c); w!(x.a, (r!(x.b) & m).wrapping_add(x.imm as u64) & m); }
                P_SUBI => { let m = wm!(x.c); w!(x.a, (r!(x.b) & m).wrapping_sub(x.imm as u64) & m); }
                P_ADDSI => { let m = wm!(x.c); let a = r!(x.b) & m; let b = x.imm as u64; self.flags_add(a, b, 32 << (x.c & 1)); w!(x.a, a.wrapping_add(b) & m); }
                P_SUBSI => { let m = wm!(x.c); let a = r!(x.b) & m; let b = x.imm as u64; self.flags_sub(a, b, 32 << (x.c & 1)); w!(x.a, a.wrapping_sub(b) & m); }
                op @ (P_ADDR | P_SUBR | P_ADDSR | P_SUBSR) => {
                    let m = wm!(x.imm); let bits = 32 << (x.imm & 1);
                    let b = if x.imm >> 1 == 0 { r!(x.c) & m } else { shift_reg(r!(x.c), x.imm as u32 >> 1 & 3, x.imm as u32 >> 8, bits) };
                    let a = r!(x.b) & m; let sub = op & 1 != 0;
                    if op >= P_ADDSR { if sub { self.flags_sub(a, b, bits) } else { self.flags_add(a, b, bits) } }
                    w!(x.a, (if sub { a.wrapping_sub(b) } else { a.wrapping_add(b) }) & m);
                }
                P_MOVS => w!(x.a, x.imm as i64 as u64),
                P_MOVU => w!(x.a, x.imm as u32 as u64),
                P_MOVZ => w!(x.a, (x.imm as u64) << (x.c & 63)),
                P_MOVN => w!(x.a, !((x.imm as u64) << (x.c & 63))),
                P_MOVK => { let s = x.c & 63; w!(x.a, (r!(x.b) & !(0xFFFFu64 << s) | (x.imm as u64 & 0xFFFF) << s) & wm!(x.imm >> 16)); }
                P_AND => { let k = unsafe { *self.decoded.masks.get_unchecked(x.imm as usize) }; w!(x.a, r!(x.b) & k & wm!(x.c)); }
                P_ORR => { let k = unsafe { *self.decoded.masks.get_unchecked(x.imm as usize) }; w!(x.a, (r!(x.b) | k) & wm!(x.c)); }
                P_EOR => { let k = unsafe { *self.decoded.masks.get_unchecked(x.imm as usize) }; w!(x.a, (r!(x.b) ^ k) & wm!(x.c)); }
                P_ANDS => { let k = unsafe { *self.decoded.masks.get_unchecked(x.imm as usize) }; let v = r!(x.b) & k & wm!(x.c); self.flags_logic(v, 32 << (x.c & 1)); w!(x.a, v); }
                P_LOGR => {
                    let m = wm!(x.imm); let bits = 32 << (x.imm & 1);
                    let mut b = if x.imm >> 8 == 0 { r!(x.c) } else { shift_reg(r!(x.c), x.imm as u32 >> 1 & 3, x.imm as u32 >> 8, bits) };
                    if x.imm & 0x40 != 0 { b = !b; }
                    let a = r!(x.b); let o = x.imm >> 4 & 3;
                    let v = (match o { 1 => a | b, 2 => a ^ b, _ => a & b }) & m;
                    if o == 3 { self.flags_logic(v, bits); }
                    w!(x.a, v);
                }
                P_MOVX => w!(x.a, r!(x.c)),
                P_MOVW => w!(x.a, r!(x.c) & 0xFFFF_FFFF),
                P_CSEL => {
                    let b = r!(x.c);
                    let v = if cond!(x.imm as u32 >> 4) { r!(x.b) } else { match x.imm >> 1 & 3 { 0 => b, 2 => b.wrapping_add(1), 1 => !b, _ => b.wrapping_neg() } };
                    w!(x.a, v & wm!(x.imm));
                }
                P_MADD => { let p = r!(x.b).wrapping_mul(r!(x.c)); let a = r!(x.imm >> 8); w!(x.a, (if x.imm & 2 != 0 { a.wrapping_sub(p) } else { a.wrapping_add(p) }) & wm!(x.imm)); }
                P_ADR => w!(x.a, (page + 4 * i as u64).wrapping_add(x.imm as i64 as u64)),
                P_ADRP => w!(x.a, page.wrapping_add((x.imm as i64 as u64) << 12)),
                P_NOP => {}
                P_UBFX => w!(x.a, (r!(x.b) & wm!(x.imm)) >> (x.c & 63) & (u64::MAX >> (64 - (x.imm >> 8)))),
                P_SBFX => { let s = 64 - (x.imm >> 8) as u32; w!(x.a, (((r!(x.b) >> (x.c & 63)) << (s & 63)) as i64 >> (s & 63)) as u64 & wm!(x.imm)); }
                P_UBFIZ => w!(x.a, ((r!(x.b) & (u64::MAX >> (64 - (x.imm >> 8)))) << (x.c & 63)) & wm!(x.imm)),
                P_B => jump!(x.imm),
                P_BL => { w!(30u8, next!()); jump!(x.imm) }
                P_BCOND => if cond!(x.c as u32) { jump!(x.imm) },
                P_CBZX => if r!(x.a) == 0 { jump!(x.imm) },
                P_CBNZX => if r!(x.a) != 0 { jump!(x.imm) },
                P_CBZW => if r!(x.a) as u32 == 0 { jump!(x.imm) },
                P_CBNZW => if r!(x.a) as u32 != 0 { jump!(x.imm) },
                P_TBZ => if r!(x.a) >> (x.c & 63) & 1 == 0 { jump!(x.imm) },
                P_TBNZ => if r!(x.a) >> (x.c & 63) & 1 != 0 { jump!(x.imm) },
                P_BR => far!(r!(x.b)),
                P_BLR => { let t = r!(x.b); w!(30u8, next!()); far!(t) }
                P_RETPAC => far!(self.pac_strip(r!(30u8))),
                P_BRPAC => far!(self.pac_strip(r!(x.b))),
                P_BLRPAC => { let t = self.pac_strip(r!(x.b)); w!(30u8, next!()); far!(t) }
                P_LDX => { let v = load!(r!(x.b).wrapping_add(x.imm as i64 as u64), 8); w!(x.a, v); }
                P_LDW => { let v = load!(r!(x.b).wrapping_add(x.imm as i64 as u64), 4); w!(x.a, v); }
                P_STX => store!(r!(x.b).wrapping_add(x.imm as i64 as u64), r!(x.a), 8),
                P_STW => store!(r!(x.b).wrapping_add(x.imm as i64 as u64), r!(x.a), 4),
                op @ (P_LDST | P_LDSTR) => {
                    let base = r!(x.b); let (addr, form, mode, sf);
                    if op == P_LDST {
                        (form, mode, sf) = (x.c as u32, x.c >> 4 & 3, x.c >> 6 & 1);
                        addr = if mode == 1 { base } else { base.wrapping_add(x.imm as i64 as u64) };
                    } else {
                        (form, mode, sf) = (x.imm as u32, 0, (x.imm >> 4 & 1) as u8);
                        let e = r!(x.c); let e = match x.imm >> 5 & 3 { 1 => e & 0xFFFF_FFFF, 2 => e as i32 as i64 as u64, _ => e };
                        addr = base.wrapping_add(e << (x.imm as u32 >> 8));
                    }
                    let size = 1u32 << (form & 3); let opc = form >> 2 & 3;
                    if opc == 0 { store!(addr, r!(x.a), size); }
                    else {
                        let v = load!(addr, size);
                        // opc 2: sign-extended to Xt, 3: to Wt
                        let v = if opc == 1 { v } else { sext(v, size * 8) };
                        w!(x.a, if opc == 2 || (opc == 1 && sf != 0) { v } else { v & 0xFFFF_FFFF });
                    }
                    if mode & 1 != 0 { w!(x.b, base.wrapping_add(x.imm as i64 as u64)); }
                }
                op @ (P_LDP | P_STP) => {
                    let size = x.imm as u32 >> 16 & 0xFF; let mode = x.imm >> 24; let base = r!(x.b);
                    let moved = base.wrapping_add(x.imm as i16 as i64 as u64); let a0 = if mode == 1 { base } else { moved };
                    if op == P_LDP {
                        let (v1, v2) = (load!(a0, size), load!(a0.wrapping_add(size as u64), size));
                        w!(x.a, v1); w!(x.c, v2);
                    } else {
                        let (v1, v2) = (r!(x.a), r!(x.c));
                        store!(a0, v1, size); store!(a0.wrapping_add(size as u64), v2, size);
                    }
                    if mode & 1 != 0 { w!(x.b, moved); }
                }
                _ => break 'op T_EXEC,
            }
            i + 1
            };
            if (t as u32) < 1024 { i = t; left -= 1; continue; }
            let at = page + 4 * i as u64;
            match t {
                T_LEFT => { left -= 1; break End::Go; }
                1024 => { left -= 1; self.pc = at + 4; break End::Go; }
                T_FLAGS => { let f = self.nzcv(); self.set_nzcv(f); continue; }
                T_SLOW => { self.pc = at; break End::Slow; }
                T_NEW => match self.new_record(k, i as usize, left == room) {
                    None => { self.pc = at; break End::Go; }
                    Some((r, true)) if r.op != P_SLOW => continue,
                    Some((r, _)) => if r.op == P_SLOW { self.pc = at; break End::Slow; }
                },
                _ => {}
            }
            // the word at i, by the general decoder
            self.pc = at; self.icount = ic0 + (room - left) as u64; left -= 1;
            match self.exec_at(h, k, i as usize) { Ok(true) => {} Ok(false) => break End::Halt, Err(()) => break End::Fault }
            if self.pc != at + 4 { break End::Stop; }                                       // an exception entry
            if self.status != Status::Ready || self.code_epoch != cep || (live && self.irq_pin) || self.daif != daif0 || self.fire_at_vt.to_bits() != fat0 { break 'run End::Stop; }
            i += 1;
            if i == 1024 { break End::Go; }
        };
        let n = (room - left) as u64;
        self.icount = ic0 + n;
        (n, end, most - self.page_hits)
    }
    /// Runs word `i` of page of records `k`; the PC is on it.
    #[inline(never)]
    fn exec_at<H: Host>(&mut self, h: &mut H, k: usize, i: usize) -> Result<bool, crate::sys::Exc> {
        let w = unsafe { std::ptr::read_unaligned((self.decoded.host[k] as usize + 4 * i) as *const u32) };
        let op = self.decoded.recs[k << 10 | i].op & 0x7F;
        if op == P_CALL { return self.exec_word(h, w); }
        if op == P_VEC && self.vec_fast(w) { self.pc += 4; return Ok(true); }
        #[cfg(feature = "prof")] crate::prof::hit(2, w);
        self.exec_r(h, w)
    }
    /// cond_holds where it takes no call: after a comparison or a logical operation, or with the flags spelled out.
    #[inline(always)]
    fn cond_quick(&self, cond: u32) -> Option<bool> {
        let (a, b) = (self.fa, self.fb);
        let r = match (self.fk, cond >> 1) {
            (_, 7) => return Some(true),
            (1, 0) => a == b, (1, 1) => a >= b, (1, 2) => (a.wrapping_sub(b) as i64) < 0, (1, 3) => ((a ^ b) & (a ^ a.wrapping_sub(b))) >> 63 != 0,
            (1, 4) => a > b, (1, 5) => a as i64 >= b as i64, (1, _) => a as i64 > b as i64,
            (3, 0) => a == 0, (3, 2) => (a as i64) < 0, (3, 5) => a as i64 >= 0, (3, 6) => a as i64 > 0, (3, _) => false,
            (0, 0) => self.zf != 0, (0, 1) => self.cf != 0, (0, 2) => self.nf != 0, (0, 3) => self.vf != 0,
            (0, 4) => self.cf > self.zf, (0, 5) => self.nf == self.vf, (0, _) => self.nf == self.vf && self.zf == 0,
            _ => return None,
        };
        Some(r ^ (cond & 1 != 0))
    }
}
