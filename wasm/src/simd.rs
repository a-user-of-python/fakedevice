//! AdvSIMD / FP (port of emu.js's AdvSIMD block + simdx.js) — in progress.
//! Until the port lands, every word in the SIMD&FP space reports undefined,
//! which keeps the integer core's behaviour identical to milestone 1.

use crate::{Host, Machine};

impl Machine {
    /// Some(result) when the word belongs to AdvSIMD/FP; None lets the integer decoder take it.
    pub(crate) fn simd<H: Host>(&mut self, _h: &mut H, insn: u32) -> Option<bool> {
        if (insn >> 25) & 7 == 7 || (insn & 0x0A00_0000 == 0x0800_0000 && (insn >> 26) & 1 == 1) {
            return Some(self.undef(insn));
        }
        None
    }
}
