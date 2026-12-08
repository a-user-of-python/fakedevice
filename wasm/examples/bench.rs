use krnl_core::*;
fn main() {
    let iter: u32 = std::env::args().nth(1).map(|a| a.parse().unwrap()).unwrap_or(3_000_000);
    let movz = |rd: u32, imm: u32, hw: u32| 0xD280_0000 | (hw << 21) | (imm << 5) | rd;
    let prog = [movz(3, iter & 0xFFFF, 0), 0xF2A0_0000 | ((iter >> 16) << 5) | 3, movz(4, 0, 0),
        0x8B03_0084, 0xF900_07E4, 0xF940_07E5, 0xCA05_0086, 0xF100_0463, 0x54FF_FF61, 0xD440_0000u32];
    let bytes: Vec<u8> = prog.iter().flat_map(|w| w.to_le_bytes()).collect();
    let mut m = Machine::new();
    m.load_bytes(DRAM_BASE, &bytes); m.pc = DRAM_BASE; m.set_sp(DRAM_BASE + 0x100000);
    let t = std::time::Instant::now();
    m.run(&mut NullHost, u64::MAX);
    let s = t.elapsed().as_secs_f64();
    println!("native {:?} icount={} {:.1} MIPS", m.status, m.icount, m.icount as f64 / s / 1e6);
}
