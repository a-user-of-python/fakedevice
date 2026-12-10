use krnl_core::*;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let b = std::fs::read(&a[1]).unwrap();
    let mut best = 0.0f64;
    for _ in 0..3 {
        let mut m = Machine::new();
        m.load_bytes(DRAM_BASE, &b); m.pc = DRAM_BASE; m.set_sp(DRAM_BASE + 0x100000);
        let t = std::time::Instant::now();
        m.run(&mut NullHost, u64::MAX);
        let s = t.elapsed().as_secs_f64();
        best = best.max(m.icount as f64 / s / 1e6);
    }
    println!("{} native interp {:.0} MIPS", a[1], best);
}
