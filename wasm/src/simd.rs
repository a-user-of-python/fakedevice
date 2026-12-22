//! AdvSIMD / FP: port of build/simdx.js (checked first, as emu.js does) and of the
//! AdvSIMD block of emu.js's stepBody. Arithmetic mirrors the JS exactly, including
//! its double-precision intermediates (singles are computed in f64 and rounded once
//! on store, as Math.fround/DataView do) and its saturation quirks.

use crate::{Host, Machine};
use crate::sys::Exc;

const M64: u128 = u64::MAX as u128;
const M32: u128 = 0xFFFF_FFFF;

#[inline(always)]
pub(crate) fn mask(es: u32) -> u128 { if es >= 128 { u128::MAX } else { (1u128 << es) - 1 } }
#[inline(always)]
pub(crate) fn lane(x: u128, i: u32, es: u32) -> u128 { let sh = i * es; if sh >= 128 { 0 } else { (x >> sh) & mask(es) } }
#[inline(always)]
pub(crate) fn set_lane(x: u128, i: u32, es: u32, val: u128) -> u128 {
    let sh = i * es;
    if sh >= 128 { return x; }
    let m = mask(es) << sh;
    (x & !m) | ((val << sh) & m)
}
/// Two's-complement value of the low `bits` bits.
#[inline(always)]
pub(crate) fn sx(x: u128, bits: u32) -> i128 { if bits == 0 { 0 } else if bits >= 128 { x as i128 } else { ((x << (128 - bits)) as i128) >> (128 - bits) } }

// ---- IEEE arithmetic with x86-SSE NaN rules ----
// emu.js runs on V8, which on x86 follows SSE: a NaN operand is quieted and propagated
// (operand order: see fadd), an invalid operation yields the negative default NaN, and
// float<->double conversions keep the payload's top bits. WebAssembly leaves NaN bits
// unspecified, so the rules are applied explicitly here (deterministic on any engine).
const DNAN: f64 = f64::from_bits(0xFFF8_0000_0000_0000);
#[inline(always)] fn qn(a: f64) -> f64 { f64::from_bits(a.to_bits() | (1 << 51)) }
#[inline(always)] fn arith(a: f64, b: f64, r: f64) -> f64 { if a.is_nan() { qn(a) } else if b.is_nan() { qn(b) } else if r.is_nan() { DNAN } else { r } }
// V8 (x86) when both operands are NaN: + and * propagate the RIGHT operand, - and /
// the left (measured, identical in interpreter and optimized code). Call sites keep
// emu.js's source operand order.
#[inline(always)] fn fadd(a: f64, b: f64) -> f64 { arith(b, a, a + b) }
#[inline(always)] fn fsub(a: f64, b: f64) -> f64 { arith(a, b, a - b) }
#[inline(always)] fn fmul(a: f64, b: f64) -> f64 { arith(b, a, a * b) }
#[inline(always)] fn fdiv(a: f64, b: f64) -> f64 { arith(a, b, a / b) }
#[inline(always)] fn fsqrt(a: f64) -> f64 { if a.is_nan() { qn(a) } else if a < 0.0 { DNAN } else { a.sqrt() } }
/// floor/ceil/trunc: V8 passes a NaN through untouched.
#[inline(always)] fn ffloor(a: f64) -> f64 { if a.is_nan() { a } else { a.floor() } }
#[inline(always)] fn fceil(a: f64) -> f64 { if a.is_nan() { a } else { a.ceil() } }
#[inline(always)] fn ftrunc(a: f64) -> f64 { if a.is_nan() { a } else { a.trunc() } }

// ---- float <-> bits (JS DataView semantics) ----
#[inline(always)] fn f64b(b: u128) -> f64 { f64::from_bits(b as u64) }
#[inline(always)] fn b64(f: f64) -> u128 { f.to_bits() as u128 }
/// getFloat32: float -> double (cvtss2sd: NaN quieted, payload shifted up).
#[inline(always)] fn f32b(b: u128) -> f64 {
    let x = b as u32;
    if x & 0x7F80_0000 == 0x7F80_0000 && x & 0x007F_FFFF != 0 {
        return f64::from_bits(((x as u64 & 0x8000_0000) << 32) | 0x7FF8_0000_0000_0000 | ((x as u64 & 0x003F_FFFF) << 29));
    }
    f32::from_bits(x) as f64
}
/// setFloat32: double -> float (cvtsd2ss: NaN quieted, payload's top bits kept).
#[inline(always)] fn b32(f: f64) -> u128 {
    if f.is_nan() {
        let x = f.to_bits();
        return (((x >> 32) as u32 & 0x8000_0000) | 0x7FC0_0000 | ((x >> 29) as u32 & 0x003F_FFFF)) as u128;
    }
    (f as f32).to_bits() as u128
}
fn f16b(b: u128) -> f64 {
    let h = (b & 0xFFFF) as u32;
    let (s, e, m) = (h >> 15, (h >> 10) & 31, (h & 1023) as f64);
    let v = if e == 0 { m * 2f64.powi(-24) } else if e == 31 { if m != 0.0 { f64::from_bits(0x7FF8_0000_0000_0000) } else { f64::INFINITY } } else { (1.0 + m / 1024.0) * 2f64.powi(e as i32 - 15) };
    if s != 0 { -v } else { v }
}
fn b16(f: f64) -> u128 {
    if f.is_nan() { return 0x7E00; }
    let s: u32 = if f < 0.0 || (f == 0.0 && f.is_sign_negative()) { 0x8000 } else { 0 };
    let f = f.abs();
    if f == f64::INFINITY || f >= 65520.0 { return (s | 0x7C00) as u128; }
    if f < 2f64.powi(-14) {
        let m = f / 2f64.powi(-24);
        let r = js_round(m);
        let t = m.trunc();
        let m = if (m - t - 0.5).abs() < 1e-12 { if t % 2.0 != 0.0 { t + 1.0 } else { t } } else { r };
        return (s | m as u32) as u128;
    }
    let mut e = f.log2().floor() as i32;
    if 2f64.powi(e) > f { e -= 1; }
    if 2f64.powi(e + 1) <= f { e += 1; }
    let mm = (f / 2f64.powi(e) - 1.0) * 1024.0;
    let mut r = mm.floor();
    let fr = mm - r;
    if fr > 0.5 || (fr == 0.5 && (r as u32) & 1 == 1) { r += 1.0; }
    let mut r = r as u32;
    if r == 1024 { r = 0; e += 1; }
    if e + 15 >= 31 { return (s | 0x7C00) as u128; }
    (s | (((e + 15) as u32) << 10) | r) as u128
}

/// FABD / FMULX / FACGE / FACGT / FRSQRTS / FMAXNM / FMINNM element results (vector and scalar three-same share them).
/// k: 0 FABD, 1 FMULX, 2 FACGE, 3 FACGT, 4 FRSQRTS, 5 FMAXNM, 6 FMINNM.
fn fp3_extra(k: u32, es: u32, x: f64, y: f64) -> u128 {
    let m = if es == 64 { u64::MAX as u128 } else { 0xFFFF_FFFFu128 };
    match k {
        0 => fput(es, (fsub(x, y)).abs()),
        1 => if (x == 0.0 && y.is_infinite()) || (x.is_infinite() && y == 0.0) { fput(es, if x.is_sign_negative() != y.is_sign_negative() { -2.0 } else { 2.0 }) } else { fput(es, fmul(x, y)) },
        2 => if x.abs() >= y.abs() { m } else { 0 },
        3 => if x.abs() > y.abs() { m } else { 0 },
        4 => fput(es, fdiv(fsub(3.0, fmul(x, y)), 2.0)),
        5 => fput(es, if x.is_nan() && !y.is_nan() { y } else if y.is_nan() && !x.is_nan() { x } else { js_max(x, y) }),
        _ => fput(es, if x.is_nan() && !y.is_nan() { y } else if y.is_nan() && !x.is_nan() { x } else { js_min(x, y) }),
    }
}

fn rne64(x: f64) -> f64 {
    if x.is_nan() { return qn(x); }
    if x.is_infinite() { return x; }
    let f = x.floor(); let d = x - f;
    if d > 0.5 { f + 1.0 } else if d < 0.5 { f } else if (f % 2.0) == 0.0 { f } else { f + 1.0 }
}
fn rnd_away(x: f64) -> f64 { if x.is_nan() { qn(x) } else { x.round() } }   // f64::round is half away from zero
fn cvt_int(fl: f64, es: u32, signed: bool) -> u128 {
    let m = if es == 64 { u64::MAX as u128 } else { 0xFFFF_FFFFu128 };
    if fl.is_nan() { return 0; }
    let q: i128 = if signed {
        let (mn, mx) = (-(1i128 << (es - 1)), (1i128 << (es - 1)) - 1);
        (if fl == f64::INFINITY { mx } else if fl == f64::NEG_INFINITY { mn } else { fl as i128 }).clamp(mn, mx)
    } else {
        let mx = (1i128 << es) - 1;
        if fl == f64::INFINITY { mx } else if fl < 0.0 { 0 } else { (fl as i128).min(mx) }
    };
    (q as u128) & m
}
/// Two-register-misc FP element ops the main decoder lacks: FRINTN/A/M/X, FCVT{N,M,A,P,Z}{S,U}, SCVTF/UCVTF, FRECPE/FRSQRTE.
/// u, a (size bit 1), opc (5 bits), es 32|64. None: not one of these.
fn fp_misc_elem(u: u32, a: u32, opc: u32, es: u32, bits: u128) -> Option<u128> {
    let x = fget(es, bits);
    Some(match (opc, a) {
        (0x18, 0) => fput(es, if u == 0 { rne64(x) } else { rnd_away(x) }),
        (0x19, 0) => fput(es, if u == 0 { if x.is_nan() { x } else { x.floor() } } else { rne64(x) }),
        (0x1A, 0) => cvt_int(rne64(x), es, u == 0),
        (0x1A, 1) => cvt_int(if x.is_nan() { x } else { x.ceil() }, es, u == 0),
        (0x1B, 0) => cvt_int(if x.is_nan() { x } else { x.floor() }, es, u == 0),
        (0x1B, 1) => cvt_int(if x.is_nan() { x } else { x.trunc() }, es, u == 0),
        (0x1C, 0) => cvt_int(rnd_away(x), es, u == 0),
        (0x1D, 0) => {
            let mask = if es == 64 { u64::MAX as u128 } else { 0xFFFF_FFFFu128 };
            let b = bits & mask;
            let f = if u == 0 { if es == 64 { (b as u64 as i64) as f64 } else { (b as u32 as i32) as f64 } } else { b as f64 };
            fput(es, f)
        }
        (0x1D, 1) => fput(es, if u == 0 { fdiv(1.0, x) } else { fdiv(1.0, fsqrt(x)) }),
        _ => return None,
    })
}
pub(crate) fn fget(es: u32, b: u128) -> f64 { match es { 16 => f16b(b), 32 => f32b(b), _ => f64b(b) } }
pub(crate) fn fput(es: u32, f: f64) -> u128 { match es { 16 => b16(f), 32 => b32(f), _ => b64(f) } }

/// JS Math.round: nearest, ties toward +Infinity, keeps -0.
fn js_round(x: f64) -> f64 {
    if x.is_nan() { return qn(x); }
    if x.is_infinite() || x == 0.0 { return x; }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}
fn js_sign(x: f64) -> f64 { if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x } }
/// JS Math.max / Math.min: NaN if either is NaN; +0 beats -0 for max, -0 for min.
pub(crate) fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return DNAN; }
    if a == 0.0 && b == 0.0 { return if a.is_sign_positive() { a } else { b }; }
    if a > b { a } else { b }
}
pub(crate) fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return DNAN; }
    if a == 0.0 && b == 0.0 { return if a.is_sign_negative() { a } else { b }; }
    if a < b { a } else { b }
}
pub(crate) fn round_ne(x: f64) -> f64 {
    if x.is_nan() { return qn(x); }
    let f = x.floor();
    let d = x - f;
    if d > 0.5 { f + 1.0 } else if d < 0.5 { f } else if f % 2.0 == 0.0 { f } else { f + 1.0 }
}
fn round_mode(x: f64, mode: u32) -> f64 {
    match mode { 0 => crate::neon::rint(x), 1 => fceil(x), 2 => ffloor(x), 3 => ftrunc(x), _ => fmul(js_sign(x), js_round(x.abs())) }
}
/// emu.js fpToInt: round by mode, saturate to the integer range (BigInt-exact).
fn fp_to_int(x: f64, mode: u32, signed: bool, bits: u32) -> u128 {
    if x.is_nan() { return 0; }
    let r = round_mode(x, mode);
    let (lo, hi): (i128, i128) = if signed { (-(1i128 << (bits - 1)), (1i128 << (bits - 1)) - 1) } else { (0, (1i128 << bits) - 1) };
    let b = r as i128; // saturating, exact for integral values in range
    let b = if r == f64::INFINITY { hi } else if r == f64::NEG_INFINITY { lo } else { b };
    (b.clamp(lo, hi) as u128) & mask(bits)
}
/// simdx.js toInt: truncate, clamp against the bounds *as doubles* (2^64-1 rounds up), wrap.
fn simdx_to_int(f: f64, bits: u32, unsigned: bool) -> u128 {
    if f.is_nan() { return 0; }
    let mut t = f.trunc();
    let lo = if unsigned { 0.0 } else { -(2f64.powi(bits as i32 - 1)) };
    let hi = if unsigned { 2f64.powi(bits as i32) - 1.0 } else { 2f64.powi(bits as i32 - 1) - 1.0 };
    if t < lo { t = lo; }
    if t > hi { t = hi; }
    ((t as i128) as u128) & mask(bits)
}

// VFPExpandImm (simdx.js fpImm)
fn fp_imm(imm8: u32, n: u32) -> u128 {
    let e = match n { 16 => 5, 32 => 8, _ => 11 };
    let f = n - e - 1;
    let sign = (imm8 >> 7) & 1;
    let b6 = (imm8 >> 6) & 1;
    let exp = ((b6 ^ 1) << (e - 1)) | ((if b6 != 0 { (1 << (e - 3)) - 1 } else { 0 }) << 2) | ((imm8 >> 4) & 3);
    let frac = ((imm8 & 15) as u128) << (f - 4);
    ((sign as u128) << (n - 1)) | ((exp as u128) << f) | frac
}
// AdvSIMDExpandImm (simdx.js simdImm), 64-bit result
fn simd_imm(op: u32, cmode: u32, imm8: u32) -> u128 {
    let b = imm8 as u128;
    let rep = |val: u128, es: u32| { let mut r = 0u128; for i in 0..64 / es { r |= val << (i * es); } r };
    match cmode >> 1 {
        0 => rep(b, 32), 1 => rep(b << 8, 32), 2 => rep(b << 16, 32), 3 => rep(b << 24, 32),
        4 => rep(b, 16), 5 => rep(b << 8, 16),
        6 => if cmode & 1 == 0 { rep((b << 8) | 0xFF, 32) } else { rep((b << 16) | 0xFFFF, 32) },
        _ => {
            if cmode & 1 == 0 && op == 0 { rep(b, 8) }
            else if cmode & 1 == 0 { let mut r = 0u128; for i in 0..8 { if (imm8 >> i) & 1 == 1 { r |= 0xFF << (8 * i); } } r }
            else if op == 0 { rep(fp_imm(imm8, 32), 32) }
            else { fp_imm(imm8, 64) }
        }
    }
}

fn aes_tables() -> &'static ([u8; 256], [u8; 256]) {
    static T: std::sync::OnceLock<([u8; 256], [u8; 256])> = std::sync::OnceLock::new();
    T.get_or_init(|| {
        let (mut exp, mut log) = ([0u8; 256], [0u8; 256]);
        let mut g: u32 = 1;
        for i in 0..255 { exp[i] = g as u8; log[g as usize] = i as u8; g = (((g << 1) & 0xFF) ^ if g & 0x80 != 0 { 0x1B } else { 0 }) ^ g; }
        let (mut sb, mut isb) = ([0u8; 256], [0u8; 256]);
        for x in 0..256usize {
            let inv = if x == 0 { 0u32 } else { exp[(255 - log[x] as usize) % 255] as u32 };
            let r = |n: u32| ((inv << n) | (inv >> (8 - n))) & 0xFF;
            let y = (inv ^ r(1) ^ r(2) ^ r(3) ^ r(4) ^ 0x63) & 0xFF;
            sb[x] = y as u8; isb[y as usize] = x as u8;
        }
        (sb, isb)
    })
}
fn gmul(mut a: u32, mut b: u32) -> u32 {
    let mut r = 0;
    while b != 0 { if b & 1 != 0 { r ^= a; } a = ((a << 1) & 0xFF) ^ if a & 0x80 != 0 { 0x1B } else { 0 }; b >>= 1; }
    r & 0xFF
}
#[inline(always)] fn w32(x: u128, i: u32) -> u32 { (x >> (32 * i)) as u32 }
fn from_w32(o: [u32; 4]) -> u128 { (o[0] as u128) | ((o[1] as u128) << 32) | ((o[2] as u128) << 64) | ((o[3] as u128) << 96) }

impl Machine {
    #[inline(always)]
    fn read_v<H: Host>(&mut self, h: &mut H, addr: u64, bytes: u32) -> Result<u128, Exc> {
        Ok(if bytes == 16 { (self.read_mem(h, addr, 8)? as u128) | ((self.read_mem(h, addr.wrapping_add(8), 8)? as u128) << 64) }
        else { self.read_mem(h, addr, bytes)? as u128 })
    }
    #[inline(always)]
    fn write_v<H: Host>(&mut self, h: &mut H, addr: u64, val: u128, bytes: u32) -> Result<(), Exc> {
        if bytes == 16 { self.write_mem(h, addr, val as u64, 8)?; self.write_mem(h, addr.wrapping_add(8), (val >> 64) as u64, 8)?; }
        else { self.write_mem(h, addr, val as u64, bytes)?; }
        Ok(())
    }

    /// Some(result) when AdvSIMD/FP claims the word; None lets the integer decoder take it.
    pub(crate) fn simd<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<Option<bool>, Exc> {
        if insn & 0x0E00_0000 == 0x0E00_0000 && (self.neon(insn) || self.simdx(insn)) {
            self.pc = self.pc.wrapping_add(4);
            return Ok(Some(true));
        }
        self.advsimd(h, insn)
    }

    /// SHA1 / SHA256 three-register instructions; false if `insn` is not one.
    pub(crate) fn sha_r(&mut self, insn: u32) -> bool {
        if insn & 0xFF20_8C00 != 0x5E00_0000 { return false; }
        let rd = (insn & 31) as usize; let rn = ((insn >> 5) & 31) as usize; let rm = ((insn >> 16) & 31) as usize;
        let v = &self.vr;
        let sub = (insn >> 12) & 0xF;
        let (d, n_, m) = (v[rd], v[rn], v[rm]);
        if sub <= 2 {
            let (mut a, mut b, mut c, mut dd) = (w32(d, 0), w32(d, 1), w32(d, 2), w32(d, 3));
            let mut e = w32(n_, 0);
            for i in 0..4 {
                let f = match sub { 0 => (b & c) | (!b & dd), 1 => b ^ c ^ dd, _ => (b & c) | (b & dd) | (c & dd) };
                let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(w32(m, i));
                e = dd; dd = c; c = b.rotate_left(30); b = a; a = t;
            }
            self.vr[rd] = from_w32([a, b, c, dd]);
            return true;
        }
        if sub == 3 {
            let mut o = [0u32; 4];
            for j in 0..4u32 { o[j as usize] = w32(d, j) ^ w32(m, j) ^ if j < 2 { w32(d, j + 2) } else { w32(n_, j - 2) }; }
            self.vr[rd] = from_w32(o);
            return true;
        }
        if sub == 4 || sub == 5 {
            let bs0 = |x: u32| x.rotate_right(2) ^ x.rotate_right(13) ^ x.rotate_right(22);
            let bs1 = |x: u32| x.rotate_right(6) ^ x.rotate_right(11) ^ x.rotate_right(25);
            let (hx, hy) = if sub == 4 { (d, n_) } else { (n_, d) };
            let mut abcd = [w32(hx, 0), w32(hx, 1), w32(hx, 2), w32(hx, 3)];
            let mut efgh = [w32(hy, 0), w32(hy, 1), w32(hy, 2), w32(hy, 3)];
            for i in 0..4 {
                let [a, b, c, dd] = abcd;
                let [e, f, g, hh] = efgh;
                let t1 = hh.wrapping_add(bs1(e)).wrapping_add((e & f) ^ (!e & g)).wrapping_add(w32(m, i));
                let t2 = bs0(a).wrapping_add((a & b) ^ (a & c) ^ (b & c));
                efgh = [dd.wrapping_add(t1), e, f, g];
                abcd = [t1.wrapping_add(t2), a, b, c];
            }
            self.vr[rd] = from_w32(if sub == 4 { abcd } else { efgh });
            return true;
        }
        if sub == 6 {
            let ss1 = |x: u32| x.rotate_right(17) ^ x.rotate_right(19) ^ (x >> 10);
            let mut o = [0u32; 4];
            for j in 0..4usize {
                let t = if j < 3 { w32(n_, j as u32 + 1) } else { w32(m, 0) };
                let s = if j < 2 { w32(m, j as u32 + 2) } else { o[j - 2] };
                o[j] = w32(d, j as u32).wrapping_add(t).wrapping_add(ss1(s));
            }
            self.vr[rd] = from_w32(o);
            return true;
        }
        false
    }

    // ================= simdx.js =================
    pub(crate) fn simdx(&mut self, insn: u32) -> bool {
        let rd = (insn & 31) as usize;
        let rn = ((insn >> 5) & 31) as usize;
        let rm = ((insn >> 16) & 31) as usize;
        let q = (insn >> 30) & 1;
        let u = (insn >> 29) & 1;
        let width = if q != 0 { 128 } else { 64 };
        let clear_hi = |x: u128| if q != 0 { x } else { x & M64 };
        // A view, not a 512-byte copy: every handler reads its sources before writing its destination.
        let v: &[u128; 32] = unsafe { &*(&self.vr as *const [u128; 32]) };

        // FP three-same, single/double
        if insn & 0x9F20_0400 == 0x0E20_0400 && (insn >> 11) & 0x18 == 0x18 {
            let a = (insn >> 23) & 1;
            let sz = (insn >> 22) & 1;
            let opc = (insn >> 11) & 31;
            let es = if sz != 0 { 64 } else { 32 };
            if sz != 0 && q == 0 { return false; }
            let n = width / es;
            #[derive(PartialEq)] enum Op { Add, Sub, Mul, Div, Recps, Gt, Ge, Eq, Fmla, Fmls, Faddp, Max, Min, Abd, Mulx, Acge, Acgt, Rsqrts, Maxnm, Minnm }
            let op = match (u, a, opc) {
                (0, 0, 0x1A) => Op::Add, (0, 1, 0x1A) => Op::Sub, (1, 0, 0x1B) => Op::Mul, (1, 0, 0x1F) => Op::Div,
                (0, 0, 0x1F) => Op::Recps, (1, 1, 0x1C) => Op::Gt, (1, 0, 0x1C) => Op::Ge, (0, 0, 0x1C) => Op::Eq,
                (0, 0, 0x19) => Op::Fmla, (0, 1, 0x19) => Op::Fmls, (1, 0, 0x1A) => Op::Faddp,
                (0, 0, 0x1E) => Op::Max, (0, 1, 0x1E) => Op::Min,
                (1, 1, 0x1A) => Op::Abd, (0, 0, 0x1B) => Op::Mulx, (1, 0, 0x1D) => Op::Acge, (1, 1, 0x1D) => Op::Acgt,
                (0, 1, 0x1F) => Op::Rsqrts, (0, 0, 0x18) => Op::Maxnm, (0, 1, 0x18) => Op::Minnm,
                _ => return false,
            };
            let mut r = 0u128;
            for i in 0..n {
                let x = fget(es, lane(v[rn], i, es));
                let y = fget(es, lane(v[rm], i, es));
                let d = fget(es, lane(v[rd], i, es));
                let out = match op {
                    Op::Fmla => fput(es, fadd(d, fmul(x, y))),
                    Op::Fmls => fput(es, fsub(d, fmul(x, y))),
                    Op::Faddp => {
                        let src = if i < n / 2 { v[rn] } else { v[rm] };
                        let j = (i % (n / 2)) * 2;
                        fput(es, fadd(fget(es, lane(src, j, es)), fget(es, lane(src, j + 1, es))))
                    }
                    Op::Gt => if x > y { mask(es) } else { 0 },
                    Op::Ge => if x >= y { mask(es) } else { 0 },
                    Op::Eq => if x == y { mask(es) } else { 0 },
                    Op::Add => fput(es, fadd(x, y)), Op::Sub => fput(es, fsub(x, y)), Op::Mul => fput(es, fmul(x, y)),
                    Op::Div => fput(es, fdiv(x, y)), Op::Recps => fput(es, fsub(2.0, fmul(x, y))),
                    Op::Max => fput(es, js_max(x, y)), Op::Min => fput(es, js_min(x, y)),
                    Op::Abd | Op::Mulx | Op::Acge | Op::Acgt | Op::Rsqrts | Op::Maxnm | Op::Minnm => fp3_extra(match op { Op::Abd => 0, Op::Mulx => 1, Op::Acge => 2, Op::Acgt => 3, Op::Rsqrts => 4, Op::Maxnm => 5, _ => 6 }, es, x, y),
                };
                r = set_lane(r, i, es, out);
            }
            self.vr[rd] = clear_hi(r); return true;
        }
        // FP16 three-same
        if insn & 0x9F60_C400 == 0x0E40_0400 {
            let a = (insn >> 23) & 1;
            let opc = (insn >> 11) & 7;
            let n = width / 16;
            let k = match (u, a, opc) { (0, 0, 2) => 0, (0, 1, 2) => 1, (1, 0, 3) => 2, (1, 0, 7) => 3, (0, 0, 1) => 4, (0, 1, 1) => 5, _ => return false };
            let mut r = 0u128;
            for i in 0..n {
                let (x, y, d) = (f16b(lane(v[rn], i, 16)), f16b(lane(v[rm], i, 16)), f16b(lane(v[rd], i, 16)));
                let res = match k { 0 => fadd(x, y), 1 => fsub(x, y), 2 => fmul(x, y), 3 => fdiv(x, y), 4 => fadd(d, fmul(x, y)), _ => fsub(d, fmul(x, y)) };
                r = set_lane(r, i, 16, b16(res));
            }
            self.vr[rd] = clear_hi(r); return true;
        }
        // scalar FP by element: FMLA / FMLS / FMUL Hd|Sd|Dd, Hn|Sn|Dn, Vm.T[idx]  (01 U 11111 size L M Rm opc H 0 Rn Rd)
        if insn & 0xDF00_0400 == 0x5F00_0000 {
            let size = (insn >> 22) & 3;
            let l = (insn >> 21) & 1;
            let mbit = (insn >> 20) & 1;
            let hbit = (insn >> 11) & 1;
            let opc = (insn >> 12) & 15;
            if u == 0 && (opc == 1 || opc == 5 || opc == 9) {
                let mut rmm = (rm & 15) | ((mbit as usize) << 4);
                let (es, idx) = if size == 0 { rmm = rm & 15; (16, (hbit << 2) | (l << 1) | mbit) }
                    else if size == 2 { (32, (hbit << 1) | l) }
                    else if size == 3 && l == 0 { (64, hbit) }
                    else { return false };
                let e = fget(es, lane(v[rmm], idx, es));
                let x = fget(es, lane(v[rn], 0, es));
                let d = fget(es, lane(v[rd], 0, es));
                let res = match opc { 9 => fmul(x, e), 1 => fadd(d, fmul(x, e)), _ => fsub(d, fmul(x, e)) };
                self.vr[rd] = fput(es, res); return true;
            }
            return false;
        }
        // FP / integer by element
        if insn & 0x9F00_0400 == 0x0F00_0000 {
            let size = (insn >> 22) & 3;
            let l = (insn >> 21) & 1;
            let mbit = (insn >> 20) & 1;
            let hbit = (insn >> 11) & 1;
            let opc = (insn >> 12) & 15;
            if u == 0 && (opc == 1 || opc == 5 || opc == 9) {
                let mut rmm = (rm & 15) | ((mbit as usize) << 4);
                let (es, idx) = if size == 0 { rmm = rm & 15; (16, (hbit << 2) | (l << 1) | mbit) }
                    else if size == 2 { (32, (hbit << 1) | l) }
                    else if size == 3 && l == 0 { (64, hbit) }
                    else { return false };
                let n = width / es;
                let e = fget(es, lane(v[rmm], idx, es));
                let mut r = 0u128;
                for i in 0..n {
                    let x = fget(es, lane(v[rn], i, es));
                    let d = fget(es, lane(v[rd], i, es));
                    let res = match opc { 9 => fmul(x, e), 1 => fadd(d, fmul(x, e)), _ => fsub(d, fmul(x, e)) };
                    r = set_lane(r, i, es, fput(es, res));
                }
                self.vr[rd] = clear_hi(r); return true;
            }
            if (opc == 8 && u == 0) || (opc == 0 && u == 1) || (opc == 4 && u == 1) {
                let mut rmm = (rm & 15) | ((mbit as usize) << 4);
                let (es, idx) = if size == 1 { rmm = rm & 15; (16, (hbit << 2) | (l << 1) | mbit) }
                    else if size == 2 { (32, (hbit << 1) | l) }
                    else { return false };
                let n = width / es;
                let e = lane(v[rmm], idx, es);
                let mut r = 0u128;
                for i in 0..n {
                    let p = lane(v[rn], i, es).wrapping_mul(e);
                    let d = lane(v[rd], i, es);
                    let res = match opc { 8 => p, 0 => d.wrapping_add(p), _ => d.wrapping_sub(p) };
                    r = set_lane(r, i, es, res & mask(es));
                }
                self.vr[rd] = clear_hi(r); return true;
            }
            return false;
        }
        // FMOV (scalar, immediate)
        if insn & 0xFF20_1FE0 == 0x1E20_1000 {
            let ft = (insn >> 22) & 3;
            let imm8 = (insn >> 13) & 0xFF;
            let n = match ft { 0 => 32, 1 => 64, 3 => 16, _ => return false };
            self.vr[rd] = fp_imm(imm8, n); return true;
        }
        // SCVTF / UCVTF (scalar, same-size SIMD form)
        if insn & 0xDFBF_FC00 == 0x5E21_D800 {
            let es = if (insn >> 22) & 1 != 0 { 64 } else { 32 };
            let x = lane(v[rn], 0, es);
            let val = if u != 0 { x as u64 as f64 } else { sx(x, es) as i64 as f64 };
            self.vr[rd] = fput(es, val); return true;
        }
        // SCVTF / UCVTF (vector)
        if insn & 0x9FBF_FC00 == 0x0E21_D800 {
            let es = if (insn >> 22) & 1 != 0 { 64 } else { 32 };
            let n = width / es;
            let mut r = 0u128;
            for i in 0..n {
                let x = lane(v[rn], i, es);
                r = set_lane(r, i, es, fput(es, if u != 0 { x as u64 as f64 } else { sx(x, es) as i64 as f64 }));
            }
            self.vr[rd] = clear_hi(r); return true;
        }
        // FCVTZS / FCVTZU (scalar, fixed-point -> GPR)
        if insn & 0x7F3E_0000 == 0x1E18_0000 {
            let sf = insn >> 31;
            let ft = (insn >> 22) & 3;
            let uns = (insn >> 16) & 1;
            let fbits = 64 - ((insn >> 10) & 63);
            let n = match ft { 0 => 32, 1 => 64, 3 => 16, _ => return false };
            let r = crate::neon::to_fixed(fget(n, lane(v[rn], 0, n)), fbits, if sf != 0 { 64 } else { 32 }, uns == 1);
            self.set(rd as u32, r as u64, false); return true;
        }
        // SCVTF / UCVTF (scalar, fixed-point from GPR)
        if insn & 0x7F3E_0000 == 0x1E02_0000 {
            let sf = insn >> 31;
            let ft = (insn >> 22) & 3;
            let uns = (insn >> 16) & 1;
            let fbits = 64 - ((insn >> 10) & 63);
            let n = match ft { 0 => 32, 1 => 64, 3 => 16, _ => return false };
            let bits = if sf != 0 { 64 } else { 32 };
            let x = (self.get(rn as u32, false) as u128) & mask(bits);
            let val = if uns != 0 { x as u64 as f64 } else { sx(x, bits) as i64 as f64 };
            self.vr[rd] = fput(n, val / 2f64.powi(fbits as i32)); return true;
        }
        // FCVT (scalar precision change)
        if insn & 0xFF3E_7C00 == 0x1E22_4000 {
            let ft = (insn >> 22) & 3;
            let opc = (insn >> 15) & 3;
            let m = |t: u32| match t { 0 => 32, 1 => 64, 3 => 16, _ => 0 };
            let (src, dst) = (m(ft), m(opc));
            if src == 0 || dst == 0 || src == dst { return false; }
            self.vr[rd] = fput(dst, fget(src, lane(v[rn], 0, src))); return true;
        }
        // FCVTL(2)
        if insn & 0xBFBF_FC00 == 0x0E21_7800 {
            let es = if (insn >> 22) & 1 != 0 { 32 } else { 16 };
            let de = es * 2;
            let n = 64 / es;
            let base = if q != 0 { n } else { 0 };
            let mut r = 0u128;
            for i in 0..n { r = set_lane(r, i, de, fput(de, fget(es, lane(v[rn], base + i, es)))); }
            self.vr[rd] = r; return true;
        }
        // FCVTN(2)
        if insn & 0xBFBF_FC00 == 0x0E21_6800 {
            let de = if (insn >> 22) & 1 != 0 { 32 } else { 16 };
            let es = de * 2;
            let n = 64 / de;
            let base = if q != 0 { n } else { 0 };
            let mut r = if q != 0 { v[rd] & M64 } else { 0 };
            for i in 0..n { r = set_lane(r, base + i, de, fput(de, fget(es, lane(v[rn], i, es)))); }
            self.vr[rd] = r; return true;
        }
        // ZIP / UZP / TRN
        if insn & 0xBF20_8C00 == 0x0E00_0800 {
            let es = 8 << ((insn >> 22) & 3);
            let opc = (insn >> 12) & 7;
            let n = width / es;
            let half = n / 2;
            if es == 64 && q == 0 { return false; }
            let ga = |i: u32| lane(v[rn], i, es);
            let gb = |i: u32| lane(v[rm], i, es);
            let mut r = 0u128;
            for i in 0..n {
                let val = match opc {
                    1 | 5 => { let j = 2 * i + if opc == 5 { 1 } else { 0 }; if j < n { ga(j) } else { gb(j - n) } }
                    2 | 6 => { let k = (i >> 1) * 2 + if opc == 6 { 1 } else { 0 }; if i & 1 != 0 { gb(k) } else { ga(k) } }
                    3 | 7 => { let k = if opc == 7 { half } else { 0 } + (i >> 1); if i & 1 != 0 { gb(k) } else { ga(k) } }
                    _ => return false,
                };
                r = set_lane(r, i, es, val);
            }
            self.vr[rd] = clear_hi(r); return true;
        }
        // INS (element)
        if insn & 0xFFE0_8400 == 0x6E00_0400 {
            let imm5 = (insn >> 16) & 31;
            let imm4 = (insn >> 11) & 15;
            if imm5 == 0 { self.vr[rd] = v[rd]; return true; } // JS: esize 0 -> no-op
            let sz = imm5.trailing_zeros();
            if sz > 3 { return false; }
            let es = 8 << sz;
            self.vr[rd] = set_lane(v[rd], imm5 >> (sz + 1), es, lane(v[rn], imm4 >> sz, es)); return true;
        }
        // SMOV
        if insn & 0xBFE0_FC00 == 0x0E00_2C00 {
            let imm5 = (insn >> 16) & 31;
            if imm5 == 0 { self.set(rd as u32, 0, false); return true; } // JS: esize 0 -> 0
            let sz = imm5.trailing_zeros();
            if sz > 2 { return false; }
            let es = 8 << sz;
            let x = sx(lane(v[rn], imm5 >> (sz + 1), es), es) as u128;
            self.set(rd as u32, (x & if q != 0 { M64 } else { M32 }) as u64, false); return true;
        }
        // XTN(2)
        if insn & 0xBF3F_FC00 == 0x0E21_2800 {
            let de = 8 << ((insn >> 22) & 3);
            if de == 64 { return false; }
            let es = de * 2;
            let n = 64 / de;
            let base = if q != 0 { n } else { 0 };
            let mut r = if q != 0 { v[rd] & M64 } else { 0 };
            for i in 0..n { r = set_lane(r, base + i, de, lane(v[rn], i, es) & mask(de)); }
            self.vr[rd] = r; return true;
        }
        // SQXTN / UQXTN / SQXTUN (vector, (2)) and their scalar forms: saturating narrow
        {
            let vec = insn & 0xBF3F_FC00;
            let sca = insn & 0xFF3F_FC00;
            let kind = match (vec, sca) {
                (0x0E21_4800, _) => Some((0u32, false)), (0x2E21_4800, _) => Some((1, false)), (0x2E21_2800, _) => Some((2, false)),
                (_, 0x5E21_4800) => Some((0, true)), (_, 0x7E21_4800) => Some((1, true)), (_, 0x7E21_2800) => Some((2, true)),
                _ => None };
            if let Some((k, scalar)) = kind {
                let de = 8 << ((insn >> 22) & 3);
                if de == 64 { return false; }
                let es = de * 2;
                let (lo, hi): (i128, i128) = match k { 0 => (-(1i128 << (de - 1)), (1i128 << (de - 1)) - 1), _ => (0, (1i128 << de) - 1) };
                let n = if scalar { 1 } else { 64 / de };
                let base = if !scalar && q != 0 { n } else { 0 };
                let mut r = if !scalar && q != 0 { v[rd] & M64 } else { 0 };
                for i in 0..n {
                    let x = lane(v[rn], i, es);
                    let s: i128 = if k == 1 { x as i128 } else { sx(x, es) };
                    r = set_lane(r, base + i, de, (s.clamp(lo, hi) as u128) & mask(de));
                }
                self.vr[rd] = r; return true;
            }
        }
        // NOT
        if insn & 0xBFFF_FC00 == 0x2E20_5800 { self.vr[rd] = clear_hi(!v[rn]); return true; }
        // REV64
        if insn & 0xBF3F_FC00 == 0x0E20_0800 {
            let es = 8 << ((insn >> 22) & 3);
            if es == 64 { return false; }
            let per = 64 / es;
            let n = width / es;
            let mut r = 0u128;
            for i in 0..n { let j = (i / per) * per + (per - 1 - (i % per)); r = set_lane(r, i, es, lane(v[rn], j, es)); }
            self.vr[rd] = clear_hi(r); return true;
        }
        // modified immediate: MOVI / MVNI / ORR / BIC / FMOV (vector)
        if insn & 0x9FF8_0400 == 0x0F00_0400 {
            let op = (insn >> 29) & 1;
            let cmode = (insn >> 12) & 15;
            if (insn >> 11) & 1 != 0 { return false; }
            let imm8 = (((insn >> 16) & 7) << 5) | ((insn >> 5) & 31);
            if op == 1 && cmode == 15 && q == 0 { return false; }
            let mut imm = simd_imm(op, cmode, imm8);
            imm |= imm << 64;
            let r = if cmode < 12 && cmode & 1 == 1 { if op != 0 { v[rd] & !imm } else { v[rd] | imm } }
                else if op == 1 && cmode != 14 && cmode != 15 { !imm }
                else { imm };
            self.vr[rd] = clear_hi(r); return true;
        }
        // SADDLP / UADDLP / SADALP / UADALP
        if insn & 0x9F3F_BC00 == 0x0E20_2800 {
            let es = 8 << ((insn >> 22) & 3);
            if es == 64 { return false; }
            let de = es * 2;
            let acc = (insn >> 14) & 1;
            let n = width / de;
            let ext = |x: u128| if u != 0 { x as i128 } else { sx(x, es) };
            let mut r = 0u128;
            for i in 0..n {
                let mut s = ext(lane(v[rn], 2 * i, es)) + ext(lane(v[rn], 2 * i + 1, es));
                if acc != 0 { s += lane(v[rd], i, de) as i128; }
                r = set_lane(r, i, de, (s as u128) & mask(de));
            }
            self.vr[rd] = clear_hi(r); return true;
        }
        // three-different
        if insn & 0x9F20_0C00 == 0x0E20_0000 {
            let es = 8 << ((insn >> 22) & 3);
            if es == 64 { return false; }
            let de = es * 2;
            let opc = (insn >> 12) & 15;
            let n = 64 / es;
            let base = if q != 0 { n } else { 0 };
            let ext = |x: u128| if u != 0 { x as i128 } else { sx(x, es) };
            if opc == 4 || opc == 6 {
                let ne = es;
                let mut r = if q != 0 { v[rd] & M64 } else { 0 };
                for i in 0..n {
                    let (a, b) = (lane(v[rn], i, de) as i128, lane(v[rm], i, de) as i128);
                    let mut s = if opc == 4 { a + b } else { a - b };
                    if u != 0 { s += 1i128 << (ne - 1); }
                    r = set_lane(r, base + i, ne, ((s >> ne) as u128) & mask(ne));
                }
                self.vr[rd] = r; return true;
            }
            let mut r = 0u128;
            for i in 0..n {
                let b = ext(lane(v[rm], base + i, es));
                let aw = if opc == 1 || opc == 3 { lane(v[rn], i, de) as i128 } else { ext(lane(v[rn], base + i, es)) };
                let d = lane(v[rd], i, de) as i128;
                let abd = if aw > b { aw - b } else { b - aw };
                let s = match opc {
                    0 | 1 => aw + b, 2 | 3 => aw - b, 7 => abd, 5 => d + abd,
                    8 => d + aw * b, 10 => d - aw * b, 12 => aw * b,
                    _ => return false,
                };
                r = set_lane(r, i, de, (s as u128) & mask(de));
            }
            self.vr[rd] = r; return true;
        }
        // integer three-same pairwise / misc
        if insn & 0x9F20_0400 == 0x0E20_0400 {
            let es = 8 << ((insn >> 22) & 3);
            let opc = (insn >> 11) & 31;
            let n = width / es;
            let half = n / 2;
            if es == 64 && q == 0 { return false; }
            let ext = |x: u128| if u != 0 { x as i128 } else { sx(x, es) };
            let m = mask(es);
            let pair = |f: &dyn Fn(i128, i128) -> i128| {
                let mut r = 0u128;
                for i in 0..n {
                    let src = if i < half { v[rn] } else { v[rm] };
                    let j = (i % half) * 2;
                    r = set_lane(r, i, es, (f(ext(lane(src, j, es)), ext(lane(src, j + 1, es))) as u128) & m);
                }
                r
            };
            let r = match opc {
                0x17 if u == 0 => pair(&|a, b| a + b),
                0x15 => pair(&|a, b| if a < b { a } else { b }),
                0x14 => pair(&|a, b| if a > b { a } else { b }),
                0x00 => { let mut r = 0u128; for i in 0..n { r = set_lane(r, i, es, (((ext(lane(v[rn], i, es)) + ext(lane(v[rm], i, es))) >> 1) as u128) & m); } r }
                0x0F => {
                    let mut r = 0u128;
                    for i in 0..n {
                        let (a, b) = (ext(lane(v[rn], i, es)), ext(lane(v[rm], i, es)));
                        r = set_lane(r, i, es, ((lane(v[rd], i, es) as i128 + if a > b { a - b } else { b - a }) as u128) & m);
                    }
                    r
                }
                _ => return false,
            };
            self.vr[rd] = clear_hi(r); return true;
        }
        // two-register misc FP (a=0 forms and FRECPE/FRSQRTE): FRINTN/A/M/X, FCVTN/M/A{S,U}, SCVTF/UCVTF, FRECPE/FRSQRTE
        if insn & 0x9F3E_0C00 == 0x0E20_0800 {
            let size = (insn >> 22) & 3;
            let opc = (insn >> 12) & 0x1F;
            let a = size >> 1;
            if (0x18..=0x1D).contains(&opc) && (a == 0 || opc == 0x1D) && !(a == 0 && opc == 0x1D && false) {
                let es = if size & 1 != 0 { 64 } else { 32 };
                if es == 64 && q == 0 { return false; }
                let n = width / es;
                let mut r = 0u128;
                for i in 0..n {
                    match fp_misc_elem(u, a, opc, es, lane(v[rn], i, es)) { Some(o) => r = set_lane(r, i, es, o), None => return false }
                }
                self.vr[rd] = clear_hi(r); return true;
            }
        }
        // scalar two-register misc FP: FCVTN/P/M/A{S,U}, FRECPE/FRSQRTE (01 U 11110 a sz 10000 opc 10 Rn Rd)
        if insn & 0xDF3E_0C00 == 0x5E20_0800 {
            let opc = (insn >> 12) & 0x1F;
            let a = (insn >> 23) & 1;
            let es = if (insn >> 22) & 1 != 0 { 64 } else { 32 };
            if matches!((opc, a), (0x1A, _) | (0x1B, 0) | (0x1C, 0) | (0x1D, 1)) {
                match fp_misc_elem(u, a, opc, es, lane(v[rn], 0, es)) { Some(o) => { self.vr[rd] = o; return true; } None => return false }
            }
        }
        // scalar DUP (element): MOV Bd|Hd|Sd|Dd, Vn.T[idx]  (01 0 11110000 imm5 0 0000 1 Rn Rd)
        if insn & 0xFFE0_FC00 == 0x5E00_0400 {
            let imm5 = (insn >> 16) & 31;
            let tz = imm5.trailing_zeros();
            if tz > 3 { return false; }
            let es = 8u32 << tz;
            self.vr[rd] = lane(v[rn], (imm5 >> (tz + 1)) as u32, es) as u128; return true;
        }
        // scalar FP three-same: 01 U 11110 a sz 1 Rm opc(5) 1 Rn Rd  (FABD, FMULX, FRECPS, FRSQRTS, FCMEQ/GE/GT, FACGE/GT)
        if insn & 0xDF20_0400 == 0x5E20_0400 && (insn >> 11) & 0x18 == 0x18 {
            let a = (insn >> 23) & 1;
            let es = if (insn >> 22) & 1 != 0 { 64 } else { 32 };
            let opc = (insn >> 11) & 31;
            let (x, y) = (fget(es, lane(v[rn], 0, es)), fget(es, lane(v[rm], 0, es)));
            let m = if es == 64 { u64::MAX as u128 } else { 0xFFFF_FFFFu128 };
            let out = match (u, a, opc) {
                (1, 1, 0x1A) => fp3_extra(0, es, x, y), (0, 0, 0x1B) => fp3_extra(1, es, x, y),
                (1, 0, 0x1D) => fp3_extra(2, es, x, y), (1, 1, 0x1D) => fp3_extra(3, es, x, y),
                (0, 1, 0x1F) => fp3_extra(4, es, x, y), (0, 0, 0x1F) => fput(es, fsub(2.0, fmul(x, y))),
                (0, 0, 0x1C) => if x == y { m } else { 0 }, (1, 0, 0x1C) => if x >= y { m } else { 0 }, (1, 1, 0x1C) => if x > y { m } else { 0 },
                _ => return false,
            };
            self.vr[rd] = out; return true;
        }
        // scalar D: ADD Dd, Dn, Dm / SHL Dd, Dn, #imm
        if insn & 0xFFE0_FC00 == 0x5EE0_8400 { self.vr[rd] = v[rn].wrapping_add(v[rm]) & M64; return true; }
        if insn & 0xFFC0_FC00 == 0x5F40_5400 { let sh = ((insn >> 16) & 0x7F) - 64; self.vr[rd] = ((v[rn] & M64) << sh) & M64; return true; }
        false
    }

    // ================= emu.js AdvSIMD block =================
    fn advsimd<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<Option<bool>, Exc> {
        let pc = self.pc;
        let next = pc.wrapping_add(4);
        let rd = (insn & 31) as usize;
        let rn = ((insn >> 5) & 31) as usize;
        let rm = ((insn >> 16) & 31) as usize;
        macro_rules! done { () => {{ self.pc = next; return Ok(Some(true)); }}; }
        macro_rules! undef { () => { return self.undef(insn).map(Some) }; }
        let simm = |v: u32, bits: u32| crate::sext(v as u64, bits);

        // LDR (literal, SIMD&FP)
        if insn & 0x3F00_0000 == 0x1C00_0000 {
            let opc = (insn >> 30) & 3;
            if opc == 3 { undef!(); }
            let bytes = [4, 8, 16][opc as usize];
            let addr = pc.wrapping_add(simm((insn >> 5) & 0x7FFFF, 19) << 2);
            self.vr[rd] = self.read_v(h, addr, bytes)?;
            done!();
        }
        // LDR / STR (SIMD&FP), single register
        if insn & 0x3F00_0000 == 0x3C00_0000 || insn & 0x3F00_0000 == 0x3D00_0000 {
            let size = (insn >> 30) & 3;
            let opc = (insn >> 22) & 3;
            let bytes = if size == 0 && opc >= 2 { 16 } else { 1 << size };
            let is_load = opc & 1 == 1;
            let base = self.get(rn as u32, true);
            let mut wb = None;
            let addr;
            if insn & 0x3F00_0000 == 0x3C00_0000 && insn & 0x0020_0C00 == 0x0020_0800 {
                let opt = (insn >> 13) & 7;
                let sh = (insn >> 12) & 1;
                let mut off = self.get(rm as u32, false);
                if opt == 2 { off &= 0xFFFF_FFFF; } else if opt == 6 { off = crate::sext(off & 0xFFFF_FFFF, 32); }
                if sh != 0 { off = off.wrapping_shl(if bytes == 16 { 4 } else { size }); }
                addr = base.wrapping_add(off);
            } else if insn & 0x3F00_0000 == 0x3D00_0000 {
                addr = base.wrapping_add((((insn >> 10) & 0xFFF) * bytes) as u64);
            } else {
                let imm = simm((insn >> 12) & 0x1FF, 9);
                match (insn >> 10) & 3 {
                    0 => addr = base.wrapping_add(imm),
                    1 => { addr = base; wb = Some(base.wrapping_add(imm)); }
                    3 => { addr = base.wrapping_add(imm); wb = Some(addr); }
                    _ => undef!(),
                }
            }
            if is_load { self.vr[rd] = self.read_v(h, addr, bytes)?; } else { let val = self.vr[rd]; self.write_v(h, addr, val, bytes)?; }
            if let Some(w) = wb { self.set(rn as u32, w, true); }
            done!();
        }
        // LDP / STP (SIMD&FP)
        if insn & 0x3A00_0000 == 0x2800_0000 && (insn >> 26) & 1 == 1 {
            let opc = (insn >> 30) & 3;
            if opc == 3 { undef!(); }
            let size: u32 = [4, 8, 16][opc as usize];
            let l = (insn >> 22) & 1;
            let mode = (insn >> 23) & 7;
            let rt2 = ((insn >> 10) & 31) as usize;
            let imm = simm((insn >> 15) & 0x7F, 7).wrapping_mul(size as u64);
            let base = self.get(rn as u32, true);
            if !matches!(mode, 0 | 1 | 2 | 3 | 6 | 7) { undef!(); }
            let addr = base.wrapping_add(imm);
            let (is_pre, is_post) = (mode == 3 || mode == 7, mode == 1 || mode == 5);
            let a0 = if is_post { base } else { addr };
            if l != 0 {
                self.vr[rd] = self.read_v(h, a0, size)?;
                self.vr[rt2] = self.read_v(h, a0.wrapping_add(size as u64), size)?;
            } else {
                let (v1, v2) = (self.vr[rd], self.vr[rt2]);
                self.write_v(h, a0, v1, size)?;
                self.write_v(h, a0.wrapping_add(size as u64), v2, size)?;
            }
            if is_pre || is_post { self.set(rn as u32, addr, true); }
            done!();
        }
        // Below: op0 = x111 plus the LD/ST-structure words; integer loads/stores leave here.
        if (insn >> 25) & 7 != 7 && insn & 0xBE00_0000 != 0x0C00_0000 { return Ok(None); } // + LD/ST structures
        // A view, not a 512-byte copy: every handler reads its sources before writing its destination.
        let v: &[u128; 32] = unsafe { &*(&self.vr as *const [u128; 32]) };
        let q = (insn >> 30) & 1;
        let u = (insn >> 29) & 1;
        let qm = if q != 0 { u128::MAX } else { M64 };
        // MOVI / MVNI (modified immediate)
        if insn & 0x9F00_0000 == 0x0F00_0000 && (insn >> 19) & 0x1F == 0 && (insn >> 10) & 1 == 1 {
            let cmode = (insn >> 12) & 0xF;
            let imm8 = ((((insn >> 16) & 7) << 5) | ((insn >> 5) & 31)) as u128;
            let mut val: u128;
            if cmode == 0xE || cmode == 0xC {
                val = 0; for i in 0..16 { val |= imm8 << (i * 8); }
            } else if cmode == 0xF {
                val = 0; for j in 0..8 { if (imm8 >> j) & 1 != 0 { val |= 0xFF << (j * 8); } }
                if q != 0 { val |= val << 64; }
            } else if cmode & 0x8 == 0 {
                let e = imm8 << (((cmode >> 1) & 3) * 8);
                val = e | (e << 32); if q != 0 { val |= val << 64; }
            } else if cmode & 0xE == 0x8 {
                let e = imm8 << ((cmode & 1) * 8);
                val = 0; for i in 0..4 { val |= e << (i * 16); }
                if q != 0 { val |= val << 64; }
            } else { undef!(); }
            if cmode != 0xE && u == 1 { val = !val; }
            self.vr[rd] = val & qm;
            done!();
        }
        // shift by immediate
        if insn & 0x9F00_0000 == 0x0F00_0000 && (insn >> 19) & 0xF != 0 && (insn >> 10) & 1 == 1 {
            let immh = (insn >> 19) & 0xF;
            let imm = (insn >> 16) & 0x7F;
            let opc = (insn >> 11) & 0x1F;
            let es: u32 = if immh >= 8 { 64 } else if immh >= 4 { 32 } else if immh >= 2 { 16 } else { 8 };
            let em = mask(es);
            let sign_b: i128 = 1i128 << (es - 1);
            let to_s = |x: u128| sx(x, es);
            let (src, dst) = (v[rn], v[rd]);
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let result: u128;
            if matches!(opc, 0 | 2 | 4 | 6 | 8) {
                let s = 2 * es - imm;
                let round: i128 = 1i128 << (s - 1);
                let mut r = 0u128;
                for i in 0..lanes {
                    let a = lane(src, i, es);
                    let d = lane(dst, i, es);
                    let sh_u = a >> s;
                    let sh_s = ((to_s(a) >> s) as u128) & em;
                    let sh_ur = ((a as i128 + round) >> s) as u128;
                    let sh_sr = (((to_s(a) + round) >> s) as u128) & em;
                    let out = match opc {
                        0 => if u != 0 { sh_u } else { sh_s },
                        2 => d.wrapping_add(if u != 0 { sh_u } else { sh_s }) & em,
                        4 => if u != 0 { sh_ur } else { sh_sr },
                        6 => d.wrapping_add(if u != 0 { sh_ur } else { sh_sr }) & em,
                        _ => (d & (em ^ mask(es - s))) | sh_u,
                    };
                    r |= out << (i * es);
                }
                result = r;
            } else if matches!(opc, 10 | 12 | 14) {
                let s = imm - es;
                let mut r = 0u128;
                for i in 0..lanes {
                    let a = lane(src, i, es);
                    let d = lane(dst, i, es);
                    let out = if opc == 10 && u == 0 { (a << s) & em }
                        else if opc == 10 { (d & mask(s)) | ((a << s) & em) }
                        else if opc == 12 && u != 0 { let x = to_s(a) << s; if x < 0 { 0 } else if x > em as i128 { em } else { x as u128 } }
                        else if opc == 14 && u == 0 { let x = to_s(a) << s; ((x.clamp(-sign_b, sign_b - 1)) as u128) & em }
                        else if opc == 14 { let x = a << s; if x > em { em } else { x } }
                        else { undef!() };
                    r |= out << (i * es);
                }
                result = r;
            } else if (16..=19).contains(&opc) {
                let s = 2 * es - imm;
                let sb = 2 * es;
                let sem = mask(sb);
                let round: i128 = 1i128 << (s - 1);
                let lanes = 64 / es;
                let src_lanes = if q != 0 { 2 * lanes } else { lanes };
                let sat_s = |x: i128| (x.clamp(-sign_b, sign_b - 1) as u128) & em;
                let sat_u0 = |x: i128| if x < 0 { 0 } else if x > em as i128 { em } else { x as u128 };
                let mut half = 0u128;
                for i in 0..src_lanes {
                    let a = (src >> ((i * 2 * es).min(127))) & sem;
                    let a = if i * 2 * es >= 128 { 0 } else { a };
                    let sv = sx(a, sb);
                    let out = match (opc, u) {
                        (16, 0) => (a >> s) & em,
                        (16, _) => sat_u0(sv >> s),
                        (17, 0) => (a.wrapping_add(round as u128) >> s) & em,
                        (17, _) => sat_u0(sv.wrapping_add(round) >> s),
                        (18, 0) => sat_s(sv >> s),
                        (18, _) => { let x = a >> s; if x > em { em } else { x } }
                        (_, 0) => sat_s(sv.wrapping_add(round) >> s),
                        _ => { let x = a.wrapping_add(round as u128) >> s; if x > em { em } else { x } }
                    };
                    half |= out.checked_shl(i * es).unwrap_or(0);
                }
                result = if q != 0 { (dst & M64) | (half << 64) } else { half };
            } else if opc == 20 {
                let s = imm - es;
                let dem = mask(2 * es);
                let lanes = 64 / es;
                let off = if q != 0 { 64 } else { 0 };
                let mut r = 0u128;
                for i in 0..lanes {
                    let a = (src >> (off + i * es)) & em;
                    let x = if u != 0 { a } else { to_s(a) as u128 };
                    r |= ((x << s) & dem).checked_shl(i * 2 * es).unwrap_or(0);
                }
                result = r;
            } else { undef!(); }
            self.vr[rd] = result;
            done!();
        }
        // load/store MULTIPLE structures
        if insn & 0xBF00_0000 == 0x0C00_0000 && (insn >> 21) & 1 == 0 {
            let l = (insn >> 22) & 1;
            let post = (insn >> 23) & 1;
            let opc = (insn >> 12) & 0xF;
            let size = (insn >> 10) & 3;
            let nregs = match opc { 0 | 2 => 4, 4 | 6 => 3, 7 => 1, _ => 2 };
            let nstruct = match opc { 0 => 4, 4 => 3, 8 => 2, _ => 1 };
            let es = 8 << size;
            let eb = es / 8;
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let em = mask(es);
            if size == 3 && q == 0 && nstruct > 1 { undef!(); }   // LD2/3/4 and ST2/3/4 reserve 1D; LD1/ST1 with 2-4 registers allow it
            let addr = self.get(rn as u32, true);
            let total = (nregs * lanes * eb) as u64;
            let elem = |j: u32, i: u32| addr.wrapping_add(((if nstruct == 1 { i * lanes + j } else { j * nstruct + i }) * eb) as u64);
            if l != 0 {
                let mut nv = [0u128; 4];
                for j in 0..lanes { for i in 0..nregs { nv[i as usize] |= (self.read_v(h, elem(j, i), eb)? & em) << (j * es); } }
                for i in 0..nregs { self.vr[(rd + i as usize) & 31] = nv[i as usize]; }
            } else {
                for j in 0..lanes { for i in 0..nregs {
                    let val = (self.vr[(rd + i as usize) & 31] >> (j * es)) & em;
                    self.write_v(h, elem(j, i), val, eb)?;
                } }
            }
            if post != 0 { let inc = if rm == 31 { total } else { self.get(rm as u32, false) }; self.set(rn as u32, addr.wrapping_add(inc), true); }
            done!();
        }
        // three-same LOGICAL
        if insn & 0x9F00_0000 == 0x0E00_0000 && insn & 0xF800 == 0x1800 && (insn >> 21) & 1 == 1 {
            let sel = (insn >> 22) & 3;
            let (a, b, d) = (v[rn], v[rm], v[rd]);
            let r = if u == 0 { match sel { 0 => a & b, 1 => a & !b, 2 => a | b, _ => a | !b } }
                else { match sel { 0 => a ^ b, 1 => (a & b) | (d & !b), 2 => (d & a) | (!d & b), _ => (a & !b) | (d & b) } };
            self.vr[rd] = r & qm;
            done!();
        }
        // ADD / SUB (vector)
        if insn & 0x9F00_0000 == 0x0E00_0000 && insn & 0xF800 == 0x8000 && (insn >> 21) & 1 == 1 {
            let es = 8 << ((insn >> 22) & 3);
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let em = mask(es);
            let mut r = 0u128;
            for i in 0..lanes {
                let (a, b) = (lane(v[rn], i, es), lane(v[rm], i, es));
                r |= (if u != 0 { a.wrapping_sub(b) } else { a.wrapping_add(b) } & em) << (i * es);
            }
            self.vr[rd] = r;
            done!();
        }
        // three-same compares / min / max / abd / mul
        if insn & 0x9F00_0000 == 0x0E00_0000 && (insn >> 21) & 1 == 1 && matches!((insn >> 10) & 0x3F, 13 | 15 | 25 | 27 | 29 | 35 | 37 | 39) {
            let es = 8 << ((insn >> 22) & 3);
            let opc = (insn >> 10) & 0x3F;
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let em = mask(es);
            let s = |x: u128| sx(x, es);
            let mut r = 0u128;
            for i in 0..lanes {
                let (a, b) = (lane(v[rn], i, es), lane(v[rm], i, es));
                let out = match opc {
                    13 => if if u != 0 { a > b } else { s(a) > s(b) } { em } else { 0 },
                    15 => if if u != 0 { a >= b } else { s(a) >= s(b) } { em } else { 0 },
                    35 => if if u != 0 { a == b } else { a & b != 0 } { em } else { 0 },
                    25 => if u != 0 { a.max(b) } else if s(a) > s(b) { a } else { b },
                    27 => if u != 0 { a.min(b) } else if s(a) < s(b) { a } else { b },
                    29 => { let d = if u != 0 { a.abs_diff(b) as i128 } else { s(a) - s(b) }; (d.unsigned_abs()) & em }
                    37 => { let cur = lane(v[rd], i, es); let p = a.wrapping_mul(b); (if u != 0 { cur.wrapping_sub(p) } else { cur.wrapping_add(p) }) & em }
                    _ => a.wrapping_mul(b) & em,
                };
                r |= out << (i * es);
            }
            self.vr[rd] = r & qm;
            done!();
        }
        // three-same SHIFT BY REGISTER
        if insn & 0x9F00_0000 == 0x0E00_0000 && (insn >> 21) & 1 == 1 && (insn >> 10) & 1 == 1 && matches!((insn >> 11) & 0x1F, 8..=11) {
            let es = 8 << ((insn >> 22) & 3);
            let opc5 = (insn >> 11) & 0x1F;
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let em = mask(es);
            let sign_b: i128 = 1i128 << (es - 1);
            let sat = opc5 == 9 || opc5 == 11;
            let rnd = opc5 == 10 || opc5 == 11;
            let mut r = 0u128;
            for i in 0..lanes {
                let (a, b) = (lane(v[rn], i, es), lane(v[rm], i, es));
                let sb = (b & 0xFF) as u8 as i8 as i32;
                let sa = sx(a, es);
                let out = if sb >= 0 {
                    let sb = sb as u32;
                    if !sat { if sb >= es { 0 } else { (a << sb) & em } }
                    else if u != 0 { if a == 0 { 0 } else if sb >= es { em } else { let x = a << sb; if x > em { em } else { x } } }
                    else if sa == 0 { 0 }
                    else if sb >= es { ((if sa < 0 { -sign_b } else { sign_b - 1 }) as u128) & em }
                    else { ((sa << sb).clamp(-sign_b, sign_b - 1) as u128) & em }
                } else {
                    let n = (-sb) as u32;
                    if u != 0 {
                        if rnd { if n >= 128 { 0 } else { ((a + (1u128 << (n - 1))) >> n) & em } }
                        else if n >= es { 0 } else { (a >> n) & em }
                    } else if rnd {
                        if n > 64 { 0 } else { (((sa + (1i128 << (n - 1))) >> n) as u128) & em }
                    } else if n >= es { if sa < 0 { em } else { 0 } }
                    else { ((sa >> n) as u128) & em }
                };
                r |= out << (i * es);
            }
            self.vr[rd] = r & qm;
            done!();
        }
        // reductions: ADDV / [SU]ADDLV / [SU]MINV / [SU]MAXV
        if insn & 0x9F00_0000 == 0x0E00_0000 && (insn >> 17) & 0x1F == 0x18 && (insn >> 10) & 3 == 2 {
            let es = 8 << ((insn >> 22) & 3);
            let opc = (insn >> 12) & 0x1F;
            let lanes = (if q != 0 { 128 } else { 64 }) / es;
            let em = mask(es);
            let r = match opc {
                0x1B => { let mut s = 0u128; for i in 0..lanes { s = s.wrapping_add(lane(v[rn], i, es)); } s & em }
                0x03 => {
                    let mut s = 0i128;
                    for i in 0..lanes { let l = lane(v[rn], i, es); s += if u != 0 { l as i128 } else { sx(l, es) }; }
                    (s as u128) & mask(es * 2)
                }
                0x1A | 0x0A => {
                    let is_min = opc == 0x1A;
                    let mut best: Option<(i128, u128)> = None;
                    for i in 0..lanes {
                        let l = lane(v[rn], i, es);
                        let key = if u != 0 { l as i128 } else { sx(l, es) };
                        if best.map_or(true, |(k, _)| if is_min { key < k } else { key > k }) { best = Some((key, l)); }
                    }
                    best.unwrap().1
                }
                _ => undef!(),
            };
            self.vr[rd] = r;
            done!();
        }
        if insn & 0xFFFF_FC00 == 0x9E67_0000 { self.vr[rd] = self.get(rn as u32, false) as u128; done!(); }
        if insn & 0xFFFF_FC00 == 0x5EF1_B800 { self.vr[rd] = ((v[rn] & M64) + (v[rn] >> 64)) & M64; done!(); }
        if insn & 0xFFFF_FC00 == 0x9E66_0000 { self.set(rd as u32, v[rn] as u64, false); done!(); }
        if insn & 0xFFFF_FC00 == 0x1EE7_0000 { self.vr[rd] = (self.get(rn as u32, false) & 0xFFFF) as u128; done!(); }
        if insn & 0xFFFF_FC00 == 0x9EE7_0000 { self.vr[rd] = (self.get(rn as u32, false) & 0xFFFF) as u128; done!(); }
        if insn & 0xFFFF_FC00 == 0x1EE6_0000 || insn & 0xFFFF_FC00 == 0x9EE6_0000 { self.set(rd as u32, (v[rn] & 0xFFFF) as u64, false); done!(); }
        if insn & 0xFFFF_FC00 == 0x1E27_0000 { self.vr[rd] = (self.get(rn as u32, false) & 0xFFFF_FFFF) as u128; done!(); }
        if insn & 0xFFFF_FC00 == 0x1E26_0000 { self.set(rd as u32, (v[rn] & M32) as u64, false); done!(); }
        if insn & 0xFFFF_FC00 == 0x1E20_4000 { self.vr[rd] = v[rn] & M32; done!(); }
        if insn & 0xFFFF_FC00 == 0x1E60_4000 { self.vr[rd] = v[rn] & M64; done!(); }
        // scalar floating point
        if insn & 0x7F00_0000 == 0x1E00_0000 {
            let ty = (insn >> 22) & 3;
            if ty == 2 { undef!(); }
            let is_d = ty == 1;
            let sf = insn >> 31;
            let es: u32 = match ty { 0 => 32, 1 => 64, _ => 16 };
            let em: u128 = mask(es);
            let sgn: u128 = 1u128 << (es - 1);
            // half-precision FCVT to/from single/double: ty 3 <-> opcode bits
            if insn & 0x7FFF_FC00 == 0x1EE2_4000 { self.vr[rd] = b32(f16b(v[rn] & 0xFFFF)); done!(); }
            if insn & 0x7FFF_FC00 == 0x1EE2_C000 { self.vr[rd] = b64(f16b(v[rn] & 0xFFFF)); done!(); }
            if insn & 0x7FFF_FC00 == 0x1E23_C000 { self.vr[rd] = b16(f32b(v[rn] & M32)); done!(); }
            if insn & 0x7FFF_FC00 == 0x1E63_C000 { self.vr[rd] = b16(f64b(v[rn] & M64)); done!(); }
            let get = |r: usize| fget(es, v[r] & em);
            let put = |x: f64| fput(es, x);
            let low = (insn >> 10) & 3;
            let opc4 = (insn >> 12) & 0xF;
            if low == 2 {
                let (a, b) = (get(rn), get(rm));
                let r = match opc4 {
                    0 => fmul(a, b), 1 => fdiv(a, b), 2 => fadd(a, b), 3 => fsub(a, b),
                    4 => js_max(a, b), 5 => js_min(a, b),
                    6 => crate::neon::nm(a, b, true), 7 => crate::neon::nm(a, b, false), 8 => -fmul(a, b),
                    _ => undef!(),
                };
                self.vr[rd] = put(r);
                done!();
            }
            if low == 3 {
                self.vr[rd] = (if self.cond_holds(opc4) { v[rn] } else { v[rm] }) & em;
                done!();
            }
            // Bit 3 means "compare with zero" in FCMP only; in FCCMP it is the N bit of the immediate flags.
            let cmp = |m: &mut Machine| {
                let a = get(rn);
                let b = if low != 1 && (insn >> 3) & 1 == 1 { 0.0 } else { get(rm) };
                let (n, z, c, vv) = if a.is_nan() || b.is_nan() { (0, 0, 1, 1) } else if a == b { (0, 1, 1, 0) } else if a < b { (1, 0, 0, 0) } else { (0, 0, 1, 0) };
                m.fk = 0; m.nf = n; m.zf = z; m.cf = c; m.vf = vv;
            };
            if low == 1 {
                if self.cond_holds(opc4) { cmp(self); }
                else { self.set_nzcv(insn & 0xF); }
                done!();
            }
            if opc4 == 2 { cmp(self); done!(); }
            let base = if ty == 3 { insn & 0xFF3F_FC00 } else { insn & 0xFFFF_FC00 };
            let base_n = base & 0x7FFF_FFFF;
            let cvt = match base_n {
                0x1E20_0000 | 0x1E60_0000 => Some((0, true)), 0x1E21_0000 | 0x1E61_0000 => Some((0, false)),
                0x1E28_0000 | 0x1E68_0000 => Some((1, true)), 0x1E29_0000 | 0x1E69_0000 => Some((1, false)),
                0x1E30_0000 | 0x1E70_0000 => Some((2, true)), 0x1E31_0000 | 0x1E71_0000 => Some((2, false)),
                0x1E38_0000 | 0x1E78_0000 => Some((3, true)), 0x1E39_0000 | 0x1E79_0000 => Some((3, false)),
                0x1E24_0000 | 0x1E64_0000 => Some((4, true)), 0x1E25_0000 | 0x1E65_0000 => Some((4, false)),
                _ => None,
            };
            if let Some((mode, signed)) = cvt {
                let bits = if sf != 0 { 64 } else { 32 };
                let val = fp_to_int(get(rn), mode, signed, bits);
                self.set(rd as u32, val as u64, false);
                done!();
            }
            if matches!(base, 0x1E22_0000 | 0x1E62_0000 | 0x9E22_0000 | 0x9E62_0000) {
                let raw = self.get(rn as u32, false);
                let sv = if sf != 0 { raw as i64 } else { raw as u32 as i32 as i64 };
                self.vr[rd] = put(sv as f64);
                done!();
            }
            if matches!(base, 0x1E23_0000 | 0x1E63_0000 | 0x9E23_0000 | 0x9E63_0000) {
                let raw = self.get(rn as u32, false);
                self.vr[rd] = put(if sf != 0 { raw as f64 } else { (raw as u32) as f64 });
                done!();
            }
            if base == 0x1E22_C000 { self.vr[rd] = b64(f32b(v[rn] & M32)); done!(); }
            if base == 0x1E62_4000 { self.vr[rd] = b32(f64b(v[rn] & M64)); done!(); }
            if base == 0x1E20_C000 || base == 0x1E60_C000 { self.vr[rd] = v[rn] & (sgn - 1); done!(); }
            if base == 0x1E21_4000 || base == 0x1E61_4000 { self.vr[rd] = (v[rn] ^ sgn) & em; done!(); }
            if base == 0x1E21_C000 || base == 0x1E61_C000 { self.vr[rd] = put(fsqrt(get(rn))); done!(); }
            let frint = match base {
                0x1E24_4000 | 0x1E64_4000 => Some(0), 0x1E24_C000 | 0x1E64_C000 => Some(1), 0x1E25_4000 | 0x1E65_4000 => Some(2),
                0x1E25_C000 | 0x1E65_C000 => Some(3), 0x1E26_4000 | 0x1E66_4000 => Some(4),
                0x1E27_4000 | 0x1E67_4000 | 0x1E27_C000 | 0x1E67_C000 => Some(0), _ => None,
            };
            if let Some(m) = frint { self.vr[rd] = put(round_mode(get(rn), m)); done!(); }
            undef!();
        }
        // FP 3-source
        if insn & 0x7F00_0000 == 0x1F00_0000 {
            let ty = (insn >> 22) & 3;
            if ty == 2 { undef!(); }
            let es3: u32 = match ty { 0 => 32, 1 => 64, _ => 16 };
            let ra = ((insn >> 10) & 31) as usize;
            let get = |r: usize| fget(es3, v[r] & mask(es3));
            // FMADD a+n*m, FMSUB a-n*m, FNMADD -a-n*m, FNMSUB -a+n*m (o1 = bit 21, o0 = bit 15)
            let (o1, o0) = ((insn >> 21) & 1, (insn >> 15) & 1);
            let (n, a) = (get(rn), get(ra));
            let r = crate::neon::fma(es3, if o1 == 1 { -a } else { a }, if o1 != o0 { -n } else { n }, get(rm));
            self.vr[rd] = fput(es3, r);
            done!();
        }
        // AES
        if matches!(insn & 0xFFFF_FC00, 0x4E28_4800 | 0x4E28_5800 | 0x4E28_6800 | 0x4E28_7800) {
            let (sb, isb) = aes_tables();
            let bytes = |x: u128| x.to_le_bytes();
            let opc = ((insn >> 12) & 7) - 4;
            let mut st = bytes(v[rd]);
            let key = bytes(v[rn]);
            if opc <= 1 {
                for i in 0..16 { st[i] ^= key[i]; }
                let bx = if opc == 0 { sb } else { isb };
                for b in st.iter_mut() { *b = bx[*b as usize]; }
                let sr: [usize; 16] = if opc == 0 { [0, 5, 10, 15, 4, 9, 14, 3, 8, 13, 2, 7, 12, 1, 6, 11] } else { [0, 13, 10, 7, 4, 1, 14, 11, 8, 5, 2, 15, 12, 9, 6, 3] };
                let old = st;
                for i in 0..16 { st[i] = old[sr[i]]; }
            } else {
                let s = key;
                let c: [u32; 4] = if opc == 2 { [2, 3, 1, 1] } else { [14, 11, 13, 9] };
                for col in 0..4 {
                    let a = [s[4 * col] as u32, s[4 * col + 1] as u32, s[4 * col + 2] as u32, s[4 * col + 3] as u32];
                    st[4 * col] = (gmul(a[0], c[0]) ^ gmul(a[1], c[1]) ^ gmul(a[2], c[2]) ^ gmul(a[3], c[3])) as u8;
                    st[4 * col + 1] = (gmul(a[0], c[3]) ^ gmul(a[1], c[0]) ^ gmul(a[2], c[1]) ^ gmul(a[3], c[2])) as u8;
                    st[4 * col + 2] = (gmul(a[0], c[2]) ^ gmul(a[1], c[3]) ^ gmul(a[2], c[0]) ^ gmul(a[3], c[1])) as u8;
                    st[4 * col + 3] = (gmul(a[0], c[1]) ^ gmul(a[1], c[2]) ^ gmul(a[2], c[3]) ^ gmul(a[3], c[0])) as u8;
                }
            }
            self.vr[rd] = u128::from_le_bytes(st);
            done!();
        }
        // CNT
        if insn & 0xBFFF_FC00 == 0x0E20_5800 {
            let n = if q != 0 { 16 } else { 8 };
            let mut b = v[rn].to_le_bytes();
            for (i, x) in b.iter_mut().enumerate() { *x = if i < n { x.count_ones() as u8 } else { 0 }; }
            self.vr[rd] = u128::from_le_bytes(b);
            done!();
        }
        if insn & 0xFF00_0000 == 0x5E00_0000 && (insn >> 10) & 3 == 0 {
            if self.sha_r(insn) { done!(); }
            undef!();
        }
        // load/store SINGLE structure + replicate
        if insn & 0xBF00_0000 == 0x0D00_0000 {
            let post = (insn >> 23) & 1;
            let l = (insn >> 22) & 1;
            let r_ = (insn >> 21) & 1;
            let opc = (insn >> 12) & 0xF;
            let size = (insn >> 10) & 3;
            let nstruct = (if opc & 2 != 0 { 2 } else { 0 }) + if r_ != 0 { 2 } else { 1 };
            let addr = self.get(rn as u32, true);
            let total;
            if opc >= 12 {
                if l == 0 || opc & 1 != 0 { undef!(); }
                let es = 8 << size;
                let eb = es / 8;
                let lanes = (if q != 0 { 128 } else { 64 }) / es;
                let val = self.read_v(h, addr, eb)?;
                for s in 0..nstruct {
                    let mut r = 0u128;
                    for i in 0..lanes { r |= val << (i * es); }
                    self.vr[(rd + s as usize) & 31] = r;
                }
                total = nstruct * eb;
            } else {
                let t = opc >> 2;
                let s_ = opc & 1;
                let (es, index);
                if t < 2 {
                    if size & ((1 << t) - 1) != 0 { undef!(); }
                    es = 8 << t; index = (s_ << (2 - t)) | (size >> t);
                } else {
                    if size > 1 || (size == 1 && s_ != 0) { undef!(); }
                    es = if size == 1 { 64 } else { 32 }; index = s_;
                }
                let eb = es / 8;
                let em = mask(es);
                for s in 0..nstruct {
                    let a2 = addr.wrapping_add((s * eb) as u64);
                    let reg = (rd + s as usize) & 31;
                    if l != 0 {
                        let val = self.read_v(h, a2, eb)?;
                        self.vr[reg] = (self.vr[reg] & !(em << (index * es))) | ((val & em) << (index * es));
                    } else {
                        let val = (self.vr[reg] >> (index * es)) & em;
                        self.write_v(h, a2, val, eb)?;
                    }
                }
                total = nstruct * eb;
            }
            if post != 0 { let inc = if rm == 31 { total as u64 } else { self.get(rm as u32, false) }; self.set(rn as u32, addr.wrapping_add(inc), true); }
            done!();
        }
        // two-register miscellaneous
        if insn & 0x9F3E_0C00 == 0x0E20_0800 && (insn >> 12) & 0x1F != 0 {
            let size = (insn >> 22) & 3;
            let opc = (insn >> 12) & 0x1F;
            if (8..=11).contains(&opc) {
                if u != 0 && opc == 10 { undef!(); }
                let es = 8 << size;
                let lanes = (if q != 0 { 128 } else { 64 }) / es;
                let em = mask(es);
                let mut r = 0u128;
                for i in 0..lanes {
                    let s = sx(lane(v[rn], i, es), es);
                    let out = if u == 0 {
                        match opc { 8 => if s > 0 { em } else { 0 }, 9 => if s == 0 { em } else { 0 }, 10 => if s < 0 { em } else { 0 }, _ => (s.unsigned_abs()) & em }
                    } else {
                        match opc { 8 => if s >= 0 { em } else { 0 }, 9 => if s <= 0 { em } else { 0 }, _ => ((-s) as u128) & em }
                    };
                    r |= out << (i * es);
                }
                self.vr[rd] = r & qm;
                done!();
            }
            if (12..=15).contains(&opc) {
                if size < 2 || (size == 3 && q == 0) { undef!(); }
                if u != 0 && opc == 14 { undef!(); }
                let es = if size == 3 { 64 } else { 32 };
                let lanes = (if q != 0 { 128 } else { 64 }) / es;
                let em = mask(es);
                let mut r = 0u128;
                for i in 0..lanes {
                    let bits = lane(v[rn], i, es);
                    let out = if opc == 15 {
                        if u != 0 { bits ^ (1u128 << (es - 1)) } else { bits & mask(es - 1) }
                    } else {
                        let x = fget(es, bits);
                        let t = if u == 0 { match opc { 12 => x > 0.0, 13 => x == 0.0, _ => x < 0.0 } } else if opc == 12 { x >= 0.0 } else { x <= 0.0 };
                        if t { em } else { 0 }
                    };
                    r |= out << (i * es);
                }
                self.vr[rd] = r & qm;
                done!();
            }
            if matches!(opc, 24 | 25 | 26 | 27 | 31) {
                if size < 2 || (size == 3 && q == 0) { undef!(); }
                if opc == 24 && u != 0 { undef!(); }
                if opc == 31 && u == 0 { undef!(); }
                let es = if size == 3 { 64 } else { 32 };
                let lanes = (if q != 0 { 128 } else { 64 }) / es;
                let em = mask(es);
                let set_f = |x: f64| fput(es, x);
                let rne = |x: f64| { if x.is_nan() { return qn(x); } let f = x.floor(); let d = x - f; if d > 0.5 { f + 1.0 } else if d < 0.5 { f } else if (f % 2.0).abs() == 0.0 { f } else { f + 1.0 } };
                let mut r = 0u128;
                for i in 0..lanes {
                    let x = fget(es, lane(v[rn], i, es));
                    let out = if opc == 26 || opc == 27 {
                        let fl = if opc == 26 { fceil(x) } else { ftrunc(x) };
                        let qv: i128 = if x.is_nan() { 0 } else if u == 0 {
                            let (mn, mx) = (-(1i128 << (es - 1)), (1i128 << (es - 1)) - 1);
                            (if fl == f64::INFINITY { mx } else if fl == f64::NEG_INFINITY { mn } else { fl as i128 }).clamp(mn, mx)
                        } else {
                            let mx = (1i128 << es) - 1;
                            if fl == f64::INFINITY { mx } else if fl < 0.0 { 0 } else { (fl as i128).min(mx) }
                        };
                        (qv as u128) & em
                    } else if opc == 31 { set_f(fsqrt(x)) }
                    else {
                        let fl = if opc == 24 { fceil(x) } else if opc == 25 && u == 0 { ftrunc(x) } else { rne(x) };
                        set_f(fl)
                    };
                    r |= out << (i * es);
                }
                self.vr[rd] = r & qm;
                done!();
            }
            undef!();
        }
        // PMULL / PMULL2
        if insn & 0x3F00_FC00 == 0x0E00_E000 {
            let size = (insn >> 22) & 3;
            let hi = q == 1;
            let clmul = |mut a: u128, mut b: u128| { let mut r = 0u128; while b != 0 { if b & 1 != 0 { r ^= a; } a <<= 1; b >>= 1; } r };
            if size == 3 {
                let (a, b) = if hi { (v[rn] >> 64, v[rm] >> 64) } else { (v[rn] & M64, v[rm] & M64) };
                self.vr[rd] = clmul(a, b);
            } else if size == 0 {
                let off = if hi { 64 } else { 0 };
                let mut r = 0u128;
                for i in 0..8 { r |= clmul((v[rn] >> (off + 8 * i)) & 0xFF, (v[rm] >> (off + 8 * i)) & 0xFF) << (16 * i); }
                self.vr[rd] = r;
            } else { undef!(); }
            done!();
        }
        if insn & 0xFFFF_FC00 == 0x5E28_2800 {
            let ss0 = |x: u32| x.rotate_right(7) ^ x.rotate_right(18) ^ (x >> 3);
            let mut o = [0u32; 4];
            for j in 0..4u32 { o[j as usize] = w32(v[rd], j).wrapping_add(ss0(if j < 3 { w32(v[rd], j + 1) } else { w32(v[rn], 0) })); }
            self.vr[rd] = from_w32(o);
            done!();
        }
        if insn & 0xFFFF_FC00 == 0x5E28_0800 { self.vr[rd] = (w32(v[rn], 0).rotate_left(30)) as u128; done!(); }
        if insn & 0xFFFF_FC00 == 0x5E28_1800 {
            let (a, c) = (v[rd], v[rn]);
            let o0 = (w32(a, 0) ^ w32(c, 1)).rotate_left(1);
            self.vr[rd] = from_w32([o0, (w32(a, 1) ^ w32(c, 2)).rotate_left(1), (w32(a, 2) ^ w32(c, 3)).rotate_left(1), (w32(a, 3) ^ o0).rotate_left(1)]);
            done!();
        }
        // REV32 / REV64
        if insn & 0xBFF3_FC00 == 0x2E20_0800 || insn & 0xBFF3_FC00 == 0x0E20_0800 {
            let size = (insn >> 22) & 3;
            if u == 1 && size > 1 { undef!(); }
            if u == 0 && size > 2 { undef!(); }
            let unit = if u == 1 { 4 } else { 8 };
            let total = if q != 0 { 16 } else { 8 };
            let src = v[rn].to_le_bytes();
            let mut out = [0u8; 16];
            let mut base = 0;
            while base < total { for i in 0..unit { out[base + unit - 1 - i] = src[base + i]; } base += unit; }
            self.vr[rd] = u128::from_le_bytes(out);
            done!();
        }
        // TBL / TBX
        if insn & 0xBFE0_8C00 == 0x0E00_0000 {
            let len = ((insn >> 13) & 3) as usize;
            let tbx = (insn >> 12) & 1;
            let mut table = [0u8; 64];
            for r in 0..=len { table[r * 16..r * 16 + 16].copy_from_slice(&v[(rn + r) & 31].to_le_bytes()); }
            let tl = (len + 1) * 16;
            let idx = v[rm].to_le_bytes();
            let old = v[rd].to_le_bytes();
            let n = if q != 0 { 16 } else { 8 };
            let mut out = [0u8; 16];
            for i in 0..n { out[i] = if (idx[i] as usize) < tl { table[idx[i] as usize] } else if tbx != 0 { old[i] } else { 0 }; }
            self.vr[rd] = u128::from_le_bytes(out);
            done!();
        }
        // EXT
        if insn & 0xBFE0_8400 == 0x2E00_0000 {
            let imm4 = ((insn >> 11) & 0xF) as usize;
            let size = if q != 0 { 16 } else { 8 };
            if imm4 + size > 2 * size { undef!(); } // emu.js throws on this word
            let mut cat = [0u8; 32];
            cat[..size].copy_from_slice(&v[rn].to_le_bytes()[..size]);
            cat[size..2 * size].copy_from_slice(&v[rm].to_le_bytes()[..size]);
            let mut out = [0u8; 16];
            for i in 0..size { out[i] = if imm4 + i < 2 * size { cat[imm4 + i] } else { 0 }; }
            self.vr[rd] = u128::from_le_bytes(out);
            done!();
        }
        // DUP (element)
        if insn & 0xBFE0_FC00 == 0x0E00_0400 {
            let imm5 = (insn >> 16) & 31;
            if imm5 == 0 { undef!(); } // emu.js never terminates on this word
            let tz = imm5.trailing_zeros();
            let es = 8 << tz;
            let val = lane(v[rn], imm5 >> (tz + 1), es);
            let lanes = ((if q != 0 { 128 } else { 64 }) + es - 1) / es; // emu.js: 64/128 = 0.5 runs one lane
            let mut r = 0u128;
            for i in 0..lanes { r |= val << (i * es); }
            self.vr[rd] = r;
            done!();
        }
        // DUP / INS / UMOV+SMOV (general)
        {
            let fam = insn & 0x9F20_FC00;
            if fam == 0x0E00_0C00 || fam == 0x0E00_1C00 || fam == 0x0E00_3C00 {
                let imm5 = (insn >> 16) & 31;
                if imm5 == 0 { undef!(); } // emu.js never terminates on this word
                let tz = imm5.trailing_zeros();
                let es = 8 << tz;
                let idx = imm5 >> (tz + 1);
                let em = mask(es);
                if fam == 0x0E00_0C00 {
                    let val = (self.get(rn as u32, false) as u128) & em;
                    let lanes = ((if q != 0 { 128 } else { 64 }) + es - 1) / es; // see DUP (element)
                    let mut r = 0u128;
                    for i in 0..lanes { r |= val << (i * es); }
                    self.vr[rd] = r;
                } else if fam == 0x0E00_1C00 {
                    let val = (self.get(rn as u32, false) as u128) & em;
                    self.vr[rd] = (v[rd] & !(em.checked_shl(idx * es).unwrap_or(0))) | val.checked_shl(idx * es).unwrap_or(0);
                } else {
                    let mut val = lane(v[rn], idx, es);
                    if u == 1 && es < 128 && (val >> (es - 1)) & 1 != 0 { val |= !em; }
                    self.set(rd as u32, val as u64, false);
                }
                done!();
            }
        }
        Ok(None)
    }
}
