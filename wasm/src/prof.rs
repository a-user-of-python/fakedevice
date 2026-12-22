//! Profiling counters (feature "prof"): how instructions were executed, and a histogram of
//! slow-path words by their top 11 bits plus a per-word table for the hottest ones.
#![allow(static_mut_refs)]
pub static mut PATH: [u64; 3] = [0; 3];          // 0 block, 1 fast single step, 2 slow decoder
pub static mut HIST: [u64; 2048] = [0; 2048];      // slow words by insn >> 21
pub static mut WORDS: [(u32, u64); 8192] = [(u32::MAX, 0); 8192];   // slow words, direct-mapped
#[inline(always)]
pub fn hit(path: usize, insn: u32) {
    unsafe {
        PATH[path] += 1;
        if path == 2 {
            HIST[(insn >> 21) as usize] += 1;
            let s = ((insn ^ (insn >> 13)) as usize) & 8191;
            if WORDS[s].0 == insn { WORDS[s].1 += 1; } else if WORDS[s].1 < 4 { WORDS[s] = (insn, 1); } else { WORDS[s].1 -= 1; }
        }
    }
}
/// Event counters: 0 block entries, 1 block builds, 2 read-cache misses, 3 write-cache misses,
/// 4 fetch-cache misses, 5 run-loop steps (no block), 6 block runs with checks on, 7 MMIO accesses,
/// 8 TLB walks.
pub static mut EV: [u64; 24] = [0; 24];
#[inline(always)] pub fn ev(i: usize) { unsafe { EV[i] += 1; } }
#[no_mangle] pub extern "C" fn krnl_prof_ev(i: u32) -> u64 { unsafe { EV[i as usize] } }
#[no_mangle] pub extern "C" fn krnl_prof_path(i: u32) -> u64 { unsafe { PATH[i as usize] } }
#[no_mangle] pub extern "C" fn krnl_prof_hist(i: u32) -> u64 { unsafe { HIST[i as usize] } }
#[no_mangle] pub extern "C" fn krnl_prof_word(i: u32) -> u64 { unsafe { ((WORDS[i as usize].0 as u64) << 32) | (WORDS[i as usize].1 & 0xFFFF_FFFF) } }
/// Block-to-block edges (interpreter): (start pc, next pc) -> (times, instructions executed in the block each time).
pub static mut EDGES: Option<std::collections::HashMap<(u64, u64), (u64, u64)>> = None;
pub static mut DUMP: Vec<u64> = Vec::new();
#[inline(always)]
pub fn edge(from: u64, len: u64, to: u64) {
    unsafe {
        let m = EDGES.get_or_insert_with(Default::default);
        let e = m.entry((from, to)).or_insert((0, len));
        e.0 += 1;
    }
}
/// Fills the dump buffer with (from, to, count, len) quadruples; returns its length in u64s.
#[no_mangle] pub extern "C" fn krnl_prof_edges() -> u32 {
    unsafe { DUMP.clear(); if let Some(m) = EDGES.as_ref() { for (&(a, b), &(c, l)) in m.iter() { DUMP.extend([a, b, c, l]); } } DUMP.len() as u32 }
}
#[no_mangle] pub extern "C" fn krnl_prof_edges_ptr() -> *const u64 { unsafe { DUMP.as_ptr() } }
/// Pages compiled, by how often the page had been compiled before; from 20 on, the bytes of code that made.
pub static mut GEN: [u64; 40] = [0; 40];
#[no_mangle] pub extern "C" fn krnl_prof_gen(i: u32) -> u64 { unsafe { GEN[i as usize] } }
