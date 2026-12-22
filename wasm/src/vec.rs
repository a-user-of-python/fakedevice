//! Short cuts for the SIMD&FP words the boot runs most: SHA-256 (iOS hashes every page it maps), the string search idiom and
//! scalar moves and conversions. simd.rs and neon.rs find a word by going through all the forms they know, and work lane by lane on
//! u128; here it is one test and plain words. Each arm gives exactly the result of the general handler (tools/paths_test.cjs).
use crate::simd::fput;
use crate::Machine;

type W4 = [u32; 4];
#[inline(always)] fn w4(x: u128) -> W4 { let (l, h) = (x as u64, (x >> 64) as u64); [l as u32, (l >> 32) as u32, h as u32, (h >> 32) as u32] }
#[inline(always)] fn pack(w: W4) -> u128 { (w[0] as u64 | (w[1] as u64) << 32) as u128 | ((w[2] as u64 | (w[3] as u64) << 32) as u128) << 64 }

/// Four rounds of SHA-256: (abcd, efgh) after them.
#[inline(always)]
fn rounds(abcd: W4, efgh: W4, wk: W4) -> (W4, W4) {
    let ([mut a, mut b, mut c, mut d], [mut e, mut f, mut g, mut h]) = (abcd, efgh);
    for w in wk {
        let t1 = h.wrapping_add(e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25)).wrapping_add(g ^ (e & (f ^ g))).wrapping_add(w);
        let t2 = (a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22)).wrapping_add((a & b) | (c & (a | b)));
        h = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
    }
    ([a, b, c, d], [e, f, g, h])
}

impl Machine {
    /// Runs SIMD&FP data-processing word `w` if it is one of these; it touches only registers and flags, not the PC or icount.
    #[inline(never)]
    pub(crate) fn vec_fast(&mut self, w: u32) -> bool {
        let (rd, rn, rm) = ((w & 31) as usize, (w >> 5 & 31) as usize, (w >> 16 & 31) as usize);
        let n = self.vr[rn];
        if w >> 24 == 0x5E {
            if w & 0xFFFF_FC00 == 0x5E28_2800 {                                                     // SHA256SU0
                let s = |x: u32| x.rotate_right(7) ^ x.rotate_right(18) ^ (x >> 3);
                let (d, n) = (w4(self.vr[rd]), n as u32);
                self.vr[rd] = pack([d[0].wrapping_add(s(d[1])), d[1].wrapping_add(s(d[2])), d[2].wrapping_add(s(d[3])), d[3].wrapping_add(s(n))]);
                return true;
            }
            let op = w & 0xFFE0_FC00;
            if op == 0x5E00_4000 { self.vr[rd] = pack(rounds(w4(self.vr[rd]), w4(n), w4(self.vr[rm])).0); return true; }    // SHA256H
            if op == 0x5E00_5000 { self.vr[rd] = pack(rounds(w4(n), w4(self.vr[rd]), w4(self.vr[rm])).1); return true; }    // SHA256H2
            if op == 0x5E00_6000 {                                                                  // SHA256SU1
                let s = |x: u32| x.rotate_right(17) ^ x.rotate_right(19) ^ (x >> 10);
                let (d, n, m) = (w4(self.vr[rd]), w4(n), w4(self.vr[rm]));
                let o0 = d[0].wrapping_add(n[1]).wrapping_add(s(m[2])); let o1 = d[1].wrapping_add(n[2]).wrapping_add(s(m[3]));
                self.vr[rd] = pack([o0, o1, d[2].wrapping_add(n[3]).wrapping_add(s(o0)), d[3].wrapping_add(m[0]).wrapping_add(s(o1))]);
                return true;
            }
            return false;
        }
        if w >> 24 & 0x7F == 0x1E {
            let sf = w >> 31 != 0; let double = w >> 22 & 1 != 0;
            if w >> 23 & 1 != 0 { return false; }                                                   // half precision, FMOV to the upper half
            let es = 32 << double as u32;
            if w & 0x0020_FC00 != 0x0020_0000 { return false; }                                      // only the forms between register files
            let x = self.r[rn];
            match rm {
                0b00010 => self.vr[rd] = fput(es, if sf { x as i64 as f64 } else { x as u32 as i32 as f64 }),       // SCVTF
                0b00011 => self.vr[rd] = fput(es, if sf { x as f64 } else { x as u32 as f64 }),                       // UCVTF
                0b00110 if sf == double => { let v = if sf { n as u64 } else { n as u32 as u64 }; if rd != 31 { self.r[rd] = v; } }     // FMOV
                0b00111 if sf == double => self.vr[rd] = (if sf { x } else { x as u32 as u64 }) as u128,
                _ => return false,
            }
            true
        } else if w & 0xFFFF_FC00 == 0x6E30_A800 {                         // UMAXV Bd, Vn.16B
            let mut m = 0u8; for b in n.to_le_bytes() { m = m.max(b); }
            self.vr[rd] = m as u128; true
        } else if w & 0xFFFF_FC00 == 0x6E31_A800 {                                                  // UMINV Bd, Vn.16B
            let mut m = 255u8; for b in n.to_le_bytes() { m = m.min(b); }
            self.vr[rd] = m as u128; true
        } else if w & 0xFFFF_FC00 == 0x6E20_0800 {                                                  // REV32 Vd.16B
            let mut o = w4(n); for x in &mut o { *x = x.swap_bytes(); }
            self.vr[rd] = pack(o); true
        } else { false }
    }
}
