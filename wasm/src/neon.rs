//! AdvSIMD integer, crypto and pairwise groups written from the Arm ARM pseudocode (r148). Runs before `advsimd`, for the encodings it lacked or got
//! wrong; every form iOS's shared cache uses is compared with QEMU by tools/isa_diff (see STAGE5-LOG r148).

use crate::Machine;
use crate::simd::{fget, fput, lane, mask, set_lane, sx, js_max, js_min, round_ne};

fn sat(x: i128, es: u32, signed: bool) -> u128 {
    let (lo, hi) = if signed { (-(1i128 << (es - 1)), (1i128 << (es - 1)) - 1) } else { (0, (1i128 << es) - 1) };
    (x.clamp(lo, hi) as u128) & mask(es)
}
/// SSHL/USHL family: shift by the signed low byte, optionally rounding and saturating.
fn vshl(x: i128, sh: i32, es: u32, signed: bool, round: bool, satur: bool) -> u128 {
    if sh >= 0 {
        if satur { return if x == 0 { 0 } else if sh >= es as i32 { sat(if x < 0 { i128::MIN } else { i128::MAX }, es, signed) } else { sat(x << sh, es, signed) }; }
        return if sh >= es as i32 { 0 } else { ((x << sh) as u128) & mask(es) };
    }
    let r = (-sh) as u32;
    let v = if round { if r > es { 0 } else { (x + (1i128 << (r - 1))) >> r } } else { x >> r.min(127) };
    if satur { sat(v, es, signed) } else { (v as u128) & mask(es) }
}
/// Right shift by an immediate with optional rounding.
#[inline(always)]
fn shr(x: i128, n: u32, round: bool) -> i128 { if round { (x + (1i128 << (n - 1))) >> n } else { x >> n } }
/// FMAXNM / FMINNM: a quiet NaN loses against a number.
pub(crate) fn nm(a: f64, b: f64, max: bool) -> f64 {
    if a.is_nan() && !b.is_nan() { b } else if b.is_nan() && !a.is_nan() { a } else if max { js_max(a, b) } else { js_min(a, b) }
}
/// Round to nearest even, keeping the sign of a zero result.
pub(crate) fn rint(x: f64) -> f64 { let r = round_ne(x); if r == 0.0 { 0f64.copysign(x) } else { r } }
/// Rounded multiply-add at element size `es`. f64 holds an f32/f16 product exactly, so only the final sum rounds; doubles need a real fused operation.
pub(crate) fn fma(es: u32, a: f64, n: f64, m: f64) -> f64 { if es == 64 { n.mul_add(m, a) } else { a + n * m } }

/// The product FRECPS / FRSQRTS use: 0 * infinity counts as 0.
fn prod0(x: f64, y: f64) -> f64 { if (x == 0.0 && y.is_infinite()) || (x.is_infinite() && y == 0.0) { 0.0 } else { x * y } }
fn est_int(a: u32) -> u32 { let a = a * 2 + 1; let b = (1 << 19) / a; (b + 1) / 2 }                    // RecipEstimate
fn rsq_int(mut a: u32) -> u32 {                                                                           // RecipSqrtEstimate
    if a < 256 { a = a * 2 + 1; } else { a = (a >> 1) << 1; a = (a + 1) * 2; }
    let mut b = 512; while a * (b + 1) * (b + 1) < (1 << 28) { b += 1; }
    (b + 1) / 2
}
fn fields(es: u32) -> (u32, i32) { match es { 16 => (10, 15), 32 => (23, 127), _ => (52, 1023) } }
/// FRECPE on raw bits (FPCR default modes).
pub(crate) fn frecpe(b: u128, es: u32) -> u128 {
    let (fb, bias) = fields(es);
    let sign = b & (1 << (es - 1)); let emax = (2 * bias + 1) as u128;
    let mut e = ((b >> fb) & emax) as i32; let mut f = b & mask(fb);
    if e as u128 == emax { return if f != 0 { b | (1 << (fb - 1)) } else { sign }; }
    if e == 0 && f == 0 { return sign | (emax << fb); }
    if e == 0 && f < (1 << (fb - 2)) { return sign | (emax << fb); }                                      // below 2^-(bias+1): overflows to infinity
    if e == 0 { if f >> (fb - 1) == 0 { e = -1; f = (f << 2) & mask(fb); } else { f = (f << 1) & mask(fb); } }
    let est = est_int(256 + (f >> (fb - 8)) as u32);
    let mut re = 2 * bias - 1 - e; let mut rf = ((est & 255) as u128) << (fb - 8);
    if re == 0 { rf = (1 << (fb - 1)) | (rf >> 1); } else if re == -1 { rf = (1 << (fb - 2)) | (rf >> 2); re = 0; }
    sign | ((re as u128) << fb) | rf
}
/// FRSQRTE on raw bits.
pub(crate) fn frsqrte(b: u128, es: u32) -> u128 {
    let (fb, bias) = fields(es);
    let sign = b & (1 << (es - 1)); let emax = (2 * bias + 1) as u128;
    let mut e = ((b >> fb) & emax) as i32; let mut f = b & mask(fb);
    if e as u128 == emax && f != 0 { return b | (1 << (fb - 1)); }
    if e == 0 && f == 0 { return sign | (emax << fb); }
    if sign != 0 { return (emax << fb) | (1 << (fb - 1)); }
    if e as u128 == emax { return 0; }
    if e == 0 { while f >> (fb - 1) == 0 { f <<= 1; e -= 1; } f = (f << 1) & mask(fb); }
    let s = if e & 1 == 0 { 256 + (f >> (fb - 8)) as u32 } else { 128 + (f >> (fb - 7)) as u32 };
    let est = rsq_int(s);
    ((((3 * bias - 1 - e) / 2) as u128) << fb) | (((est & 255) as u128) << (fb - 8))
}
/// Float to integer with 2^fbits scaling, truncating and saturating (FCVTZS/FCVTZU fixed-point).
pub(crate) fn to_fixed(x: f64, fbits: u32, bits: u32, unsigned: bool) -> u128 {
    if x.is_nan() { return 0; }
    let t = (x * 2f64.powi(fbits as i32)).trunc();
    sat(if t >= 1.7e38 { i128::MAX } else if t <= -1.7e38 { i128::MIN } else { t as i128 }, bits, !unsigned)
}
/// Integer to float with one rounding (i128 -> f64 would round before the f32 rounding).
fn int_to_f(x: i128, fbits: u32, es: u32) -> u128 {
    if es == 32 { (((x as f32) * 2f32.powi(-(fbits as i32))).to_bits()) as u128 } else { fput(es, x as f64 * 2f64.powi(-(fbits as i32))) }
}

impl Machine {
    /// True when the instruction was one of this module's and has been executed (the caller advances the pc).
    pub(crate) fn neon(&mut self, insn: u32) -> bool {
        let rd = (insn & 31) as usize;
        let rn = ((insn >> 5) & 31) as usize;
        let rm = ((insn >> 16) & 31) as usize;
        if insn >> 24 == 0xCE { return self.sha3(insn, rd, rn, rm); }
        if insn & 0xBFF8_FC00 == 0x0F00_FC00 {                                                            // FMOV Vd.4H|8H, #imm
            let i8 = (((insn >> 16) & 7) << 5) | ((insn >> 5) & 31);
            let h = ((i8 >> 7) << 15) | (((((i8 >> 6) & 1) ^ 1) * 0x4000) | (((i8 >> 6) & 1) * 0x3000)) | ((i8 & 63) << 6);
            let mut r = 0u128; for i in 0..if (insn >> 30) & 1 != 0 { 8 } else { 4 } { r = set_lane(r, i, 16, h as u128); }
            self.vr[rd] = r; return true;
        }
        if insn & 0xFFFF_FC00 == 0x1E7E_0000 {                                                            // FJCVTZS Wd, Dn: modulo 2^32, Z = exact
            let x = f64::from_bits(self.vr[rn] as u64);
            let t = x.trunc(); let v = if x.is_finite() { (t % 4294967296.0) as i64 as u32 } else { 0 };
            self.n = 0; self.c = 0; self.v = 0; self.z = (x.is_finite() && (v as i32) as f64 == x && !(x == 0.0 && x.is_sign_negative())) as u8;
            self.set(rd as u32, v as u64, false); return true;
        }
        let scalar = insn & 0xDF00_0000 == 0x5E00_0000 || insn & 0xDF00_0000 == 0x5F00_0000;
        if !scalar && insn & 0x9E00_0000 != 0x0E00_0000 { return false; }
        let q = scalar || (insn >> 30) & 1 != 0;
        let uns = (insn >> 29) & 1 != 0;
        let size = (insn >> 22) & 3;
        let width = if q { 128 } else { 64 };
        let (n, m, d) = (self.vr[rn], self.vr[rm], self.vr[rd]);
        let ext = |x: u128, es: u32| if uns { x as i128 } else { sx(x, es) };
        let cut = |r: u128, es: u32| if scalar { r & mask(es) } else if q { r } else { r & mask(64) };
        let b21 = (insn >> 21) & 1; let b10 = (insn >> 10) & 1;
        if insn & 0x0F00_0000 == 0x0E00_0000 {
            if insn & 0x0060_C400 == 0x0040_0400 { return self.fp16_same(insn, rd, n, m, d, uns, width, scalar); }
            if insn & 0x007E_0C00 == 0x0078_0800 { return self.fp16_misc(insn, rd, n, uns, width, scalar); }
            if b21 == 1 && b10 == 1 {                                                                    // three same
                let opc = (insn >> 11) & 31;
                if opc >= 0x18 { return self.fp_pairwise(insn, opc, uns, size, width, scalar, rd, n, m); }
                if opc == 3 {
                    if scalar { return false; }
                    let r = match (uns, size) { (false, 0) => n & m, (false, 1) => n & !m, (false, 2) => n | m, (false, _) => n | !m,
                        (true, 0) => n ^ m, (true, 1) => (n & d) | (m & !d), (true, 2) => (n & m) | (d & !m), (true, _) => (d & m) | (n & !m) };
                    self.vr[rd] = cut(r, 64); return true;
                }
                if opc == 0x13 && uns && size == 0 && !scalar {                                           // PMUL: carry-less, low 8 bits of each product
                    let mut r = 0u128;
                    for i in 0..width / 8 { let (x, y) = (lane(n, i, 8), lane(m, i, 8)); let p = (0..8).fold(0, |a, b| if (y >> b) & 1 != 0 { a ^ (x << b) } else { a }); r = set_lane(r, i, 8, p & 0xFF); }
                    self.vr[rd] = r; return true;
                }
                let es = 8u32 << size;
                if !scalar && es == 64 && !q { return false; }
                let cnt = if scalar { 1 } else { width / es };
                if scalar && matches!(opc, 6 | 7 | 0x10 | 0x11) {                                         // scalar CMGT/CMHI, CMGE/CMHS, ADD/SUB, CMTST/CMEQ
                    if es != 64 { return false; }
                    let (x, y) = (ext(n & mask(64), 64), ext(m & mask(64), 64)); let b = |t: bool| if t { mask(64) } else { 0 };
                    self.vr[rd] = match opc { 6 => b(x > y), 7 => b(x >= y), 0x10 => (if uns { x - y } else { x + y }) as u128 & mask(64),
                        _ => b(if uns { x == y } else { n & m & mask(64) != 0 }) };
                    return true;
                }
                if !matches!(opc, 0 | 1 | 2 | 4 | 5 | 8..=11 | 0x16) { return false; }
                if opc == 0x16 && (size == 0 || size == 3) { return false; }
                let mut r = 0u128;
                for i in 0..cnt {
                    let (xb, yb) = (lane(n, i, es), lane(m, i, es));
                    let (x, y) = (ext(xb, es), ext(yb, es));
                    let v = match opc {
                        0 => ((x + y) >> 1) as u128, 2 => ((x + y + 1) >> 1) as u128, 4 => ((x - y) >> 1) as u128,
                        1 => sat(x + y, es, !uns), 5 => sat(x - y, es, !uns),
                        8..=11 => vshl(x, yb as u8 as i8 as i32, es, !uns, opc >= 10, opc & 1 != 0),
                        _ => { let (x, y) = (sx(xb, es), sx(yb, es)); let p = 2 * x * y + if uns { 1i128 << (es - 1) } else { 0 }; sat(p >> es, es, true) }
                    };
                    r = set_lane(r, i, es, v & mask(es));
                }
                self.vr[rd] = cut(r, es); return true;
            }
            if b21 == 0 && b10 == 1 && (insn >> 15) & 1 == 1 { return self.three_same_extra(insn, rd, n, m, d, uns, size, width, scalar); }
            if insn & 0x003E_0C00 == 0x0020_0800 { return self.misc2(insn, rd, n, d, uns, size, width, scalar, q); }
            if insn & 0x003E_0C00 == 0x0030_0800 { return self.across(insn, rd, n, uns, size, width, scalar); }
            if scalar && b21 == 1 && insn & 0x0C00 == 0 {                                                // scalar three different: SQDMLAL / SQDMLSL / SQDMULL
                let opc = (insn >> 12) & 15; return self.sqdm_long(opc, uns, size, 1, 0, n, m, d, rd);
            }
            if !scalar && b21 == 1 && insn & 0x0C00 == 0 && matches!((insn >> 12) & 15, 9 | 11 | 13) {
                let es = 8u32 << size; if es > 32 { return false; }
                return self.sqdm_long((insn >> 12) & 15, uns, size, 64 / es, if q { 64 / es } else { 0 }, n, m, d, rd);
            }
            return false;
        }
        // 0x0F: by element (bit 10 = 0) or shift by immediate (bit 10 = 1)
        if b10 == 0 { return self.by_element(insn, rd, n, d, uns, size, width, scalar, q); }
        if (insn >> 23) & 1 != 0 || (insn >> 19) & 15 == 0 { return false; }
        let immh = (insn >> 19) & 15; let imm = (insn >> 16) & 127; let opc = (insn >> 11) & 31;
        let es = 8u32 << (31 - immh.leading_zeros());
        let right = 2 * es - imm; let left = imm - es;
        let round = opc & 1 != 0;
        match opc {
            0 | 2 | 4 | 6 | 8 | 10 | 12 | 14 => {
                if (es == 64 && !q) || (scalar && es != 64 && opc < 12) { return false; }
                if (opc == 8 || opc == 12) && !uns { return false; }
                let cnt = if scalar { 1 } else { width / es };
                let mut r = 0u128;
                for i in 0..cnt {
                    let (b, o) = (lane(n, i, es), lane(d, i, es)); let x = ext(b, es);
                    let v = match opc {
                        0 | 4 => shr(x, right, opc == 4) as u128,
                        2 | 6 => (shr(x, right, opc == 6) as u128).wrapping_add(o),
                        8 => { let k = mask(es) >> right; (b >> right) | (o & !k) }
                        10 => if uns { (b << left) | (o & mask(left)) } else { b << left },
                        12 => sat(sx(b, es) << left, es, false),
                        _ => sat(x << left, es, !uns),
                    };
                    r = set_lane(r, i, es, v & mask(es));
                }
                self.vr[rd] = cut(r, es); true
            }
            0x10 | 0x11 | 0x12 | 0x13 => {                                                               // narrowing: es is the narrow size
                if es == 64 || (scalar && !uns && opc < 0x12) { return false; }
                let cnt = if scalar { 1 } else { 64 / es }; let base = if !scalar && q { cnt } else { 0 };
                let mut r = if base != 0 { d & mask(64) } else { 0 };
                for i in 0..cnt {
                    let b = lane(n, i, es * 2);
                    let v = if opc >= 0x12 { sat(shr(ext(b, es * 2), right, round), es, !uns) }
                        else if uns { sat(shr(sx(b, es * 2), right, round), es, false) } else { shr(b as i128, right, round) as u128 };
                    r = set_lane(r, base + i, es, v & mask(es));
                }
                self.vr[rd] = r; true
            }
            0x14 => {
                if es == 64 || scalar { return false; }
                let cnt = 64 / es; let base = if q { cnt } else { 0 }; let mut r = 0u128;
                for i in 0..cnt { r = set_lane(r, i, es * 2, ((ext(lane(n, base + i, es), es) << left) as u128) & mask(es * 2)); }
                self.vr[rd] = r; true
            }
            0x1C | 0x1F => {
                if es == 8 || (es == 64 && !q) { return false; }
                let cnt = if scalar { 1 } else { width / es }; let mut r = 0u128;
                for i in 0..cnt {
                    let b = lane(n, i, es);
                    r = set_lane(r, i, es, if opc == 0x1C { int_to_f(ext(b, es), right, es) } else { to_fixed(fget(es, b), right, es, uns) });
                }
                self.vr[rd] = cut(r, es); true
            }
            _ => false,
        }
    }

    /// SQDMLAL (9), SQDMLSL (11), SQDMULL (13) over `cnt` lanes from `base`.
    fn sqdm_long(&mut self, opc: u32, uns: bool, size: u32, cnt: u32, base: u32, n: u128, m: u128, d: u128, rd: usize) -> bool {
        if uns || !(size == 1 || size == 2) || !matches!(opc, 9 | 11 | 13) { return false; }
        let es = 8u32 << size; let mut r = 0u128;
        for i in 0..cnt {
            let p = sx(sat(2 * sx(lane(n, base + i, es), es) * sx(lane(m, base + i, es), es), es * 2, true), es * 2);
            let a = sx(lane(d, i, es * 2), es * 2);
            r = set_lane(r, i, es * 2, sat(match opc { 9 => a + p, 11 => a - p, _ => p }, es * 2, true));
        }
        self.vr[rd] = r; true
    }

    fn by_element(&mut self, insn: u32, rd: usize, n: u128, d: u128, uns: bool, size: u32, width: u32, scalar: bool, q: bool) -> bool {
        let opc = (insn >> 12) & 15;
        let (l, mb, h) = ((insn >> 21) & 1, (insn >> 20) & 1, (insn >> 11) & 1);
        // FP: half-precision FMUL/FMLA/FMLS/FMULX and FMULX, FMLAL/FMLSL; the other FP forms stay with simdx
        if (matches!(opc, 1 | 5 | 9) && !(uns && opc != 9)) || (size == 2 && matches!((uns, opc), (false, 0) | (false, 4) | (true, 8) | (true, 12))) {
            if matches!(opc, 1 | 5 | 9) {
                if size == 1 { return false; }
                let (es, idx, reg) = match size { 0 => (16, (h << 2) | (l << 1) | mb, (insn >> 16) & 15), 2 => (32, (h << 1) | l, (insn >> 16) & 31), _ => (64, h, (insn >> 16) & 31) };
                if es == 64 && (l == 1 || !q) { return false; }
                let y = fget(es, lane(self.vr[reg as usize], idx, es));
                let cnt = if scalar { 1 } else { width / es }; let mut r = 0u128;
                for i in 0..cnt {
                    let (x, a) = (fget(es, lane(n, i, es)), fget(es, lane(d, i, es)));
                    r = set_lane(r, i, es, fput(es, match opc { 1 => fma(es, a, x, y), 5 => fma(es, a, -x, y),
                        _ => if uns && ((x == 0.0 && y.is_infinite()) || (x.is_infinite() && y == 0.0)) { 2f64.copysign(x) * 1f64.copysign(y) } else { x * y } }));
                }
                self.vr[rd] = r; return true;
            }
            if scalar { return false; }
            let y = fget(16, lane(self.vr[((insn >> 16) & 15) as usize], (h << 2) | (l << 1) | mb, 16));
            let cnt = width / 32; let base = if uns { cnt } else { 0 }; let neg = opc & 4 != 0; let mut r = 0u128;
            for i in 0..cnt { let x = fget(16, lane(n, base + i, 16)); r = set_lane(r, i, 32, fput(32, fma(32, fget(32, lane(d, i, 32)), if neg { -x } else { x }, y))); }
            self.vr[rd] = r; return true;
        }
        if uns && opc & 9 == 1 && !scalar && (size == 1 || size == 2) {                                  // FCMLA by element
            let rot = (opc >> 1) & 3; let es = 8u32 << size;
            let idx = if size == 1 { (h << 1) | l } else { h };
            let em = self.vr[((insn >> 16) & 31) as usize]; let (mr, mi) = (fget(es, lane(em, 2 * idx, es)), fget(es, lane(em, 2 * idx + 1, es)));
            let mut r = 0u128;
            for p in 0..width / (2 * es) { let (re, im) = fcmla(es, rot, fget(es, lane(d, 2 * p, es)), fget(es, lane(d, 2 * p + 1, es)), fget(es, lane(n, 2 * p, es)), fget(es, lane(n, 2 * p + 1, es)), mr, mi);
                r = set_lane(set_lane(r, 2 * p, es, re), 2 * p + 1, es, im); }
            self.vr[rd] = r; return true;
        }
        if !(size == 1 || size == 2) { return false; }
        let es = 8u32 << size;
        let (idx, reg) = if size == 1 { ((h << 2) | (l << 1) | mb, (insn >> 16) & 15) } else { ((h << 1) | l, (insn >> 16) & 31) };
        let eb = lane(self.vr[reg as usize], idx, es);
        if opc == 14 && size == 2 && !scalar {                                                          // SDOT / UDOT
            let mut r = 0u128;
            for i in 0..width / 32 { let mut s = lane(d, i, 32) as i128;
                for j in 0..4 { let (x, y) = (lane(n, 4 * i + j, 8), lane(eb, j, 8)); s += if uns { (x * y) as i128 } else { sx(x, 8) * sx(y, 8) }; }
                r = set_lane(r, i, 32, s as u128 & mask(32)); }
            self.vr[rd] = r; return true;
        }
        let ext = |x: u128| if uns { x as i128 } else { sx(x, es) };
        match opc {
            2 | 6 | 10 | 3 | 7 | 11 => {
                let sqd = opc & 1 != 0;
                if (scalar && !sqd) || (sqd && uns) { return false; }
                let cnt = if scalar { 1 } else { 64 / es }; let base = if !scalar && q { cnt } else { 0 }; let mut r = 0u128;
                for i in 0..cnt {
                    let x = ext(lane(n, base + i, es)); let a = lane(d, i, es * 2);
                    let v = if sqd { let p = sx(sat(2 * x * ext(eb), es * 2, true), es * 2); let a = sx(a, es * 2); sat(match opc { 3 => a + p, 7 => a - p, _ => p }, es * 2, true) }
                        else { let p = x * ext(eb); (match opc { 2 => a as i128 + p, 6 => a as i128 - p, _ => p }) as u128 & mask(es * 2) };
                    r = set_lane(r, i, es * 2, v);
                }
                self.vr[rd] = r; true
            }
            12 | 13 | 15 => {                                                                            // SQDMULH / SQRDMULH / SQRDMLAH / SQRDMLSH
                if (opc == 12 && uns) || (opc == 15 && !uns) { return false; }
                let cnt = if scalar { 1 } else { width / es }; let mut r = 0u128;
                for i in 0..cnt {
                    let p = 2 * sx(lane(n, i, es), es) * sx(eb, es); let a = sx(lane(d, i, es), es) << es; let rc = 1i128 << (es - 1);
                    r = set_lane(r, i, es, sat((match (opc, uns) { (12, _) => p, (13, false) => p + rc, (13, true) => a + p + rc, _ => a - p + rc }) >> es, es, true));
                }
                self.vr[rd] = r; true
            }
            _ => false,
        }
    }

    fn three_same_extra(&mut self, insn: u32, rd: usize, n: u128, m: u128, d: u128, uns: bool, size: u32, width: u32, scalar: bool) -> bool {
        let opc = (insn >> 11) & 15; let es = 8u32 << size;
        match opc {
            0 | 1 if uns && (size == 1 || size == 2) => {
                let cnt = if scalar { 1 } else { width / es }; let mut r = 0u128;
                for i in 0..cnt {
                    let p = 2 * sx(lane(n, i, es), es) * sx(lane(m, i, es), es); let a = sx(lane(d, i, es), es) << es;
                    r = set_lane(r, i, es, sat((if opc == 0 { a + p } else { a - p } + (1i128 << (es - 1))) >> es, es, true));
                }
                self.vr[rd] = r; true
            }
            2 if size == 2 && !scalar => {
                let mut r = 0u128;
                for i in 0..width / 32 { let mut s = lane(d, i, 32) as i128;
                    for j in 0..4 { let (x, y) = (lane(n, 4 * i + j, 8), lane(m, 4 * i + j, 8)); s += if uns { (x * y) as i128 } else { sx(x, 8) * sx(y, 8) }; }
                    r = set_lane(r, i, 32, s as u128 & mask(32)); }
                self.vr[rd] = r; true
            }
            8..=11 | 12 | 14 if uns && size != 0 && !scalar && (size != 3 || width == 128) => {
                let mut r = 0u128;
                for p in 0..width / (2 * es) {
                    let g = |v: u128, i: u32| fget(es, lane(v, 2 * p + i, es));
                    let (re, im) = if opc < 12 { fcmla(es, opc & 3, g(d, 0), g(d, 1), g(n, 0), g(n, 1), g(m, 0), g(m, 1)) }
                        else if opc == 12 { (fput(es, g(n, 0) - g(m, 1)), fput(es, g(n, 1) + g(m, 0))) } else { (fput(es, g(n, 0) + g(m, 1)), fput(es, g(n, 1) - g(m, 0))) };
                    r = set_lane(set_lane(r, 2 * p, es, re), 2 * p + 1, es, im);
                }
                self.vr[rd] = r; true
            }
            _ => false,
        }
    }

    fn misc2(&mut self, insn: u32, rd: usize, n: u128, d: u128, uns: bool, size: u32, width: u32, scalar: bool, q: bool) -> bool {
        let opc = (insn >> 12) & 31; let es = 8u32 << size;
        let cnt = if scalar { 1 } else { width / es };
        let full = |r: u128| if scalar || q { r } else { r & mask(64) };
        match opc {
            0 | 1 if !scalar => {                                                                        // REV64 / REV32 / REV16: reverse elements in containers
                let c = match (opc, uns) { (0, false) => 64, (0, true) => 32, (1, false) => 16, _ => return false };
                if es >= c { return false; }
                let k = c / es; let mut r = 0u128;
                for i in 0..cnt { r = set_lane(r, (i / k) * k + (k - 1 - i % k), es, lane(n, i, es)); }
                self.vr[rd] = r; true
            }
            3 => {                                                                                       // SUQADD / USQADD
                if !q && es == 64 { return false; }
                let mut r = 0u128;
                for i in 0..cnt {
                    let (x, a) = (lane(n, i, es), lane(d, i, es));
                    r = set_lane(r, i, es, if uns { sat(sx(x, es) + a as i128, es, false) } else { sat(x as i128 + sx(a, es), es, true) });
                }
                self.vr[rd] = r; true
            }
            4 if !scalar && size < 3 => {                                                                // CLS / CLZ
                let mut r = 0u128;
                for i in 0..cnt { let x = lane(n, i, es); let y = if uns { x } else { (x ^ (x >> 1)) & mask(es - 1) };
                    let z = y.leading_zeros() - (128 - es); r = set_lane(r, i, es, (if uns { z } else { z - 1 }) as u128); }
                self.vr[rd] = r; true
            }
            5 if !scalar && ((!uns && size == 0) || (uns && size < 2)) => {                              // CNT / NOT / RBIT
                let mut r = 0u128;
                for i in 0..width / 8 { let x = lane(n, i, 8) as u8; r = set_lane(r, i, 8, (if !uns { x.count_ones() as u8 } else if size == 0 { !x } else { x.reverse_bits() }) as u128); }
                self.vr[rd] = r; true
            }
            7 => {                                                                                       // SQABS / SQNEG
                if !q && es == 64 { return false; }
                let mut r = 0u128;
                for i in 0..cnt { let x = sx(lane(n, i, es), es); r = set_lane(r, i, es, sat(if uns { -x } else { x.abs() }, es, true)); }
                self.vr[rd] = r; true
            }
            0x13 if uns && !scalar && size < 3 => {                                                      // SHLL
                let k = 64 / es; let base = if q { k } else { 0 }; let mut r = 0u128;
                for i in 0..k { r = set_lane(r, i, es * 2, lane(n, base + i, es) << es); }
                self.vr[rd] = r; true
            }
            0x16 if uns && size == 1 => {                                                                // FCVTXN: f64 -> f32, round to odd
                let one = |b: u128| { let x = f64::from_bits(b as u64); let f = x as f32; if x.is_nan() || x.is_infinite() || f as f64 == x { return fput(32, x); }
                    let t = if (f as f64).abs() > x.abs() { f32::from_bits(f.to_bits() - 1) } else { f }; (t.to_bits() | 1) as u128 };
                if scalar { self.vr[rd] = one(lane(n, 0, 64)); } else { let p = one(lane(n, 0, 64)) | (one(lane(n, 1, 64)) << 32); self.vr[rd] = if q { (d & mask(64)) | (p << 64) } else { p }; }
                true
            }
            0x0C | 0x0D | 0x0E if scalar && size >= 2 && !(uns && opc == 0x0E) => {                      // scalar FCM.. against zero
                let es = 32 << (size & 1); let x = fget(es, lane(n, 0, es));
                let t = match (opc, uns) { (0x0C, false) => x > 0.0, (0x0C, true) => x >= 0.0, (0x0D, false) => x == 0.0, (0x0D, true) => x <= 0.0, _ => x < 0.0 };
                self.vr[rd] = if t { mask(es) } else { 0 }; true
            }
            0x1B if scalar && size >= 2 => { let es = 32 << (size & 1); self.vr[rd] = to_fixed(fget(es, lane(n, 0, es)), 0, es, uns); true }   // scalar FCVTZS / FCVTZU
            0x18 | 0x19 if !scalar && (if size < 2 { uns || opc == 0x18 } else { uns && opc == 0x19 }) => {   // FRINTN / FRINTA / FRINTX, FRINTI
                let es = 32 << (size & 1); if es == 64 && !q { return false; }
                let mut r = 0u128;
                for i in 0..width / es { let x = fget(es, lane(n, i, es)); r = set_lane(r, i, es, fput(es, if uns && opc == 0x18 { x.round() } else { rint(x) })); }
                self.vr[rd] = r; true
            }
            0x1C if size == 2 && !scalar => {                                                            // URECPE / URSQRTE
                let mut r = 0u128;
                for i in 0..width / 32 { let x = lane(n, i, 32) as u32;
                    let v = if uns { if x >> 30 == 0 { u32::MAX } else { rsq_int(x >> 23) << 23 } } else if x >> 31 == 0 { u32::MAX } else { est_int(x >> 23) << 23 };
                    r = set_lane(r, i, 32, v as u128); }
                self.vr[rd] = r; true
            }
            0x1D if size >= 2 => {                                                                       // FRECPE / FRSQRTE
                let es = 32 << (size & 1); if es == 64 && !q { return false; }
                let mut r = 0u128;
                for i in 0..if scalar { 1 } else { width / es } { let b = lane(n, i, es); r = set_lane(r, i, es, if uns { frsqrte(b, es) } else { frecpe(b, es) }); }
                self.vr[rd] = full(r); true
            }
            _ => false,
        }
    }

    /// Scalar pairwise FP (FADDP, FMAXP, ...) and across-lanes FMAXV / FMINV / FMAXNMV / FMINNMV.
    fn across(&mut self, insn: u32, rd: usize, n: u128, uns: bool, size: u32, width: u32, scalar: bool) -> bool {
        let opc = (insn >> 12) & 31; let min = size & 2 != 0;
        if !matches!(opc, 0x0C | 0x0D | 0x0F) || (opc == 0x0D && (min || !scalar)) { return false; }
        let es = if !uns { if size & 1 != 0 { return false; } 16 } else { 32 << (size & 1) };
        if !scalar && es == 64 { return false; }
        if !scalar && es == 32 && width == 64 { return false; }
        let f = |a: f64, b: f64| match opc { 0x0D => a + b, 0x0C => nm(a, b, !min), _ => if min { js_min(a, b) } else { js_max(a, b) } };
        let mut v: Vec<f64> = (0..if scalar { 2 } else { width / es }).map(|i| fget(es, lane(n, i, es))).collect();
        while v.len() > 1 { v = v.chunks(2).map(|c| f(c[0], c[1])).collect(); }
        self.vr[rd] = fput(es, v[0]); true
    }

    /// Vector FMAXP / FMINP / FMAXNMP / FMINNMP, fused FMLA / FMLS on doubles, FMAXNM / FMINNM, FMLAL / FMLSL.
    fn fp_pairwise(&mut self, _insn: u32, opc: u32, uns: bool, size: u32, width: u32, scalar: bool, rd: usize, n: u128, m: u128) -> bool {
        if scalar { return false; }
        let min = size & 2 != 0; let es = 32u32 << (size & 1);
        let d = self.vr[rd];
        if (!uns && opc == 0x1D || uns && opc == 0x19) && size & 1 == 0 {
            let cnt = width / 32; let base = if uns { cnt } else { 0 }; let mut r = 0u128;
            for i in 0..cnt { let x = fget(16, lane(n, base + i, 16)); r = set_lane(r, i, 32, fput(32, fma(32, fget(32, lane(d, i, 32)), if min { -x } else { x }, fget(16, lane(m, base + i, 16))))); }
            self.vr[rd] = r; return true;
        }
        if es == 64 && width == 64 { return false; }
        let cnt = width / es; let mut r = 0u128;
        match (uns, opc) {
            (true, 0x18) | (true, 0x1E) => {
                let half = cnt / 2;
                for i in 0..cnt { let s = if i < half { n } else { m }; let j = (i % half) * 2; let (a, b) = (fget(es, lane(s, j, es)), fget(es, lane(s, j + 1, es)));
                    r = set_lane(r, i, es, fput(es, if opc == 0x18 { nm(a, b, !min) } else if min { js_min(a, b) } else { js_max(a, b) })); }
            }
            (false, 0x18) => for i in 0..cnt { r = set_lane(r, i, es, fput(es, nm(fget(es, lane(n, i, es)), fget(es, lane(m, i, es)), !min))); },
            (false, 0x1F) => for i in 0..cnt {                                                            // FRECPS / FRSQRTS, fused
                let (x, y) = (fget(es, lane(n, i, es)), fget(es, lane(m, i, es))); let z = prod0(x, y);
                let v = if z == 0.0 { if min { 1.5 } else { 2.0 } } else if min { fma(es, 3.0, -x, y) / 2.0 } else { fma(es, 2.0, -x, y) };
                r = set_lane(r, i, es, fput(es, v)); },
            (false, 0x19) if es == 64 => for i in 0..cnt { let x = fget(es, lane(n, i, es)); r = set_lane(r, i, es, fput(es, fma(es, fget(es, lane(d, i, es)), if min { -x } else { x }, fget(es, lane(m, i, es))))); },
            _ => return false,
        }
        self.vr[rd] = r; true
    }

    /// Half-precision three same.
    fn fp16_same(&mut self, insn: u32, rd: usize, n: u128, m: u128, d: u128, uns: bool, width: u32, scalar: bool) -> bool {
        let opc = (insn >> 11) & 7; let a = (insn >> 23) & 1; let cnt = if scalar { 1 } else { width / 16 };
        let g = |v: u128, i: u32| fget(16, lane(v, i, 16)); let b = |t: bool| if t { 0xFFFFu128 } else { 0 };
        let pair = uns && !scalar && matches!((a, opc), (0, 2) | (_, 0) | (_, 6));
        let mut r = 0u128;
        for i in 0..cnt {
            let (x, y) = if pair { let h = cnt / 2; let s = if i < h { n } else { m }; let j = (i % h) * 2; (g(s, j), g(s, j + 1)) } else { (g(n, i), g(m, i)) };
            let mulx = |x: f64, y: f64| if (x == 0.0 && y.is_infinite()) || (x.is_infinite() && y == 0.0) { 2f64.copysign(x) * 1f64.copysign(y) } else { x * y };
            let v = match (uns, a, opc) {
                (_, 0, 0) => fput(16, nm(x, y, true)), (_, 1, 0) => fput(16, nm(x, y, false)),
                (false, 0, 1) => fput(16, fma(16, g(d, i), x, y)), (false, 1, 1) => fput(16, fma(16, g(d, i), -x, y)),
                (false, 0, 2) | (true, 0, 2) => fput(16, x + y), (false, 1, 2) => fput(16, x - y), (true, 1, 2) => fput(16, (x - y).abs()),
                (false, 0, 3) => fput(16, mulx(x, y)), (true, 0, 3) => fput(16, x * y),
                (false, 0, 4) => b(x == y), (true, 0, 4) => b(x >= y), (true, 1, 4) => b(x > y), (true, 0, 5) => b(x.abs() >= y.abs()), (true, 1, 5) => b(x.abs() > y.abs()),
                (_, 0, 6) => fput(16, js_max(x, y)), (_, 1, 6) => fput(16, js_min(x, y)),
                (false, 0, 7) => fput(16, 2.0 - prod0(x, y)), (false, 1, 7) => fput(16, (3.0 - prod0(x, y)) / 2.0), (true, 0, 7) => fput(16, x / y),
                _ => return false,
            };
            r = set_lane(r, i, 16, v);
        }
        self.vr[rd] = r; true
    }

    /// Half-precision two-register miscellaneous.
    fn fp16_misc(&mut self, insn: u32, rd: usize, n: u128, uns: bool, width: u32, scalar: bool) -> bool {
        let opc = (insn >> 12) & 31; let a = (insn >> 23) & 1; let cnt = if scalar { 1 } else { width / 16 };
        let b = |t: bool| if t { 0xFFFFu128 } else { 0 };
        let mut r = 0u128;
        for i in 0..cnt {
            let raw = lane(n, i, 16); let x = fget(16, raw);
            let int = |t: f64| to_fixed(t, 0, 16, uns);
            let v = match (a, opc) {
                (1, 0x0C) => b(if uns { x >= 0.0 } else { x > 0.0 }), (1, 0x0D) => b(if uns { x <= 0.0 } else { x == 0.0 }), (1, 0x0E) if !uns => b(x < 0.0),
                (1, 0x0F) => if uns { raw ^ 0x8000 } else { raw & 0x7FFF },
                (0, 0x18) => fput(16, if uns { x.round() } else { rint(x) }), (1, 0x18) if !uns => fput(16, x.ceil()),
                (0, 0x19) => fput(16, if uns { rint(x) } else { x.floor() }), (1, 0x19) => fput(16, if uns { rint(x) } else { x.trunc() }),
                (0, 0x1A) => int(rint(x)), (1, 0x1A) => int(x.ceil()), (0, 0x1B) => int(x.floor()), (1, 0x1B) => int(x.trunc()), (0, 0x1C) => int(x.round()),
                (0, 0x1D) => fput(16, if uns { raw as f64 } else { sx(raw, 16) as f64 }),
                (1, 0x1D) => if uns { frsqrte(raw, 16) } else { frecpe(raw, 16) }, (1, 0x1F) if uns => fput(16, x.sqrt()),
                _ => return false,
            };
            r = set_lane(r, i, 16, v);
        }
        self.vr[rd] = r; true
    }

    /// SHA512 and SHA3 instructions (0xCE......).
    fn sha3(&mut self, insn: u32, rd: usize, rn: usize, rm: usize) -> bool {
        let ra = ((insn >> 10) & 31) as usize;
        let (n, m, a, d) = (self.vr[rn], self.vr[rm], self.vr[ra], self.vr[rd]);
        let l = |v: u128| v as u64; let h = |v: u128| (v >> 64) as u64; let j = |hi: u64, lo: u64| ((hi as u128) << 64) | lo as u128;
        let r = match (insn >> 21) & 7 {
            0 if insn & 0x8000 == 0 => n ^ m ^ a,                                                        // EOR3
            1 if insn & 0x8000 == 0 => n ^ (m & !a),                                                     // BCAX
            4 => { let k = (insn >> 10) & 63; let x = n ^ m; j(h(x).rotate_right(k), l(x).rotate_right(k)) }   // XAR
            3 => match (insn >> 10) & 63 {
                0x20 => { let s1 = |x: u64| x.rotate_right(14) ^ x.rotate_right(18) ^ x.rotate_right(41); let ch = |x: u64, y: u64, z: u64| (x & y) ^ (!x & z);   // SHA512H
                    let v1 = h(d).wrapping_add(s1(h(m))).wrapping_add(ch(h(m), l(n), h(n)));
                    let t = v1.wrapping_add(l(m)); j(v1, l(d).wrapping_add(s1(t)).wrapping_add(ch(t, h(m), l(n)))) }
                0x21 => { let s0 = |x: u64| x.rotate_right(28) ^ x.rotate_right(34) ^ x.rotate_right(39); let mj = |x: u64, y: u64, z: u64| (x & y) ^ (x & z) ^ (y & z);   // SHA512H2
                    let v1 = h(d).wrapping_add(s0(l(m))).wrapping_add(mj(l(n), h(m), l(m))); j(v1, l(d).wrapping_add(s0(v1)).wrapping_add(mj(v1, l(m), h(m)))) }
                0x22 => { let s = |x: u64| x.rotate_right(19) ^ x.rotate_right(61) ^ (x >> 6); j(h(d).wrapping_add(s(h(n))).wrapping_add(h(m)), l(d).wrapping_add(s(l(n))).wrapping_add(l(m))) }   // SHA512SU1
                0x23 => j(h(n) ^ h(m).rotate_left(1), l(n) ^ l(m).rotate_left(1)),                        // RAX1
                _ => return false,
            },
            6 if insn & 0x001F_FC00 == 0x8000 => { let s = |x: u64| x.rotate_right(1) ^ x.rotate_right(8) ^ (x >> 7); j(h(d).wrapping_add(s(l(n))), l(d).wrapping_add(s(h(d)))) }   // SHA512SU0
            _ => return false,
        };
        self.vr[rd] = r; true
    }
}

fn fcmla(es: u32, rot: u32, dr: f64, di: f64, nr: f64, ni: f64, mr: f64, mi: f64) -> (u128, u128) {
    let (e1, e2, x) = match rot { 0 => (mr, mi, nr), 1 => (-mi, mr, ni), 2 => (-mr, -mi, nr), _ => (mi, -mr, ni) };
    (fput(es, fma(es, dr, x, e1)), fput(es, fma(es, di, x, e2)))
}
