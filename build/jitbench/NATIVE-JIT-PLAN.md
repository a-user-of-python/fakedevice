# Native JIT runner plan (started 2026-12-10)

Goal: several hundred MIPS on the real boot. Measured basis: NOTES.md Experiment 5 (native interpreter alone is only 1.2-1.5x).
Rules: every stage is behind a flag that is off by default; default path, determinism and icount unchanged; a stage is promoted only
when the real boot reaches the shell at 3,970,469,207 (GFX_MBOX=1) and wasm_diff, test_wasm, test_wasm_progs, test_smc, test_jit,
lockstep pass. Does not touch shell/, gputest, build/STAGE5-LOG.md, build/BACKBOARDD.md.

1. Native host: the Rust core already builds natively (`wasm/examples/runbin.rs`). Expose it to Node as an in-process addon
   (napi) implementing the same Host callbacks (uart, mmio, irq) so devices.js / coproc.js stay unchanged.
   Gate: lockstep against the Wasm core to 1.2e9 insns, identical UART hash.
2. Native block JIT (x86-64, mmap RWX, one block per guest basic block, guest state in a struct pointed to by a fixed register):
   simple instructions emitted inline, everything else calls the existing Rust `exec` helper per instruction (so coverage is complete
   from day one). Exits at MMIO, exceptions, timer deadlines, icount budget.
3. Direct chaining: patch block exits to jump straight to the next compiled block; indirect branches use a hash lookup. This is what
   removes the 5-10 ns Wasm exit cost.
4. Inline TLB probe for loads/stores with a slow-path refill that resumes instead of exiting.
5. Registers in host registers inside blocks, NEON helpers.
Gate to continue past stage 2: measured boot MIPS vs the 85-95 baseline on the same container.
