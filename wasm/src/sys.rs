//! System level: system registers (MRS/MSR), the stage-1 MMU walk and its TLB,
//! synchronous/asynchronous exception entry, SVC/ERET, the generic timer, WFI and
//! Apple GXF (GENTER/GEXIT). Port of emu.js; semantics mirror it line for line.
//!
//! Faults: emu.js *throws* out of the middle of an instruction when an access faults
//! (or an undefined instruction is hit) and VBAR_EL1 is armed. Here every memory
//! access returns `Result<_, Exc>`; `Err` means `self.pending` holds the fault and the
//! instruction stops at that point (`?`), exactly where the JS throw would leave it.
//! With VBAR unarmed the JS sets status "trap", the access yields 0 and the
//! instruction runs on — mirrored by returning `Ok(None)` from translate.
//!
//! Translation caches: the TLB (4 KiB slices of VA -> PA | permissions) and lib.rs's host-page caches. Every entry
//! carries an epoch; it counts only while that is the live epoch of its half of the address space (crate::Regime). Each
//! TTBR0 value keeps its own epoch, so a context switch flushes nothing. TLBI drops what the instruction names, or more.

use crate::{Host, Machine, Status};

pub type Exc = ();

#[derive(Clone, Copy, Debug, Default)]
pub struct Fault {
    pub va: u64,
    pub level: u32,
    pub write: bool,
    pub fetch: bool,
    pub undef: bool,
    pub perm: bool,
}

#[inline(always)]
pub const fn k(op0: u32, op1: u32, crn: u32, crm: u32, op2: u32) -> u32 { (op0 << 14) | (op1 << 11) | (crn << 7) | (crm << 3) | op2 }
pub const SCTLR: u32 = k(3, 0, 1, 0, 0);
pub const TTBR0: u32 = k(3, 0, 2, 0, 0);
pub const TTBR1: u32 = k(3, 0, 2, 0, 1);
pub const TCR: u32 = k(3, 0, 2, 0, 2);
pub const SPSR: u32 = k(3, 0, 4, 0, 0);
pub const ELR: u32 = k(3, 0, 4, 0, 1);
pub const SP_EL0: u32 = k(3, 0, 4, 1, 0);
pub const SPSEL: u32 = k(3, 0, 4, 2, 0);
pub const CURRENT_EL: u32 = k(3, 0, 4, 2, 2);
pub const PAN: u32 = k(3, 0, 4, 2, 3);
pub const ESR: u32 = k(3, 0, 5, 2, 0);
pub const FAR: u32 = k(3, 0, 6, 0, 0);
pub const PAR: u32 = k(3, 0, 7, 4, 0);
pub const VBAR: u32 = k(3, 0, 12, 0, 0);
pub const TPIDR_EL1: u32 = k(3, 0, 13, 0, 4);
pub const DAIF: u32 = k(3, 3, 4, 2, 1);
pub const NZCV: u32 = k(3, 3, 4, 2, 0);
pub const CNTV_TVAL: u32 = k(3, 3, 14, 3, 0);
pub const CNTV_CTL: u32 = k(3, 3, 14, 3, 1);
pub const CNTV_CVAL: u32 = k(3, 3, 14, 3, 2);
pub const GXF_ENTER: u32 = k(3, 6, 15, 8, 1);
pub const GXF_C9_1: u32 = k(3, 6, 15, 9, 1);
pub const APPLE_CORE_READY: u32 = k(3, 4, 15, 0, 4);
const GXF_BANKED: [u32; 5] = [ELR, SPSR, ESR, FAR, VBAR];

const PA48: u64 = (1 << 48) - 1;
pub const TLBN: usize = 8192;
pub const SPACES: usize = 256;
#[derive(Clone, Copy)]
pub(crate) struct TlbEnt { key: u64, val: u64, ep: u32 }
impl TlbEnt { pub(crate) const EMPTY: TlbEnt = TlbEnt { key: u64::MAX, val: 0, ep: 0 }; }

/// Reading system register `key` gives what was last written to it, with nothing worked out by Machine::mrs.
pub(crate) fn reads_plain(key: u32) -> bool { matches!(key, TPIDR_EL1 | ELR | SPSR | ESR | FAR | TTBR0 | TTBR1) || key == k(3, 3, 13, 0, 3) || key == k(3, 3, 13, 0, 2) }

impl Machine {
    #[inline(always)]
    pub(crate) fn sr(&self, key: u32) -> u64 { self.sysregs.val(key) }
    #[inline(always)]
    fn vbar_armed(&self) -> bool { self.sr(VBAR) != 0 }
    pub(crate) fn set_spsel(&mut self, n: u8) {
        if n != self.spsel { std::mem::swap(&mut self.r[32], &mut self.sp_alt); self.spsel = n; }
    }
    #[inline(always)]
    fn nzcv_bits(&self) -> u64 { (self.nzcv() as u64) << 28 }
    #[inline(always)]
    fn ticks_now(&self) -> i128 { (self.icount as i128 + self.idle_skip as i128) * self.tpi as i128 / self.tpd.max(1) as i128 }
    #[inline(always)]
    pub(crate) fn vt(&self) -> f64 { (self.icount + self.idle_skip) as f64 }

    pub fn recompute_timer(&mut self) {
        let ctl = self.sr(CNTV_CTL);
        self.fire_at_vt = match self.cntv_deadline {
            // JS: Number((deadline + tpi - 1n) / tpi) — BigInt division truncates, Number rounds.
            Some(d) if ctl & 3 == 1 => { let n = d * self.tpd.max(1) as i128; ((n + self.tpi as i128 - 1) / self.tpi as i128) as f64 },
            _ => f64::INFINITY,
        };
    }

    // ---------------- faults & exceptions ----------------
    pub(crate) fn undef_r(&mut self, insn: u32) -> Result<bool, Exc> {
        self.last_insn = insn;
        if self.in_step && self.vbar_armed() {
            self.pending = Some(Fault { undef: true, level: 3, ..Default::default() });
            return Err(());
        }
        self.status = Status::Undefined;
        Ok(false)
    }
    pub(crate) fn trap(&mut self) -> bool { self.status = Status::Trap; false }

    fn fault(&mut self, va: u64, level: u32, perm: bool) -> Result<Option<u64>, Exc> {
        self.last_walk_level = level;
        if self.quiet_walk { return Ok(None); }
        if self.in_step && self.vbar_armed() {
            self.pending = Some(Fault { va, level, write: self.access_write, fetch: self.access_fetch, undef: false, perm });
            return Err(());
        }
        if self.status == Status::Ready { self.status = Status::Trap; }
        Ok(None)
    }

    fn pan_on_exception_entry(&mut self) {
        if (self.sr(SCTLR) >> 23) & 1 == 0 { self.sysregs.insert(PAN, 1); }
    }
    fn spsr_now(&self, from_el0: bool) -> u64 {
        let pan = (self.sr(PAN) & 1) << 22;
        self.nzcv_bits() | pan | self.daif as u64 | if from_el0 { 0 } else if self.spsel != 0 { 0b0101 } else { 0b0100 }
    }
    fn enter_el1(&mut self, vector: u64) {
        self.pc = vector;
        self.cur_el = 1;
        self.upd_tags();
        self.set_spsel(1);
        self.daif = 0x3C0;
    }

    pub(crate) fn deliver_exception(&mut self, rec: Fault, elr: u64) -> bool {
        let vbar = self.sr(VBAR);
        if vbar == 0 { return false; }
        let from_el0 = self.cur_el == 0;
        let (ec, iss): (u64, u64) = if rec.undef { (0, 0) } else {
            let ec = if rec.fetch { if from_el0 { 0x20 } else { 0x21 } } else if from_el0 { 0x24 } else { 0x25 };
            let fsc = ((if rec.perm { 0x0C } else { 0x04 }) + rec.level as i32 as i64) as u64;
            (ec, fsc | if rec.write && !rec.fetch { 1 << 6 } else { 0 })
        };
        self.sysregs.insert(ESR, (ec << 26) | (1 << 25) | iss);
        self.sysregs.insert(FAR, if rec.undef { 0 } else { rec.va });
        if self.svc_on && from_el0 && (self.svc_thread == 0 || self.sr(k(3, 0, 13, 0, 4)) == self.svc_thread) {           // debug trace: main-image EL0 aborts (x16 slot = !ESR)
            if self.svc_ring.len() < 65536 { self.svc_ring.push([0; 6]); }
            let n = self.svc_ring.len(); let i = self.svc_idx % n;
            self.svc_ring[i] = [self.icount, self.sr(TTBR0), !((ec << 26) | iss), if rec.undef { 0 } else { rec.va }, elr, 0xABAB];
            self.svc_idx = self.svc_idx.wrapping_add(1);
        }
        self.sysregs.insert(ELR, elr);
        let spsr = self.spsr_now(from_el0);
        self.sysregs.insert(SPSR, spsr);
        self.pan_on_exception_entry();
        self.enter_el1(vbar.wrapping_add(if from_el0 { 0x400 } else if self.spsel != 0 { 0x200 } else { 0 }));
        self.exc_count += 1;
        true
    }
    pub(crate) fn deliver_async(&mut self, fiq: bool) -> bool {
        let vbar = self.sr(VBAR);
        if vbar == 0 { return false; }
        let from_el0 = self.cur_el == 0;
        self.sysregs.insert(ELR, self.pc);
        let spsr = self.spsr_now(from_el0);
        self.sysregs.insert(SPSR, spsr);
        self.pan_on_exception_entry();
        let base = if from_el0 { 0x400 } else if self.spsel != 0 { 0x200 } else { 0 };
        self.enter_el1(vbar.wrapping_add(base + if fiq { 0x100 } else { 0x80 }));
        self.async_count += 1;
        true
    }
    fn deliver_svc(&mut self, imm: u32, ret: u64) -> bool {
        if self.svc_on && self.cur_el == 0 && (self.svc_thread == 0 || self.sr(k(3, 0, 13, 0, 4)) == self.svc_thread) {
            if self.svc_ring.len() < 65536 { self.svc_ring.push([0; 6]); }
            let n = self.svc_ring.len(); let i = self.svc_idx % n;
            self.svc_ring[i] = [self.icount, self.sr(TTBR0), self.r[16], self.r[0], self.r[1], self.r[2]];
            self.svc_idx = self.svc_idx.wrapping_add(1);
            if self.svc_break.contains(&self.r[16]) { self.svc_hit = true; self.status = Status::Wfi; }
        }
        self.deliver_sync(0x15, imm, ret)
    }
    /// Synchronous exception with an immediate-carrying syndrome (SVC 0x15, BRK 0x3C) to EL1.
    fn deliver_sync(&mut self, ec: u64, imm: u32, ret: u64) -> bool {
        let vbar = self.sr(VBAR);
        if vbar == 0 { return false; }
        let from_el0 = self.cur_el == 0;
        self.sysregs.insert(ESR, (ec << 26) | (1 << 25) | (imm & 0xFFFF) as u64);
        self.sysregs.insert(ELR, ret);
        let spsr = self.spsr_now(from_el0);
        self.sysregs.insert(SPSR, spsr);
        self.pan_on_exception_entry();
        self.enter_el1(vbar.wrapping_add(if from_el0 { 0x400 } else if self.spsel != 0 { 0x200 } else { 0 }));
        self.exc_count += 1;
        true
    }

    // ---------------- MMU ----------------
    #[inline(always)]
    fn perm_denied(&self, ap: u64, uxn: u64) -> bool {
        if self.cur_el != 0 { return false; }
        if self.access_fetch { return uxn == 1; }
        ap == 0 || ap == 2 || (ap == 3 && self.access_write)
    }
    #[inline(always)]
    fn packed_denied(&self, p: u64) -> bool { self.perm_denied((p >> 48) & 3, (p >> 50) & 1) }
    fn pack_perm(desc: u64, level: u32) -> u64 {
        (((desc >> 6) & 3) << 48) | (((desc >> 54) & 1) << 50) | (((desc >> 53) & 1) << 51) | ((level as u64) << 52)
    }

    /// Makes room for `n` new epochs. False: the numbers ran out and start over, so nothing cached counts any more.
    fn epochs_left(&mut self, n: u32) -> bool {
        if self.ep_last + n < 1023 { return true; }
        self.drop_translations(); self.ep_last = 0; self.ep_gen += 1;
        false
    }
    fn new_epoch(&mut self) -> u32 { self.ep_last += 1; self.ep_last }
    /// Forgets every translation of this CPU.
    pub(crate) fn flush_tlb(&mut self) {
        self.mmu_stat[4] += 1;
        self.upd_pac();
        self.epochs_left(2);
        self.reg.spaces.fill((0, 0)); self.reg.big.clear(); self.reg.hi_ng = false;
        self.reg.gen = self.ep_gen;
        self.reg.ep = [self.new_epoch(), self.new_epoch()];
        self.keep_space();
        self.upd_tags();
    }
    fn space_slot(ttbr0: u64) -> usize { ((ttbr0 >> 14) ^ (ttbr0 >> 22) ^ (ttbr0 >> 48)) as usize & (SPACES - 1) }
    /// Files the live lower-half epoch under the current TTBR0.
    fn keep_space(&mut self) { let t = self.sr(TTBR0); self.reg.spaces[Self::space_slot(t)] = (t, self.reg.ep[0]); }
    /// TTBR0 now holds another value: take up that address space's epoch, or a new one.
    fn switch_space(&mut self) {
        let t = self.sr(TTBR0); let (t0, ep) = self.reg.spaces[Self::space_slot(t)];
        if t0 == t && ep != 0 { self.reg.ep[0] = ep; }
        else if !self.epochs_left(1) { return self.flush_tlb(); }
        else { self.reg.ep[0] = self.new_epoch(); self.keep_space(); }
        self.upd_tags();
    }
    /// TLBI. By address (VAE1, VAAE1, VALE1, VAALE1) and by ASID precisely; every other form flushes everything.
    fn tlbi(&mut self, op1: u32, crm: u32, op2: u32, x: u64) {
        if op1 != 0 || !matches!(crm, 1 | 3 | 7) { return self.flush_tlb(); }
        match op2 {
            1 | 3 | 5 | 7 => {
                let page = x & 0xFFF_FFFF_FFFF;                                   // VA[55:12]
                if self.reg.big.iter().any(|&(a, b)| page >= a && page <= b) { return self.flush_tlb(); }
                let hi = page >> 43 & 1;
                let tg = if hi == 1 { [16, 14, 12, 16][(self.sr(TCR) >> 30) as usize & 3] } else { [12, 16, 14, 12][(self.sr(TCR) >> 14) as usize & 3] };
                let n = 1u64 << (tg - 12);                                         // one guest page is n slices
                for i in 0..n {
                    let k = (page & !(n - 1)) + i;
                    // the slots depend on VA bits below 56 only, so every top-byte tag is covered; the entry is dropped whoever owns it
                    let va = k << 12 | if hi == 1 { 0xFF << 56 } else { 0 };
                    self.tlb[Self::tlb_slot(va >> 12)] = TlbEnt::EMPTY; self.drop_va(va);
                }
            }
            2 => {
                let asid = x >> 48;
                if self.reg.hi_ng || !self.epochs_left(1) { return self.flush_tlb(); }
                for s in self.reg.spaces.iter_mut() { if s.0 >> 48 == asid { *s = (0, 0); } }
                if self.sr(TTBR0) >> 48 == asid { self.reg.ep[0] = self.new_epoch(); self.keep_space(); self.upd_tags(); }
            }
            _ => self.flush_tlb(),
        }
    }

    /// emu.js walkTables. Ok(None): failed without an exception (quiet walk or VBAR unarmed).
    pub(crate) fn walk<H: Host>(&mut self, h: &mut H, va: u64) -> Result<Option<u64>, Exc> {
        let tcr = self.sr(TCR);
        let t0sz = (tcr & 0x3F) as i64;
        let t1sz = ((tcr >> 16) & 0x3F) as i64;
        let tg0 = (tcr >> 14) & 3;
        let tg1 = (tcr >> 30) & 3;
        let g0: i64 = match tg0 { 1 => 16, 2 => 14, _ => 12 };
        let g1: i64 = match tg1 { 2 => 12, 3 => 16, _ => 14 };
        // Top byte ignore: with TBI0 / TBI1 (bits 37 / 38) the tag in bits 63:56 is not part of the address. TBID0 / TBID1
        // (bits 51 / 52) limit that to data. iOS sets TBI0 + TBID0, and Swift's bridged objects rely on it.
        let full_va = va;
        let upper = (va >> 55) & 1;
        let tbi = (tcr >> (37 + upper)) & 1 != 0 && !(self.access_fetch && (tcr >> (51 + upper)) & 1 != 0);
        let va = if !tbi { va } else if upper == 1 { va | 0xFF << 56 } else { va & (!0 >> 8) };
        let va_bits1 = 64 - t1sz;
        let is_t1 = t1sz > 0 && (va >> va_bits1) as u128 == (1u128 << t1sz) - 1;
        let (g, ttbr);
        if is_t1 {
            if (tcr >> 23) & 1 == 1 { return self.fault(full_va, 0, false); }
            g = g1; ttbr = self.sr(TTBR1);
        } else {
            if (va as u128) >= (1u128 << (64 - t0sz)) { return self.fault(full_va, 0, false); }
            if (tcr >> 7) & 1 == 1 { return self.fault(full_va, 0, false); }
            g = g0; ttbr = self.sr(TTBR0);
        }
        let va_bits = if is_t1 { va_bits1 } else { 64 - t0sz };
        let stride = g - 3;
        let levels = 1.max(((va_bits - g) as f64 / stride as f64).ceil() as i64);
        let idx_bits0 = 0.max(va_bits - (g + stride * (levels - 1)));
        let root_align = g.min(idx_bits0 + 3);
        let lowmask = |b: i64| if b >= 64 { u64::MAX } else if b <= 0 { 0 } else { (1u64 << b) - 1 };
        let mut table = ttbr & PA48 & !lowmask(root_align);
        let mut l = 4 - levels;
        while l <= 3 {
            let shift = g + stride * (3 - l);
            let idx_bits = stride.min(va_bits - shift);
            if idx_bits <= 0 { return self.fault(full_va, l.max(0) as u32, false); }
            let idx = if shift >= 64 { 0 } else { (va >> shift) & lowmask(idx_bits) };
            let desc = self.read_phys(h, table.wrapping_add(idx * 8), 8);
            let ty = desc & 3;
            if ty == 0 { return self.fault(full_va, l as u32, false); }
            if l == 3 {
                if ty != 3 { return self.fault(full_va, 3, false); }
                self.last_walk_perm = Self::pack_perm(desc, 3);
                if is_t1 && desc >> 11 & 1 != 0 { self.reg.hi_ng = true; }
                if self.in_step && !self.quiet_walk && self.packed_denied(self.last_walk_perm) { return self.fault(full_va, 3, true); }
                return Ok(Some((desc & (PA48 & !lowmask(g))) | (va & lowmask(g))));
            }
            if ty == 1 {
                self.last_walk_perm = Self::pack_perm(desc, l as u32);
                if self.in_step && !self.quiet_walk && self.packed_denied(self.last_walk_perm) { return self.fault(full_va, l as u32, true); }
                if is_t1 && desc >> 11 & 1 != 0 { self.reg.hi_ng = true; }
                let first = (va & !lowmask(shift)) >> 12 & 0xFFF_FFFF_FFFF; let big = (first, first + (lowmask(shift) >> 12));
                if !self.reg.big.contains(&big) { self.reg.big.push(big); }
                return Ok(Some((desc & PA48 & !lowmask(shift)) | (va & lowmask(shift))));
            }
            // ty == 3: table descriptor (ty == 2 is reserved, but JS only checks 0/1/3)
            if ty == 3 { table = desc & PA48 & !lowmask(g); l += 1; continue; }
            return self.fault(full_va, l as u32, false);
        }
        self.fault(full_va, 3, false)
    }

    #[inline(always)]
    fn tlb_slot(key: u64) -> usize { ((key ^ (key >> 12) ^ (key >> 24)) as usize) & (TLBN - 1) }

    /// emu.js translate(): VA -> PA through the TLB, walking on a miss.
    #[inline(always)]
    pub(crate) fn translate<H: Host>(&mut self, h: &mut H, va: u64) -> Result<Option<u64>, Exc> {
        let key = va >> 12;
        let slot = Self::tlb_slot(key);
        let e = self.tlb[slot];
        if e.key != key || e.ep != self.epoch(va) { return self.translate_miss(h, va, key, slot); }
        self.mmu_stat[0] += 1;
        if self.in_step && !self.quiet_walk && self.cur_el == 0 && self.packed_denied(e.val) {
            return self.fault(va, ((e.val >> 52) & 7) as u32, true);
        }
        Ok(Some((e.val & PA48) + (va & 0xFFF)))
    }
    #[inline(never)]
    fn translate_miss<H: Host>(&mut self, h: &mut H, va: u64, key: u64, slot: usize) -> Result<Option<u64>, Exc> {
        #[cfg(feature = "prof")] crate::prof::ev(8);
        self.mmu_stat[1] += 1; self.mmu_stat[2] += 1;
        let w = self.walk(h, va);
        if !matches!(w, Ok(Some(_))) { self.mmu_stat[3] += 1; }
        let Some(pa) = w? else { return Ok(None) };
        self.tlb[slot] = TlbEnt { key, val: (pa & !0xFFF) | self.last_walk_perm, ep: self.epoch(va) };
        Ok(Some(pa))
    }

    // ---------------- system registers ----------------
    fn mrs(&self, key: u32) -> u64 {
        match key {
            SP_EL0 => if self.spsel != 0 { self.sp_alt } else { self.r[32] },
            SPSEL => self.spsel as u64,
            DAIF => self.daif as u64,
            NZCV => self.nzcv_bits(),
            0xC000 => self.sysregs.get(0xC000).unwrap_or(0x611F_01A0),   // MIDR_EL1 (3,0,0,0,0); a coprocessor context sets its own
            k if k == k5(3, 0, 0, 0, 5) => 0,            // MPIDR_EL1
            CURRENT_EL => (self.cur_el as u64) << 2,
            k if k == k5(3, 3, 0, 0, 1) => 0x8444_C004, // CTR_EL0
            k if k == k5(3, 0, 0, 4, 0) => 0x111111,    // ID_AA64PFR0_EL1
            k if k == k5(3, 0, 0, 6, 0) => 0x201120,    // ID_AA64ISAR0_EL1
            k if k == k5(3, 3, 14, 0, 1) || k == k5(3, 3, 14, 0, 2) => self.ticks_now() as u64, // CNTPCT / CNTVCT
            CNTV_TVAL => match self.cntv_deadline { None => self.sr(CNTV_TVAL), Some(d) => ((d - self.ticks_now()) as u64) & 0xFFFF_FFFF },
            CNTV_CVAL => self.cntv_deadline.map_or(0, |d| d as u64),
            CNTV_CTL => {
                let stored = self.sr(CNTV_CTL);
                let fired = stored & 1 != 0 && self.cntv_deadline.is_some_and(|d| self.ticks_now() >= d);
                (stored & 3) | if fired { 4 } else { 0 }
            }
            k if k == k5(3, 3, 0, 0, 7) => 4,            // DCZID_EL0
            k if k == k5(3, 3, 14, 0, 0) => 24_000_000,  // CNTFRQ_EL0
            GXF_C9_1 => self.sr(TPIDR_EL1),               // alias of TPIDR_EL1 (frontier 42)
            APPLE_CORE_READY => self.sr(APPLE_CORE_READY) | 2,
            _ => self.sr(key),
        }
    }
    fn msr(&mut self, key: u32, val: u64) {
        match key {
            SP_EL0 => { if self.spsel != 0 { self.sp_alt = val } else { self.r[32] = val } return; }
            SPSEL => { self.set_spsel((val & 1) as u8); return; }
            DAIF => { self.daif = (val & 0x3C0) as u32; return; }
            NZCV => { self.set_nzcv((val >> 28) as u32 & 15); return; }
            _ => {}
        }
        let old = self.sr(key);
        self.sysregs.insert(key, val);
        if key == GXF_C9_1 { self.sysregs.insert(TPIDR_EL1, val); }
        if key == CNTV_TVAL { self.cntv_deadline = Some(self.ticks_now() + (val as u32 as i32) as i128); }
        if key == CNTV_CVAL { self.cntv_deadline = Some(val as i128); }
        if key >> 3 == CNTV_TVAL >> 3 { self.recompute_timer(); }   // 3,3,14,3,*
        if val != old { if key == TTBR0 { self.switch_space(); } else if key == TTBR1 || key == TCR { self.flush_tlb(); } }
        if key == SCTLR {
            let on = val & 1 != 0;
            if on != self.mmu_on { self.mmu_on = on; self.flush_tlb(); }
        }
    }

    /// emu.js "exceptions, hints, barriers, sysregs" block. None = not a system word.
    pub(crate) fn sys_insn<H: Host>(&mut self, h: &mut H, insn: u32) -> Result<Option<bool>, Exc> {
        let pc = self.pc;
        let next = pc.wrapping_add(4);
        let rd = insn & 31;
        // GXF: GENTER 0x00201420 (+ imm5 in bits 4:0: the GFX ASC firmware enters with 0x00201421) / GEXIT 0x00201400
        if insn & 0xFFFF_FFE0 == 0x0020_1420 || insn == 0x0020_1400 {
            let enter = insn != 0x0020_1400;
            if enter == self.in_gl { return Ok(Some(self.trap())); }
            for kk in GXF_BANKED {
                let a = self.sr(kk);
                let b = self.gxf_bank.val(kk);
                self.sysregs.insert(kk, b);
                self.gxf_bank.insert(kk, a);
            }
            self.upd_pac();
            self.in_gl = enter;
            if enter {
                let pan = (self.sr(PAN) & 1) << 22;
                let spsr = self.nzcv_bits() | pan | self.daif as u64 | if self.spsel != 0 { 0b0101 } else { 0b0100 };
                self.sysregs.insert(ELR, next);
                self.sysregs.insert(SPSR, spsr);
                self.set_spsel(1);
                self.daif = 0x3C0;
                self.gxf_enters += 1;
                self.pc = self.sr(GXF_ENTER) & !3;
                if self.pc == 0 { return Ok(Some(self.trap())); }
            } else {
                let spsr = self.gxf_bank.val(SPSR);
                self.restore_pstate(spsr);
                self.pc = self.gxf_bank.val(ELR);
            }
            return Ok(Some(true));
        }
        if insn & 0xFFFE_0000 == 0x0020_0000 { self.pc = next; return Ok(Some(true)); }          // AMX: no-op
        if insn & 0xFFE0_001F == 0xD420_0000 && self.deliver_sync(0x3C, (insn >> 5) & 0xFFFF, self.pc) {
            return Ok(Some(true));                                     // BRK -> EL1 (EC 0x3C, ELR = the BRK), r56
        }
        if insn & 0xFFE0_001F == 0xD440_0000 || insn & 0xFFE0_001F == 0xD420_0000 {             // HLT / BRK (bare metal)
            self.status = Status::Halted; self.last_insn = insn; return Ok(Some(false));
        }
        if insn & 0xFFE0_001F == 0xD400_0001 {                                                  // SVC
            if self.deliver_svc((insn >> 5) & 0xFFFF, next) { return Ok(Some(true)); }
            return Ok(Some(self.trap()));
        }
        if insn == 0xD69F_03E0 || insn == 0xD69F_0BFF || insn == 0xD69F_0FFF {                  // ERET / ERETAA / ERETAB
            let spsr = self.sr(SPSR);
            self.restore_pstate(spsr);
            self.pc = self.sr(ELR);
            return Ok(Some(true));
        }
        if matches!(insn, 0xD503_23BF | 0xD503_23FF | 0xD503_239F | 0xD503_23DF | 0xD503_20FF) {
            self.r[30] = self.pac_strip(self.r[30]); self.pc = next; return Ok(Some(true));
        }
        if insn == 0xD503_219F || insn == 0xD503_21DF { self.r[17] = self.pac_strip(self.r[17]); self.pc = next; return Ok(Some(true)); }
        if insn & 0xFFFF_F000 == 0xD503_2000 {                                                  // HINT space
            if (insn >> 5) & 0x7F == 3 {                                                       // WFI
                if self.irq_pin || self.vt() >= self.fire_at_vt { self.pc = next; return Ok(Some(true)); }
                if self.fire_at_vt != f64::INFINITY && !self.no_skip {
                    self.idle_skip = (self.fire_at_vt - self.icount as f64) as u64;
                    self.pc = next; return Ok(Some(true));
                }
                self.status = Status::Wfi; return Ok(Some(false));
            }
            self.pc = next; return Ok(Some(true));
        }
        if insn & 0xFFFF_F01F == 0xD503_301F && matches!((insn >> 5) & 7, 4..=7) { self.pc = next; return Ok(Some(true)); }   // barriers: DSB / DMB / ISB / SB
        if insn & 0xFFC0_0000 == 0xD500_0000 {                                                  // MSR/MRS + SYS
            let l = (insn >> 21) & 1;
            let op0 = (insn >> 19) & 3;
            let op1 = (insn >> 16) & 7;
            let crn = (insn >> 12) & 15;
            let crm = (insn >> 8) & 15;
            let op2 = (insn >> 5) & 7;
            if l == 0 && crn == 7 {
                if crm == 4 && op2 == 1 {                                                      // DC ZVA
                    let a = self.get(rd, false) & !(self.zva_size as u64 - 1);
                    let mut i = 0;
                    while i < self.zva_size { self.write_mem(h, a.wrapping_add(i as u64), 0, 8)?; i += 8; }
                } else if crm == 8 || crm == 9 || ((crm == 10 || crm == 11) && op2 <= 1) {      // AT
                    let va = self.get(rd, false);
                    self.quiet_walk = true;
                    let pa = self.walk(h, va);
                    self.quiet_walk = false;
                    match pa {
                        Ok(Some(pa)) => { self.sysregs.insert(PAR, pa & !0xFFF); }
                        _ => { self.sysregs.insert(PAR, 1 | ((0x04 + self.last_walk_level as u64) << 1)); }
                    }
                }
                self.pc = next; return Ok(Some(true));
            }
            if l == 0 && crn == 8 { let x = self.get(rd, false); self.tlbi(op1, crm, op2, x); self.pc = next; return Ok(Some(true)); } // TLBI
            if l == 0 && op0 == 0 && crn == 4 && op1 == 3 && (op2 == 6 || op2 == 7) {           // DAIFSet / DAIFClr
                if op2 == 6 { self.daif |= crm << 6; } else { self.daif &= !(crm << 6); }
                self.pc = next; return Ok(Some(true));
            }
            if l == 0 && op0 == 0 && crn == 4 && op1 == 0 && op2 == 5 { self.set_spsel((crm & 1) as u8); self.pc = next; return Ok(Some(true)); }
            if l == 0 && op0 == 0 && crn == 4 && op1 == 0 && op2 == 4 { self.sysregs.insert(PAN, (crm & 1) as u64); self.pc = next; return Ok(Some(true)); }
            let key = k(op0, op1, crn, crm, op2);
            if l != 0 { let v = self.mrs(key); self.set(rd, v, false); } else { let v = self.get(rd, false); self.msr(key, v); }
            self.pc = next; return Ok(Some(true));
        }
        Ok(None)
    }

    /// PSTATE from an SPSR (ERET / GEXIT): NZCV, PAN, SPSel, EL, DAIF.
    fn restore_pstate(&mut self, spsr: u64) {
        self.set_nzcv((spsr >> 28) as u32 & 15);
        self.sysregs.insert(PAN, (spsr >> 22) & 1);
        self.set_spsel((spsr & 1) as u8);
        self.cur_el = if spsr & 0xF == 0 { 0 } else { 1 };
        self.upd_tags();
        self.daif = (spsr & 0x3C0) as u32;
    }
}

#[inline(always)]
const fn k5(op0: u32, op1: u32, crn: u32, crm: u32, op2: u32) -> u32 { k(op0, op1, crn, crm, op2) }
