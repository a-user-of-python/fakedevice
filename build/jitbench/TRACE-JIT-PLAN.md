# Path to 800+ MIPS on the real boot (written 2026-12-10, from measurements in NOTES.md)

Measured facts (4-core cloud container, node 22, one core): boot interpreter 85-95 MIPS; page JIT 90-95 (breaks even);
JIT on hot compiled loops 0.6-2.0 GIPS; JIT on page-hopping code 0.14-0.17 GIPS. Boot profile: 71% of instructions run in
JIT pages at ~6 instructions per page entry; 78% of interpreter time is the one `Machine::run` dispatch loop; tried with no
boot gain: larger read cache (VC 256->2048), page chaining via tail calls, X registers in wasm locals. Poll loops are ~17%
of the boot (POLLSKIP, CPU-only boots only).

Why the page JIT cannot reach the target: its unit is a 4 KB page entered at arbitrary PCs through a `br_table`, guest state
lives in memory, every load/store carries an inline TLB check that exits on a miss, and an exit costs a trip through Rust.
The kernel executes ~6 instructions between page crossings, so entry/exit cost dominates.

Plan (each stage is measured on `tools/speed.cjs 1.2e9` + `jitbench`, lockstep_jit to 1.2e9 must stay OK):
1. Trace selection: count block-to-block edges in the interpreter (prof build), build traces of 20-200 instructions over
   the hottest edges across page boundaries, record exits. Gate: the traces cover >60% of boot instructions.
2. Trace compiler: one wasm function per trace, guest X registers and flags in locals for the trace's whole body (no
   `br_table`; straight-line plus side exits), spill only at side exits; loads/stores through an inline TLB probe with a
   slow-path call that refills and *continues* instead of exiting.
3. Chaining between traces with `return_call_indirect` (already built, jit.rs `chain`, opt-in `KCHAIN=1`).
4. NEON via wasm SIMD (v128) for the ~10% of instructions that are vector ops.
5. MMIO: keep device reads as the only host calls; batch them.
Expected gain is unknown until stage 1's coverage and stage 2's per-trace cost are measured; stages 1-2 are ~1-2 weeks.

## Stage 1 result (tools/traces.cjs, 2026-12-10, interpreter, boot window 1.5e9-2.0e9, no rootfs overlay)
Edge profile (block -> next block) of the kernel in that window: 121,751 distinct blocks, mean block 3.8 instructions.
Traces built greedily along edges taken >=70% of the time (max 256 insns): the hottest 1,000 traces (2,868 blocks) cover 89%
of instructions, 5,000 traces cover 97.7%. **But the mean instructions per trace run (between side exits) is only 5-6**,
the same as the page JIT's 6. The branches are not biased enough (returns with many callers, data-dependent branches) for
longer straight-line traces. So a trace compiler alone will not remove the entry/exit cost; per-exit cost would have to
drop to ~1 ns to reach 800 MIPS at 6 insns per run, which wasm cannot do (indirect call + state spill is ~5-10 ns).
Also seen (cumulative 0-2e9 insns, interpreter 49 MIPS): 6.4% of instructions take the slow decoder (hot words: MRS TPIDR_EL1,
ISB, MRS counter, NEON ORR, SYS), 37M single steps, 5M block builds. Making those fast is worth perhaps 10-15%, not 10x.
Caveat: windows after ~2.5e9 need the rootfs overlay (OVERLAY env); without it the boot spins.
