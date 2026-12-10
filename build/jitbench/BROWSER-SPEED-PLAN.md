# Browser speed plan (replaces the native-JIT plan, 2026-12-10)

Constraint from the user: everything must run in a web browser. No native runner, no Node addon. (A native build of the interpreter was
only 1.2-1.5x anyway, see NOTES.md Experiment 5.)

Browser-legal levers, in order of expected payoff on the real boot (85-95 MIPS today, Wasm core):
1. Wasm superblock JIT: one wasm function per hot path crossing page boundaries (edge profile in TRACE-JIT-PLAN.md), guest X regs and
   flags in locals, side exits that spill only live state, inline TLB probe whose slow path refills and continues. Chaining with
   return_call_indirect already exists (KCHAIN). Honest limit: ~5-6 insns per run on the kernel, exit cost ~5-10 ns, so expect
   maybe 1.5-2.5x, not 10x.
2. Cheaper slow decoder: MRS TPIDR_EL1, MRS counter, NEON ORR, SYS take the slow path (6% of insns). Worth ~10-15%.
3. Wasm SIMD for NEON (v128) in the JIT.
4. Offload to workers (SharedArrayBuffer): move the GPU coprocessor context and device models off the main CPU thread. Needs
   cross-origin isolation headers on the site; does not speed a single guest CPU.
5. Poll fast-forward (POLLSKIP): -12% wall on CPU-only boots, breaks with GFX_MBOX=1, so only with the boot threads' sign-off.

Rules: each item behind a flag, off by default; default path, determinism and icount unchanged; promote only when the real boot reaches
the shell at 3,970,469,207 (GFX_MBOX=1) and wasm_diff, test_wasm, test_wasm_progs, test_smc, test_jit, lockstep pass. Do not touch
shell/, gputest, build/STAGE5-LOG.md, build/BACKBOARDD.md.
