// Predecoded fast path. Each instruction word is decoded once into a small record `D`
// and kept in a direct-mapped cache keyed by the word itself (decoding is a pure function
// of the word, so no invalidation is ever needed: self-modifying code just fetches a new
// word). The hot integer forms run from the record; everything else (`SLOW`) runs the full
// decoder in lib.rs, so behaviour stays exactly that of exec_r. Every handler below is a
// copy of the matching exec_r arm; the differential fuzzers run through this path.
use crate::{decode_bitmask, sext, sext_imm, shift_reg, wmask, Host, Machine};
use crate::sys::Exc;

pub(crate) const DCACHE: usize = 1 << 15;

#[derive(Clone, Copy)]
pub(crate) struct D { op: u8, a: u8, b: u8, c: u8, e: u8, f: u8, insn: u32, imm: u64 }
pub(crate) const D_EMPTY: D = D { op: SLOW, a: 0, b: 0, c: 0, e: 0, f: 0, insn: u32::MAX, imm: 0 };

const SLOW: u8 = 0;
const ADDI: u8 = 1; const SUBI: u8 = 2; const ADDSI: u8 = 3; const SUBSI: u8 = 4;
const MOVI: u8 = 5; const MOVK: u8 = 6; const LOGI: u8 = 7; const ANDSI: u8 = 8;
const ADDR: u8 = 9; const SUBR: u8 = 10; const ADDSR: u8 = 11; const SUBSR: u8 = 12;
const LOGR: u8 = 13; const MOVR: u8 = 14;
const B: u8 = 15; const BL: u8 = 16; const BCOND: u8 = 17; const CBZ: u8 = 18; const CBNZ: u8 = 19;
const TBZ: u8 = 20; const TBNZ: u8 = 21; const BR: u8 = 22; const BLR: u8 = 23;
const LDST: u8 = 24; const LDP: u8 = 25; const STP: u8 = 26; const CSEL: u8 = 27; const MADD: u8 = 28;
const NOP: u8 = 29; const ADR: u8 = 30; const ADRP: u8 = 31;
// SAFE: no fast handler, runs through exec_r, but cannot touch the state blocks rely on
// (DAIF, EL, MMU, timer, idle): every word outside the system groups (op0 0/10/11).
const SAFE: u8 = 32;
const RETPAC: u8 = 33; const BRPAC: u8 = 34; const BLRPAC: u8 = 35;
// HCALL: runs one of exec_r's arms (lib.rs h_*) directly; `e` selects it.
const HCALL: u8 = 36;
pub(crate) const H_BFM: u8 = 0; pub(crate) const H_EXTR: u8 = 1; pub(crate) const H_LDST: u8 = 2; pub(crate) const H_ADDX: u8 = 3; pub(crate) const H_CCMP: u8 = 4;
pub(crate) const H_PACSTRIP: u8 = 5; pub(crate) const H_DP1: u8 = 6; pub(crate) const H_DP2: u8 = 7; pub(crate) const H_MULL: u8 = 8;
fn hc(e: u8, insn: u32) -> D { let mut x = d(HCALL, insn); x.e = e; x }

#[inline(always)]
fn slot(insn: u32) -> usize { ((insn ^ (insn >> 15)) as usize) & (DCACHE - 1) }

// Register slots (see Machine::r): reads of register 31 are either the zero register (slot
// 31) or SP (32); writes to it either discard (33) or go to SP (32).
const fn rz(i: u8) -> u8 { i }                               // read, 31 = zero register
const fn rsp(i: u8) -> u8 { if i == 31 { 32 } else { i } }   // read or write, 31 = SP
const fn wz(i: u8) -> u8 { if i == 31 { 33 } else { i } }    // write, 31 = discard

fn d(op: u8, insn: u32) -> D { D { op, a: (insn & 31) as u8, b: ((insn >> 5) & 31) as u8, c: ((insn >> 16) & 31) as u8, e: 0, f: (insn >> 31) as u8, insn, imm: 0 } }

/// Decodes the forms the fast path handles; anything else is SLOW. Only words that neither
/// sys_insn nor simd claim are given a fast op (bit 26 clear for loads/stores, no 0xD5xx).
pub(crate) fn decode_pub(insn: u32) -> D { decode(insn) }
pub(crate) fn sext9(v: u32) -> u64 { (((v as i64) << 55) >> 55) as u64 }

fn decode(insn: u32) -> D {
    let x = slots(decode_raw(insn));
    let op0 = (insn >> 25) & 0xF;
    if x.op == SLOW && !(op0 == 0 || op0 == 10 || op0 == 11) { return D { op: SAFE, ..x }; }
    x
}

/// Turns raw register numbers into Machine::r slots, per op (mirrors get/set's is_sp flags).
fn slots(mut x: D) -> D {
    let (a, b, c) = (x.a, x.b, x.c);
    match x.op {
        ADDI | SUBI => { x.a = rsp(a); x.b = rsp(b); }
        ADDSI | SUBSI => { x.a = wz(a); x.b = rsp(b); }
        MOVI | ADR | ADRP => { x.a = wz(a); }
        MOVK => { x.c = rz(a); x.a = wz(a); }
        LOGI => { x.a = rsp(a); x.b = rz(b); }
        ANDSI => { x.a = wz(a); x.b = rz(b); }
        ADDR | SUBR | ADDSR | SUBSR | LOGR | CSEL | MOVR => { x.a = wz(a); x.b = rz(b); x.c = rz(c); }
        MADD => { x.a = wz(a); x.b = rz(b); x.c = rz(c); x.e = rz(x.e); }
        CBZ | CBNZ | TBZ | TBNZ => { x.a = rz(a); }
        BR | BLR | BRPAC | BLRPAC => { x.b = rz(b); }
        LDST => { x.a = if x.e == 0 { rz(a) } else { wz(a) }; x.b = rsp(b); }
        LDP => { x.a = wz(a); x.c = wz(c); x.b = rsp(b); }
        STP => { x.a = rz(a); x.c = rz(c); x.b = rsp(b); }
        _ => {}
    }
    x
}

fn decode_raw(insn: u32) -> D {
    let sf = insn >> 31;
    let bits = if sf != 0 { 64 } else { 32 };
    let op0 = (insn >> 25) & 0xF;
    if op0 == 8 || op0 == 9 {
        if insn & 0x1F00_0000 == 0x1000_0000 {
            let mut x = d(if sf != 0 { ADRP } else { ADR }, insn);
            x.imm = sext_imm(((insn >> 3) & 0x1F_FFFC) | ((insn >> 29) & 3), 21);
            return x;
        }
        match (insn >> 23) & 0x3F {
            0x22 | 0x23 => {
                let op = [ADDI, ADDSI, SUBI, SUBSI][((insn >> 29) & 3) as usize];
                let mut x = d(op, insn);
                x.imm = ((insn >> 10) & 0xFFF) as u64;
                if (insn >> 22) & 1 != 0 { x.imm <<= 12; }
                return x;
            }
            0x24 => {
                let opc = (insn >> 29) & 3;
                let Some(imm) = decode_bitmask((insn >> 22) & 1, (insn >> 16) & 0x3F, (insn >> 10) & 0x3F, bits) else { return d(SLOW, insn) };
                let mut x = d(if opc == 3 { ANDSI } else { LOGI }, insn);
                x.e = opc as u8; x.imm = imm;
                return x;
            }
            0x25 => {
                let opc = (insn >> 29) & 3;
                let hw = ((insn >> 21) & 3) * 16;
                let imm16 = ((insn >> 5) & 0xFFFF) as u64;
                let wm = wmask(bits);
                return match opc {
                    2 => { let mut x = d(MOVI, insn); x.imm = (imm16 << hw) & wm; x }
                    0 => { let mut x = d(MOVI, insn); x.imm = !(imm16 << hw) & wm; x }
                    3 => { let mut x = d(MOVK, insn); x.e = hw as u8; x.imm = imm16; x }
                    _ => d(SLOW, insn),
                };
            }
            0x26 => return hc(H_BFM, insn),
            0x27 => return hc(H_EXTR, insn),
            _ => return d(SLOW, insn),
        }
    }
    if op0 == 10 || op0 == 11 {
        if insn & 0x7C00_0000 == 0x1400_0000 {
            let mut x = d(if sf != 0 { BL } else { B }, insn);
            x.imm = sext_imm(insn & 0x3FF_FFFF, 26) << 2;
            return x;
        }
        if insn & 0xFF00_0010 == 0x5400_0000 {
            let mut x = d(BCOND, insn);
            x.e = (insn & 0xF) as u8; x.imm = sext_imm((insn >> 5) & 0x7FFFF, 19) << 2;
            return x;
        }
        if insn & 0x7E00_0000 == 0x3400_0000 {
            let mut x = d(if (insn >> 24) & 1 != 0 { CBNZ } else { CBZ }, insn);
            x.imm = sext_imm((insn >> 5) & 0x7FFFF, 19) << 2;
            return x;
        }
        if insn & 0x7E00_0000 == 0x3600_0000 {
            let mut x = d(if (insn >> 24) & 1 != 0 { TBNZ } else { TBZ }, insn);
            x.e = (((insn >> 31) << 5) | ((insn >> 19) & 0x1F)) as u8;
            x.imm = sext_imm((insn >> 5) & 0x3FFF, 14) << 2;
            return x;
        }
        if insn & 0xFFFF_FC1F == 0xD61F_0000 || insn & 0xFFFF_FC1F == 0xD65F_0000 { return d(BR, insn); }
        if insn & 0xFFFF_FC1F == 0xD63F_0000 { return d(BLR, insn); }
        if insn == 0xD65F_0BFF || insn == 0xD65F_0FFF { return d(RETPAC, insn); }      // RETAA / RETAB
        let top = insn & 0xFFFF_0000;
        if (top == 0xD71F_0000 || top == 0xD73F_0000) && (insn >> 11) & 1 == 1 {        // BRAA/BRAB/BLRAA/BLRAB
            return d(if top == 0xD73F_0000 { BLRPAC } else { BRPAC }, insn);
        }
        // HINT space except WFI and XPACLRI-style x17 strips, and barriers: no-ops in sys_insn.
        if insn & 0xFFFF_F000 == 0xD503_2000 && (insn >> 5) & 0x7F != 3 && insn != 0xD503_219F && insn != 0xD503_21DF { return d(NOP, insn); }
        if insn & 0xFFF0_F000 == 0xD503_3000 { return d(NOP, insn); }
        return d(SLOW, insn);
    }
    if op0 & 5 == 4 {
        if (insn >> 26) & 1 != 0 { return d(SLOW, insn); }       // SIMD&FP forms: simd.rs
        if insn & 0x7A00_0000 == 0x2800_0000 {                    // LDP/STP (not LDPSW: opc 1)
            let opc = (insn >> 30) & 3;
            let mode = (insn >> 23) & 7;
            if !(opc == 0 || opc == 2) || !matches!(mode, 0 | 1 | 2 | 3) { return d(SLOW, insn); }
            let size: u64 = if opc == 2 { 8 } else { 4 };
            let mut x = d(if (insn >> 22) & 1 != 0 { LDP } else { STP }, insn);
            x.c = ((insn >> 10) & 31) as u8;
            x.e = size as u8;
            x.f = mode as u8;                                      // 1 post, 3 pre, else offset
            x.imm = sext_imm((insn >> 15) & 0x7F, 7).wrapping_mul(size);
            return x;
        }
        let unsigned_off = insn & 0x3B00_0000 == 0x3900_0000;
        if insn & 0x3B20_0C00 == 0x3820_0800 { return hc(H_LDST, insn); }   // register offset
        if unsigned_off || (insn & 0x3B00_0000 == 0x3800_0000 && (insn >> 21) & 1 == 0) {
            let size = (insn >> 30) & 3;
            let opc = (insn >> 22) & 3;
            let bytes = 1u32 << size;
            if unsigned_off && size == 3 && opc == 3 { return d(NOP, insn); }   // PRFM
            let mut x = d(LDST, insn);
            x.c = bytes as u8;
            x.e = opc as u8;
            if unsigned_off { x.f = 0; x.imm = (((insn >> 10) & 0xFFF) * bytes) as u64; }
            else {
                let m = (insn >> 10) & 3;
                if m == 2 { return d(SLOW, insn); }
                x.f = m as u8;                                     // 0 unscaled, 1 post, 3 pre
                x.imm = sext_imm((insn >> 12) & 0x1FF, 9);
            }
            x.f |= (sf as u8) << 4;
            return x;
        }
        return d(SLOW, insn);
    }
    if op0 & 7 == 5 {
        if insn & 0x1F20_0000 == 0x0B00_0000 {
            let sht = (insn >> 22) & 3;
            if sht == 3 { return d(SLOW, insn); }
            let op = [ADDR, ADDSR, SUBR, SUBSR][((insn >> 29) & 3) as usize];
            let mut x = d(op, insn);
            x.e = sht as u8; x.imm = ((insn >> 10) & 0x3F) as u64;
            return x;
        }
        if insn & 0x1F00_0000 == 0x0A00_0000 {
            let opc = (insn >> 29) & 3;
            let sht = (insn >> 22) & 3;
            let inv = (insn >> 21) & 1;
            let amt = (insn >> 10) & 0x3F;
            if opc == 1 && inv == 0 && amt == 0 && (insn >> 5) & 31 == 31 { return d(MOVR, insn); }  // MOV Rd, Rm
            let mut x = d(LOGR, insn);
            x.e = (opc | (inv << 2) | (sht << 4)) as u8; x.imm = amt as u64;
            return x;
        }
        if insn & 0x1FE0_0000 == 0x1A80_0000 {
            let op = (insn >> 30) & 1;
            let op2 = (insn >> 10) & 3;
            if op2 > 1 { return d(SLOW, insn); }
            let mut x = d(CSEL, insn);
            x.e = ((insn >> 12) & 0xF) as u8; x.imm = (op | (op2 << 1)) as u64;
            return x;
        }
        if insn & 0x1FE0_0000 == 0x0B20_0000 { return hc(H_ADDX, insn); }
        if insn & 0x3FE0_0000 == 0x3A40_0000 { return hc(H_CCMP, insn); }
        if insn & 0xFFFF_0000 == 0xDAC1_0000 { return hc(H_PACSTRIP, insn); }
        if insn & 0x5FE0_0000 == 0x5AC0_0000 { return hc(H_DP1, insn); }
        if insn & 0x1FE0_0000 == 0x1AC0_0000 && (insn >> 30) & 1 == 0 && insn & 0xFFE0_FC00 != 0x9AC0_3000 { return hc(H_DP2, insn); }
        if insn >> 31 == 1 && matches!(insn & 0x1FE0_0000, 0x1B20_0000 | 0x1B40_0000 | 0x1BA0_0000 | 0x1BC0_0000) { return hc(H_MULL, insn); }
        if insn & 0x1FE0_0000 == 0x1B00_0000 {
            let mut x = d(MADD, insn);
            x.e = ((insn >> 10) & 31) as u8; x.imm = ((insn >> 15) & 1) as u64;
            return x;
        }
    }
    d(SLOW, insn)
}

impl Machine {
    /// Executes `insn` (fetched at the current PC) through the predecoded cache.
    #[inline(always)]
    pub(crate) fn exec_d<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<bool, Exc> {
        let s = slot(insn);
        let mut x = self.dcache[s];
        if x.insn != insn { x = decode(insn); self.dcache[s] = x; }
        #[cfg(feature = "prof")] crate::prof::hit(if x.op == SLOW || x.op == SAFE { 2 } else { 1 }, insn);
        if x.op == SLOW || x.op == SAFE { return self.exec_r(h, insn); }
        self.exec_op(h, &x)
    }

    #[inline(always)]
    fn exec_op<H: Host>(&mut self, h: &mut H, x: &D) -> Result<bool, Exc> {
        if x.f & 1 != 0 { self.exec_op_w::<H, true>(h, x) } else { self.exec_op_w::<H, false>(h, x) }
    }

    /// Runs one fast-path record (never SLOW).
    #[inline(always)]
    fn exec_op_w<H: Host, const W64: bool>(&mut self, h: &mut H, x: &D) -> Result<bool, Exc> {
        self.icount += 1;
        let pc = self.pc;
        let next = pc.wrapping_add(4);
        let (rd, rn, rm) = (x.a as u32, x.b as u32, x.c as u32);
        let bits: u32 = if W64 { 64 } else { 32 };
        let wm = wmask(bits);
        match x.op {
            ADDI => { let a = self.r[rn as usize] & wm; self.r[rd as usize] = a.wrapping_add(x.imm) & wm; }
            SUBI => { let a = self.r[rn as usize] & wm; self.r[rd as usize] = a.wrapping_sub(x.imm) & wm; }
            ADDSI => {
                let a = self.r[rn as usize] & wm; let r = a.wrapping_add(x.imm);
                self.flags_add(a, x.imm, r, bits);
                if rd != 31 { self.r[rd as usize] = r & wm; }
            }
            SUBSI => {
                let a = self.r[rn as usize] & wm; let r = a.wrapping_sub(x.imm);
                self.flags_sub(a, x.imm, r, bits);
                if rd != 31 { self.r[rd as usize] = r & wm; }
            }
            MOVI => self.r[rd as usize] = x.imm,
            MOVK => {
                let hw = x.e as u32;
                let r = (self.r[x.c as usize] & !(0xFFFFu64 << hw)) | (x.imm << hw);
                self.r[rd as usize] = r & wm;
            }
            LOGI => {
                let a = self.r[rn as usize] & wm;
                let r = (match x.e { 1 => a | x.imm, 2 => a ^ x.imm, _ => a & x.imm }) & wm;
                self.r[rd as usize] = r;
            }
            ANDSI => {
                let r = self.r[rn as usize] & wm & x.imm & wm;
                self.flags_logic(r, bits);
                if rd != 31 { self.r[rd as usize] = r; }
            }
            ADDR | SUBR | ADDSR | SUBSR => {
                let b = shift_reg(self.r[rm as usize], x.e as u32, x.imm as u32, bits);
                let a = self.r[rn as usize] & wm;
                let sub = x.op == SUBR || x.op == SUBSR;
                let r = if sub { a.wrapping_sub(b) } else { a.wrapping_add(b) };
                if x.op == ADDSR || x.op == SUBSR {
                    if sub { self.flags_sub(a, b, r, bits) } else { self.flags_add(a, b, r, bits) }
                    if rd != 31 { self.r[rd as usize] = r & wm; }
                } else { self.r[rd as usize] = r & wm; }
            }
            MOVR => { let v = shift_reg(self.r[rm as usize], 0, 0, bits); self.r[rd as usize] = v & wm; }
            LOGR => {
                let opc = x.e & 3;
                let mut b = shift_reg(self.r[rm as usize], (x.e >> 4) as u32, x.imm as u32, bits);
                if x.e & 4 != 0 { b = !b & wm; }
                let a = self.r[rn as usize] & wm;
                let r = (match opc { 1 => a | b, 2 => a ^ b, _ => a & b }) & wm;
                if opc == 3 { self.flags_logic(r, bits); if rd != 31 { self.r[rd as usize] = r; } }
                else { self.r[rd as usize] = r; }
            }
            ADR => { self.r[rd as usize] = pc.wrapping_add(x.imm); }
            ADRP => { self.r[rd as usize] = (pc & !0xFFF).wrapping_add(x.imm << 12); }
            B => { self.pc = pc.wrapping_add(x.imm); return Ok(true); }
            BL => { self.r[30] = next; self.pc = pc.wrapping_add(x.imm); return Ok(true); }
            BCOND => { self.pc = if self.cond_holds(x.e as u32) { pc.wrapping_add(x.imm) } else { next }; return Ok(true); }
            CBZ | CBNZ => {
                let isz = self.r[rd as usize] & wm == 0;
                let take = if x.op == CBNZ { !isz } else { isz };
                self.pc = if take { pc.wrapping_add(x.imm) } else { next }; return Ok(true);
            }
            TBZ | TBNZ => {
                let bit = (self.r[rd as usize] >> x.e) & 1;
                let take = if x.op == TBNZ { bit == 1 } else { bit == 0 };
                self.pc = if take { pc.wrapping_add(x.imm) } else { next }; return Ok(true);
            }
            BR => { self.pc = self.r[rn as usize]; return Ok(true); }
            BLR => { let t = self.r[rn as usize]; self.r[30] = next; self.pc = t; return Ok(true); }
            RETPAC => { self.pc = self.pac_strip(self.r[30]); return Ok(true); }
            HCALL => return match x.e {
                H_BFM => self.h_bfm(h, x.insn), H_EXTR => self.h_extr(h, x.insn), H_LDST => self.h_ldst(h, x.insn),
                H_ADDX => self.h_addx(h, x.insn), H_CCMP => self.h_ccmp(h, x.insn), H_PACSTRIP => self.h_pacstrip(h, x.insn),
                H_DP1 => self.h_dp1(h, x.insn), H_DP2 => self.h_dp2(h, x.insn), _ => self.h_mull(h, x.insn),
            },
            BRPAC => { self.pc = self.pac_strip(self.r[rn as usize]); return Ok(true); }
            BLRPAC => { let t = self.pac_strip(self.r[rn as usize]); self.r[30] = next; self.pc = t; return Ok(true); }
            LDST => {
                let bytes = x.c as u32;
                let opc = x.e;
                let mode = x.f & 15;
                let sf = x.f >> 4;
                let wm = wmask(if sf != 0 { 64 } else { 32 });
                let base = self.r[rn as usize];
                let (addr, wb) = match mode {
                    1 => (base, Some(base.wrapping_add(x.imm))),
                    3 => { let a = base.wrapping_add(x.imm); (a, Some(a)) }
                    _ => (base.wrapping_add(x.imm), None),
                };
                if opc == 0 {
                    let v = self.r[rd as usize];
                    self.write_mem(h, addr, v, bytes)?;
                } else {
                    let raw = self.read_mem(h, addr, bytes)?;
                    let val = match opc { 1 => raw, 2 => sext(raw, bytes * 8), _ => sext(raw, bytes * 8) & 0xFFFF_FFFF };   // opc 2: Xt, 3: Wt
                    self.r[rd as usize] = if sf != 0 || opc == 2 { val } else { val & 0xFFFF_FFFF };
                }
                if let Some(w) = wb { self.r[rn as usize] = w; }
            }
            LDP | STP => {
                let size = x.e as u32;
                let base = self.r[rn as usize];
                let addr = base.wrapping_add(x.imm);
                let (is_pre, is_post) = (x.f == 3, x.f == 1);
                let a0 = if is_post { base } else { addr };
                if x.op == LDP {
                    let v1 = self.read_mem(h, a0, size)?;
                    self.r[rd as usize] = v1;
                    let v2 = self.read_mem(h, a0.wrapping_add(size as u64), size)?;
                    self.r[rm as usize] = v2;
                } else {
                    let v1 = self.r[rd as usize];
                    let v2 = self.r[rm as usize];
                    self.write_mem(h, a0, v1, size)?;
                    self.write_mem(h, a0.wrapping_add(size as u64), v2, size)?;
                }
                if is_pre || is_post { self.r[rn as usize] = addr; }
            }
            CSEL => {
                let a = self.r[rn as usize] & wm;
                let b = self.r[rm as usize] & wm;
                let r = if self.cond_holds(x.e as u32) { a } else {
                    match x.imm { 0 => b, 2 => b.wrapping_add(1), 1 => !b, _ => b.wrapping_neg() }
                };
                self.r[rd as usize] = r & wm;
            }
            MADD => {
                let prod = (self.r[rn as usize] & wm).wrapping_mul(self.r[rm as usize] & wm);
                let acc = self.r[x.e as usize] & wm;
                self.r[rd as usize] = (if x.imm != 0 { acc.wrapping_sub(prod) } else { acc.wrapping_add(prod) }) & wm;
            }
            _ => {}   // NOP (PRFM)
        }
        self.pc = next;
        Ok(true)
    }
}

// ---------------- basic blocks ----------------
// A block is a straight run of fast-path records starting at one PC, ending at a branch,
// the end of the page, the idle PC, or the first SLOW word. It is keyed like the fetch
// cache (VA page tag + mem_epoch) plus the idle PC it was built under.
// Pages blocks are built from are code pages: writes to them bypass the write cache and
// bump code_epoch (see Machine::note_write), which retires every block; a block checks the
// epoch after each record that may store, so a rewritten instruction is never run stale.
/// Spin fast-forward cycle state (see run_block).
#[derive(Clone, Copy)]
pub(crate) struct Spin { pub pc: u64, pub prev: u64, pub ic: u64, pub side: u64, pub idle: u64, pub tries: u32, pub stale: u32, pub r: [u64; 34], pub f: [u8; 4] }
pub(crate) const SPIN_NONE: Spin = Spin { pc: u64::MAX, prev: u64::MAX, ic: 0, side: 0, idle: 0, tries: 0, stale: 0, r: [0; 34], f: [0; 4] };
pub(crate) const BLKN: usize = 16384;
pub(crate) const BLKMAX: usize = 16;

pub(crate) struct Blk { pub pc: u64, pub tag: u64, pub ep: u32, pub idle: Option<u64>, pub cep: u32, pub len: u32, pub ptr: *mut u8, pub pure: bool, pub ds: [D; BLKMAX] }
impl Blk { pub(crate) fn empty() -> Blk { Blk { pc: u64::MAX, tag: u64::MAX, ep: 0, idle: None, cep: 0, len: 0, ptr: std::ptr::null_mut(), pure: false, ds: [D_EMPTY; BLKMAX] } } }

#[inline(always)]
fn bslot(pc: u64) -> usize { ((pc >> 2) ^ (pc >> 14)) as usize & (BLKN - 1) }
#[inline(always)]
fn may_store(x: &D) -> bool { matches!(x.op, STP | HCALL | SAFE) || (x.op == LDST && x.e == 0) }
#[inline(always)]
fn is_plain(op: u8) -> bool { op != SLOW && op < LDST || (CSEL..=ADRP).contains(&op) || (RETPAC..=BLRPAC).contains(&op) }
#[inline(always)]
fn is_branch(op: u8) -> bool { (B..=BLR).contains(&op) || (RETPAC..=BLRPAC).contains(&op) }

impl Machine {
    /// The block at the current PC, building it if the fetch cache knows its page.
    #[inline(always)]
    fn block_at(&mut self) -> Option<*mut Blk> {
        let pc = self.pc;
        let tag = self.vtag(pc);
        let s = bslot(pc);
        let b = &self.blocks[s];
        if b.pc == pc && b.tag == tag && b.ep == self.mem_epoch && b.idle == self.idle_pc && b.cep == self.code_epoch {
            return if b.len == 0 { None } else { Some(unsafe { self.blocks.as_mut_ptr().add(s) }) };
        }
        // Built under an older memory epoch (TLB flush, address-space switch): the decoded words depend only on
        // the host page they came from (code-page writes are tracked by code_epoch), so if the PC still maps to
        // that same page the block is still exact. Re-key it instead of rebuilding.
        if b.pc == pc && b.tag == tag && b.idle == self.idle_pc && b.cep == self.code_epoch && b.len > 0 {
            if let Some(p) = self.fetch_ptr(pc) {
                if p == b.ptr { self.blocks[s].ep = self.mem_epoch; return Some(unsafe { self.blocks.as_mut_ptr().add(s) }); }
            }
        }
        self.build_block(s, tag)
    }
    #[inline(never)]
    fn build_block(&mut self, s: usize, tag: u64) -> Option<*mut Blk> {
        #[cfg(feature = "prof")] crate::prof::ev(1);
        let pc = self.pc;
        if pc & 3 != 0 { return None; }
        let ptr = self.fetch_ptr(pc)?;                      // page must already be in the fetch cache
        let mut b = std::mem::replace(&mut self.blocks[s], Blk::empty());
        b.pc = pc; b.tag = tag; b.ep = self.mem_epoch; b.idle = self.idle_pc; b.cep = self.code_epoch; b.ptr = ptr; b.len = 0;
        let mut a = pc;
        while (b.len as usize) < BLKMAX {
            if b.len > 0 && (a & 0xFFF == 0 || Some(a) == self.idle_pc || a == self.bp) { break; }
            let w = unsafe { crate::load_n(ptr.add((a & 0xFFF) as usize), 4) } as u32;
            let x = decode(w);
            if x.op == SLOW { break; }    // SAFE words stay in the block
            b.ds[b.len as usize] = x;
            b.len += 1;
            if is_branch(x.op) { break; }
            a = a.wrapping_add(4);
        }
        // Pure: only plain records and loads (no stores, system words or helpers).
        b.pure = b.ds[..b.len as usize].iter().all(|x| is_plain(x.op) || x.op == LDP || (x.op == LDST && x.e != 0));
        self.blocks[s] = b;
        self.mark_code_page(ptr);
        if self.blocks[s].len == 0 { None } else { Some(unsafe { self.blocks.as_mut_ptr().add(s) }) }
    }

    /// Runs block `b` (its first record is at the current PC, whose run-loop checks are done).
    /// Returns (instructions executed, keep running).
    #[inline(always)]
    pub(crate) fn run_block<H: Host>(&mut self, h: &mut H, budget: u64) -> Option<(u64, bool)> {
        // icount at which a timer FIQ could become due: stop before reaching it.
        let lim = if self.daif & 0x40 != 0 || self.fire_at_vt == f64::INFINITY { u64::MAX } else { self.fiq_icount_limit() };
        let irq_live = self.daif & 0x80 == 0;
        let checks = lim != u64::MAX || irq_live;
        let (daif0, fat0) = (self.daif, self.fire_at_vt.to_bits());
        #[cfg(feature = "prof")] if checks { crate::prof::ev(6); }
        let mut n = 0u64;
        self.in_step = true;
        // Spin fast-forward: a cycle of pure blocks (e.g. polling a RAM word) that comes back to its head
        // with every register and flag unchanged and no slow memory access is a fixed point: each further
        // iteration is identical until something outside the loop acts, which only happens at a run-loop
        // check (timer limit, IRQ, budget). Whole iterations are skipped by adding their instruction count,
        // landing in exactly the state stepping them would reach.
        // The cycle state lives in Machine::spin so a loop through the idle PC (which returns to the run loop
        // each pass) is caught too; the run loop's own checks are part of the cycle and the idle skip is compared.
        loop {
            // Compiled page (jit.rs) first: runs as far as it can; k == 0 means it could not even start.
            // Only when no page covers the PC is an interpreter block looked up (or built).
            if self.jit_on && !(irq_live && self.irq_pin) {
                let jb = (budget - n).min(lim.saturating_sub(self.icount)).min(u32::MAX as u64) as u32;
                if jb > 0 {
                    if let Some(f) = self.region_for(h) {
                        #[cfg(feature = "prof")] crate::prof::ev(10);
                        let k = crate::jit::call(f, self as *mut Machine, jb) as u64;
                        #[cfg(feature = "prof")] unsafe { crate::prof::EV[11] += k; }
                        if k == 0 { self.region_missed(); }
                        if self.jit_exit != 0 {
                            let keep = self.jit_exit == 2; self.jit_exit = 0; self.in_step = false;
                            return Some((n + k, keep));
                        }
                        if k > 0 {
                            n += k;
                            if n >= budget || self.idle_pc == Some(self.pc) { break; }
                            // A page runs system words (MSR DAIF, timer writes) through jit_safe; the interpreter
                            // always returns to the run loop after one, so stop chaining whenever DAIF or the timer
                            // changed, checks or not.
                            if self.daif != daif0 || self.fire_at_vt.to_bits() != fat0 { break; }
                            if checks && (self.icount >= lim || (irq_live && self.irq_pin)) { break; }
                            continue;
                        }
                    }
                }
            }
            let Some(bp) = self.block_at() else { break };
            #[cfg(feature = "prof")] crate::prof::ev(0);
            let b = unsafe { &*bp };
            if !b.pure { self.spin.pc = u64::MAX; }
            else if b.pc == self.spin.pc {
                let sp = &mut self.spin;
                let f = [self.n, self.z, self.c, self.v];
                #[cfg(feature = "prof")] unsafe { crate::prof::EV[14] += 1; }
                if self.side_n == sp.side && self.idle_skip == sp.idle && self.r == sp.r && f == sp.f && self.icount > sp.ic {
                    let p = self.icount - sp.ic;
                    let room = (budget - n).min(if lim == u64::MAX { u64::MAX } else { lim.saturating_sub(self.icount) });
                    let k = room / p;
                    if k > 0 { #[cfg(feature = "prof")] unsafe { crate::prof::EV[13] += k * p; } self.icount += k * p; n += k * p; }
                    self.spin_snap(b.pc);
                    if n >= budget { break; }
                }
                // A loop with an inner loop reaches its head in several states per cycle: keep the snapshot for
                // a few arrivals before taking a new one.
                else if self.spin.tries >= 8 { self.spin_snap(b.pc); } else { self.spin.tries += 1; self.spin.stale = 0; }
            } else if b.pc <= self.spin.prev {
                // Another loop head (an inner loop, or code that left the old loop): move there only once the
                // current head has not been reached for a while.
                if self.spin.pc == u64::MAX || self.spin.stale >= 64 { self.spin_snap(b.pc); } else { self.spin.stale += 1; }
            }
            self.spin.prev = b.pc;
            let mut len = (b.len as u64).min(budget - n) as usize;
            // Plain records (ALU, branches) run no host code: they move icount by exactly one and cannot
            // change the IRQ pin, status, DAIF or code epoch. So the per-record run-loop checks reduce to
            // a length clamp (stop where icount reaches lim; the first record always runs) plus a full
            // check after each heavy record (memory, SAFE, HCALL).
            if lim != u64::MAX { len = len.min(lim.saturating_sub(self.icount).max(1) as usize); }
            let mut done = 0usize;
            for j in 0..len {
                let x = &b.ds[j];
                if is_plain(x.op) {
                    #[cfg(feature = "prof")] crate::prof::hit(0, x.insn);
                    let _ = self.exec_op(h, x);
                    n += 1;
                    done += 1;
                    continue;
                }
                let pc = self.pc;
                let r = if x.op == SAFE {
                    #[cfg(feature = "prof")] crate::prof::hit(2, x.insn);
                    self.exec_r(h, x.insn)
                } else {
                    #[cfg(feature = "prof")] crate::prof::hit(0, x.insn);
                    self.exec_op(h, x)
                };
                n += 1;
                done += 1;
                match r {
                    Ok(true) => {}
                    Ok(false) => { self.in_step = false; return Some((n, false)); }
                    Err(e) => { self.in_step = false; return Some((n, self.finish_pub(Err(e), pc))); }
                }
                // A trap without an exception (no vector table) ends the run, as in the run loop;
                // a SAFE word that did not fall through (exception entry) ends the block.
                if self.status != crate::Status::Ready || (x.op == SAFE && self.pc != pc.wrapping_add(4)) { done = usize::MAX; break; }
                // A store that reached a code page made every block stale (this one included).
                if may_store(x) && self.code_epoch != b.cep { done = usize::MAX; break; }
                if checks && j + 1 < len && (self.icount >= lim || (irq_live && self.irq_pin)) { break; }
            }
            // Chain straight into the next block only when the run-loop checks it skips are
            // no-ops: no interrupt or timer can be due, and the next PC is not the idle PC.
            if done != b.len as usize || n >= budget || self.idle_pc == Some(self.pc) || self.pc == self.bp { break; }
            // With interrupts live or a timer armed, chain only while the run loop would have nothing to do:
            // no IRQ pending, the timer not due, and the block did not change DAIF or reprogram the timer
            // (either would change irq_live / lim, which are computed once per run_block).
            if checks && (self.icount >= lim || (irq_live && self.irq_pin) || self.daif != daif0 || self.fire_at_vt.to_bits() != fat0) { break; }
            if checks { self.pc_ring[self.pc_ring_idx] = self.pc; self.pc_ring_idx = (self.pc_ring_idx + 1) & 63; }
        }
        self.in_step = false;
        if n == 0 { None } else { Some((n, true)) }
    }

    #[inline(never)]
    fn spin_snap(&mut self, pc: u64) {
        self.spin = Spin { pc, prev: self.spin.prev, ic: self.icount, side: self.side_n, idle: self.idle_skip, tries: 0, stale: 0, r: self.r, f: [self.n, self.z, self.c, self.v] };
    }

    /// Smallest icount c with (c + idle_skip) as f64 >= fire_at_vt (exactly as vt() compares).
    fn fiq_icount_limit(&self) -> u64 {
        let f = self.fire_at_vt;
        let idle = self.idle_skip;
        let mut c = if f <= idle as f64 { 0 } else { (f - idle as f64).ceil().min(u64::MAX as f64) as u64 };
        while c > 0 && ((c - 1).wrapping_add(idle)) as f64 >= f { c -= 1; }
        while (c.wrapping_add(idle) as f64) < f && c < u64::MAX { c += 1; }
        c
    }
}

// ---------------- JIT interface (jit.rs) ----------------
/// What the JIT emits for one record.
pub(crate) enum JitOp {
    AddI(bool, bool), AddR(bool, bool, u32, u32), MovI, MovK(u64), LogI(u32), LogR(u32, bool, u32, u32), MovR,
    Adr(bool), Csel(u32, u64), Madd(bool, u8), Nop, LdSt(u32, u8, u8, bool), Pair(bool, u32, u8), Branch(u8),
    /// Not emitted natively (HCALL records are looked at separately).
    None,
}
impl D {
    pub(crate) fn a(&self) -> u8 { self.a }
    pub(crate) fn b(&self) -> u8 { self.b }
    pub(crate) fn c(&self) -> u8 { self.c }
    pub(crate) fn sf(&self) -> bool { self.f & 1 != 0 }
    pub(crate) fn imm(&self) -> u64 { self.imm }
    pub(crate) fn e_u32(&self) -> u32 { self.e as u32 }
    pub(crate) fn is_nz(&self) -> bool { self.op == CBNZ || self.op == TBNZ }
    pub(crate) fn insn(&self) -> u32 { self.insn }
    /// RETAA/RETAB (0), BRAA/BRAB (1), BLRAA/BLRAB (2).
    pub(crate) fn pac_branch(&self) -> Option<u8> { match self.op { RETPAC => Some(0), BRPAC => Some(1), BLRPAC => Some(2), _ => None } }
    pub(crate) fn hcall(&self) -> Option<u8> { if self.op == HCALL { Some(self.e) } else { None } }
}
#[allow(dead_code)]
pub(crate) fn jit_ok(x: &D) -> bool {
    matches!(x.op, ADDI | SUBI | ADDSI | SUBSI | ADDR | SUBR | ADDSR | SUBSR | MOVI | MOVK | LOGI | ANDSI | LOGR | MOVR
        | ADR | ADRP | CSEL | MADD | NOP | LDST | LDP | STP | B | BL | BCOND | CBZ | CBNZ | TBZ | TBNZ | BR | BLR)
}
pub(crate) fn jit_kind(x: &D) -> JitOp {
    match x.op {
        ADDI => JitOp::AddI(false, false), SUBI => JitOp::AddI(true, false), ADDSI => JitOp::AddI(false, true), SUBSI => JitOp::AddI(true, true),
        ADDR => JitOp::AddR(false, false, x.e as u32, x.imm as u32), SUBR => JitOp::AddR(true, false, x.e as u32, x.imm as u32),
        ADDSR => JitOp::AddR(false, true, x.e as u32, x.imm as u32), SUBSR => JitOp::AddR(true, true, x.e as u32, x.imm as u32),
        MOVI => JitOp::MovI, MOVK => JitOp::MovK(x.e as u64), LOGI => JitOp::LogI(x.e as u32), ANDSI => JitOp::LogI(3),
        LOGR => JitOp::LogR((x.e & 3) as u32, x.e & 4 != 0, (x.e >> 4) as u32, x.imm as u32), MOVR => JitOp::MovR,
        ADR => JitOp::Adr(false), ADRP => JitOp::Adr(true), CSEL => JitOp::Csel(x.e as u32, x.imm), MADD => JitOp::Madd(x.imm != 0, x.e),
        LDST => JitOp::LdSt(x.c as u32, x.e, x.f & 15, x.f >> 4 != 0), LDP => JitOp::Pair(true, x.e as u32, x.f), STP => JitOp::Pair(false, x.e as u32, x.f),
        B => JitOp::Branch(0), BL => JitOp::Branch(1), BCOND => JitOp::Branch(2), CBZ | CBNZ => JitOp::Branch(3), TBZ | TBNZ => JitOp::Branch(4),
        BR => JitOp::Branch(5), BLR => JitOp::Branch(6), NOP => JitOp::Nop,
        _ => JitOp::None,
    }
}
/// Block entries into a page before the page is compiled.
pub(crate) const JIT_THRESHOLD: u32 = 512;
pub(crate) const RN: usize = 8192;
/// A compiled code page. Keyed by the page's fetch tag, the host page it was compiled from (so a
/// remapped VA never runs stale code; TLB flushes alone do not retire it), the code epoch and the
/// idle PC (baked into the code).
#[derive(Clone, Copy)]
pub(crate) struct Region { tag: u64, host: usize, cep: u32, idle: Option<u64>, hits: u32, func: u32, misses: u32, gen: u32 }
pub(crate) const REGION_EMPTY: Region = Region { tag: u64::MAX, host: 0, cep: 0, idle: None, hits: 0, func: 0, misses: 0, gen: 0 };

impl Machine {
    /// A compiled page's fallback for a word it does not emit natively: runs it in the interpreter
    /// (exactly as run_block runs a SAFE record; the page has stored the PC and flushed icount).
    /// Returns 1 if the page may go on with the next word: it fell through, nothing the run loop or
    /// run_block would act on changed (status, DAIF, timer, IRQ pin, memory or code epoch).
    /// Otherwise 0: the page leaves with pc = self.pc, and jit_exit says whether run_block must return.
    pub(crate) fn jit_safe<H: Host>(&mut self, h: &mut H, insn: u32) -> u32 {
        let pc = self.pc;
        let (daif0, fat0, ep0, cep0) = (self.daif, self.fire_at_vt.to_bits(), self.mem_epoch, self.code_epoch);
        match self.exec_r(h, insn) {
            Ok(true) => {}
            Ok(false) => { self.jit_exit = 1; return 0; }
            Err(e) => { self.jit_exit = if self.finish_pub(Err(e), pc) { 2 } else { 1 }; return 0; }
        }
        if self.status != crate::Status::Ready { self.jit_exit = 2; return 0; }
        if self.pc != pc.wrapping_add(4) { self.jit_exit = 2; return 0; }
        if self.daif != daif0 || self.fire_at_vt.to_bits() != fat0 || self.mem_epoch != ep0 || self.code_epoch != cep0
            || (self.irq_pin && self.daif & 0x80 == 0) { return 0; }
        1
    }
    /// The compiled page for the current PC, compiling it once it is hot.
    #[inline(always)]
    fn region_for<H: Host>(&mut self, h: &mut H) -> Option<u32> {
        let pc = self.pc;
        let host = self.fetch_ptr(pc)? as usize;
        let tag = self.vtag(pc);
        let s = (((pc >> 12) ^ (pc >> 22)) as usize) & (RN - 1);
        let r = self.regions[s];
        if r.tag == tag && r.host == host && r.cep == self.code_epoch && r.idle == self.idle_pc {
            if r.func != 0 { return if r.func == u32::MAX { None } else { Some(r.func) }; }
            if r.hits + 1 < JIT_THRESHOLD { self.regions[s].hits += 1; return None; }
            return self.compile_region(h, s, pc, host);
        }
        if r.func != 0 && r.func != u32::MAX { self.jit_free.push(r.func); }
        self.regions[s] = Region { tag, host, cep: self.code_epoch, idle: self.idle_pc, hits: 1, func: 0, misses: 0, gen: 0 };
        None
    }
    /// The compiled page could not start at the current PC (code reached after it was compiled):
    /// after enough of those, retire it so it is recompiled with the code reached by then.
    #[inline(never)]
    fn region_missed(&mut self) {
        let pc = self.pc;
        let s = (((pc >> 12) ^ (pc >> 22)) as usize) & (RN - 1);
        let r = &mut self.regions[s];
        r.misses += 1;
        // Each recompile of the same page needs 4x the misses of the last (a page with many entry points
        // stops being recompiled; its uncompiled entries run in the interpreter's blocks).
        if r.gen < 6 && r.misses >= (16u32 << (2 * r.gen)) && r.func != 0 && r.func != u32::MAX {
            self.jit_free.push(r.func);
            r.func = 0; r.misses = 0; r.hits = JIT_THRESHOLD - 1; r.gen += 1;
        }
    }
    #[inline(never)]
    fn compile_region<H: Host>(&mut self, h: &mut H, s: usize, pc: u64, host: usize) -> Option<u32> {
        self.mark_code_page(host as *mut u8);
        // The instructions of every valid block built in this page: the code reached so far.
        let tag = self.vtag(pc);
        let page = pc & !0xFFF;
        let mut pcs: Vec<u64> = Vec::new();
        for b in self.blocks.iter() {
            if b.tag == tag && b.len > 0 && b.ep == self.mem_epoch && b.cep == self.code_epoch && b.idle == self.idle_pc && b.pc & !0xFFF == page {
                for i in 0..b.len as u64 { pcs.push(b.pc + 4 * i); }
            }
        }
        pcs.sort_unstable(); pcs.dedup();
        if pcs.is_empty() { return None; }
        // A block stops before a SLOW word (system instructions), so those are never listed; the page
        // runs them through jit_safe, so list each one that directly follows a listed word.
        let mut extra = Vec::new();
        for &p in pcs.iter() {
            let q = p.wrapping_add(4);
            if q & !0xFFF != page || pcs.binary_search(&q).is_ok() || Some(q) == self.idle_pc { continue; }
            let w = unsafe { crate::load_n((host as *const u8).add((q & 0xFFF) as usize), 4) } as u32;
            if decode(w).op == SLOW { extra.push(q); }
        }
        if !extra.is_empty() { pcs.extend(extra); pcs.sort_unstable(); pcs.dedup(); }
        let bytes = crate::jit::compile_page(self, page, tag, host as *const u8, self.idle_pc, &pcs);
        let reuse = self.jit_free.pop().unwrap_or(0);
        let idx = h.jit(&bytes, reuse);
        #[cfg(feature = "prof")] crate::prof::ev(12);
        self.regions[s].func = if idx == 0 { u32::MAX } else { idx };
        if idx == 0 { None } else { Some(idx) }
    }
}
