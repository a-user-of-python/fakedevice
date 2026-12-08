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
#[no_mangle] pub extern "C" fn krnl_prof_path(i: u32) -> u64 { unsafe { PATH[i as usize] } }
#[no_mangle] pub extern "C" fn krnl_prof_hist(i: u32) -> u64 { unsafe { HIST[i as usize] } }
#[no_mangle] pub extern "C" fn krnl_prof_word(i: u32) -> u64 { unsafe { ((WORDS[i as usize].0 as u64) << 32) | (WORDS[i as usize].1 & 0xFFFF_FFFF) } }
