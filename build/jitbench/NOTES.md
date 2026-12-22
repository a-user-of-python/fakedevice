# Speed experiments log (emulator core)

**2026-12-22: the page JIT was rewritten and is on by default (STAGE5-LOG r153). What follows is about the old one, except the list below.**

Tried with the new one on the boot (12e9 + 2e9 instructions):
- Compiling earlier (2,048 or 4,096 block entries instead of 8,192 to 32,768) is slower: twice the code for the browser to compile, for pages that run little.
- Installing pages sooner than the end of the run slice is slower: four times the modules.
- One module per page is far slower: instantiation took half the run time.
- What remains outside compiled code is about 6 % of the instructions but a quarter of the time: cold code, which misses the host's caches. Compiling it does not pay back.

Harness: `build/jitbench/` — `./build.sh` compiles C workloads (clang, aarch64 freestanding) to flat
binaries at DRAM_BASE; `node run.mjs` runs each on the Wasm core as interpreter and as page JIT
(state 15), checks that the full end state (x0-x30, V0-V31, NZCV, PC, icount, 2 MB RAM hash) is
identical, and prints MIPS (best of 3, 100k-instruction slices so V8 can tier wasm functions up).
`prof.mjs` prints path/JIT counters from the `prof` build. Host: 4-core cloud container, node 22,
no kernelcache (so no kernel-boot number is possible here; see "Open").

## Baseline (2026-12-10, this container, interpreter vs page JIT, rc off)
| workload | interp | page JIT |
|---|---|---|
| mix (ALU loop) | ~220 | ~2000 |
| vm (switch dispatch) | ~150 | ~900 |
| sort | ~150 | ~900 |
| fib (calls) | ~150 | ~700 |
| crc / matmul / mem (load/store heavy) | 120-200 | 550-800 |
| spread (600 funcs over 40 pages, indirect calls, ~12 insns per page entry) | ~90 | ~110-170 |

States are identical on every workload. So the page JIT is already 4-9x on hot loops and ~1.3-1.8x on
code that hops between pages; the kernel boot (§10.1: blocks of ~4.6 insns, mostly cold code) sees none of it.

## Experiment 1 — guest X registers cached in wasm locals (`jit_rc`, state 18)
Registers read/written by a page are loaded into locals on entry, written back at the single exit
epilogue, spilled/reloaded around the interpreter fallback. Differential: identical on all workloads.
Result (jit+rc vs jit, MIPS): mix 1307 vs 2074, matmul 381 vs 593, crc 574 vs 611, fib 720 vs 695,
sort 896 vs 871, vm 890 vs 862, **spread 165-176 vs 103-116 (+50%)**. Net: worse on tight loops (34 locals
across a `br_table` dispatch loop gives V8 a bad register allocation), better only on short page visits.
Verdict: kept in the tree **off by default**; not worth enabling.

## What the numbers say about the 400-600 MIPS goal
- Per-instruction cost inside JIT code is already 0.5 ns (mix) to 1.5 ns (loads/stores); the loss is at
  page boundaries (JIT -> Rust run loop -> region lookup -> JIT) and in load/store translation.
- Next candidate (not done): chain compiled pages without returning to Rust (publish a link table in
  linear memory, JIT checks tag/epoch and hands the next function index to a Wasm trampoline). Needs the
  kernel boot to validate because it only matters for call-heavy code.
- Wasm SIMD for NEON and multi-core workers: not started. Workers need SharedArrayBuffer (§11.3).

## Open
- Real boot benchmark needs `kernelcache/kernelcache.raw` (not in the repo, CDN blocked here).

## Experiment 2 — page chaining (state 19 / `KCHAIN=1`, tail calls between compiled pages)
A compiled page that jumps to another compiled page looks it up (fetch cache + link table `Machine::links`, one
entry per Region slot) and `return_call_indirect`s into it instead of returning to the Rust run loop; the retired
instruction count travels in `Machine::jit_acc`. Needs wasm tail calls (feature-detected in `wasm_machine.cjs`).
Correctness: lockstep_jit to 1.2e9 on the real boot OK (UART hash identical), test_jit 55,715 cases 0 mismatches,
jitbench states identical. Speed: Rust-side JIT calls drop 8.2M -> 3.6M on `spread`, but MIPS does not move
(spread 138-153 vs 141-169, boot 82 vs 90 wall). Verdict: opt-in, no measurable gain.

## Real kernel boot (kernelcache rebuilt here per STAGE5-LOG r116; tools/speed.cjs, 1.2e9 insns, same UART hash)
interpreter 86-95 MIPS wall; page JIT 90-95 wall (55-58 cpu); JIT + chaining 82 wall. Profile (prof build): 71% of
instructions run in JIT pages but at only ~6 insns per page call, 16.5M single steps, 6M read-cache misses,
5M MMIO reads; 78% of interpreter-run time is the monolithic Machine::run dispatch loop.

## Where the real boot spends its instructions (tools/hotfn_windows.cjs, 2026-12-10)
- 0.75e9-1.45e9 (about 17% of the 4.05e9-instruction boot to the shell): the kernel polls the unmodelled MMIO registers
  0x23b098000 then 0x23b098004 (always reads 0xff) in a 94-instruction loop spanning 4 small functions, ~2.1M iterations
  per 200M instructions. Each iteration costs an MMIO read through JS plus single-stepped instructions, so the JIT gets
  ~73 MIPS here (same as the interpreter). It exits after a long time, apparently on a timeout, not on the value.
  Candidate fix (not done, changes icount milestones, so needs the boot thread's sign-off): model the register or fast-forward
  a poll loop that re-reads one MMIO address with an unchanged value, advancing virtual time instead of executing it.
- 1.5e9-4.05e9: flat profile over many kernel functions (top function 7%), no single hot loop to optimise.

## Experiment 3 — poll fast-forward (state 20 / `POLLSKIP=<chunk>`, opt-in)
After 32 consecutive MMIO reads of one address returning one value (no MMIO write between), advance virtual time
(`idle_skip`) by `chunk` instruction-equivalents. The 0x23b098000/4 polls are 1-second (24M tick) timeouts on the timer.
Measured on the real boot (fresh boot to 2.2e9 insns, chunk 1,000,000, wall clock, same container):
the boot reaches the same amount of UART output in 19.7 s instead of 35.0 s (-44%). **It changes the boot**: later driver
start-ups interleave differently (stripped UART diverges at char 5177) and icount milestones (shell at 4,045,469,234) move,
so it is off by default; whether the shell is still reached with it is not yet verified (needs the rootfs overlays).

### POLLSKIP verification on the real boot to the shell (overlays rebuilt per Appendix A, kb overlay, 2 boots run in parallel)
- GFX_MBOX=1 (GPU coprocessor on): **breaks** — kernel panics at 7.8e8 "RTBuddy(GFX) ... No response received in 20s": the polls
  are waiting on the coprocessor and skipping virtual time makes its timeout fire first. Do not combine with GFX_MBOX=1.
- GFX_MBOX off: baseline shell at 4,085,000,000 insns in 81 s; POLLSKIP=1000000 shell at 3,235,000,000 insns in 72 s (-12% wall).
- With GFX_MBOX=1 and no POLLSKIP: shell at 4,045,469,234 in 88 s (this container, two boots in parallel).

## Experiment 4 — barriers as NOPs (DSB/DMB/ISB/SB)
The barrier test `insn & 0xFFF0_F000 == 0xD503_3000` could never match (the constant has bits inside the masked-off nibble),
so every ISB/DSB/DMB went through the generic MSR/SYS path (including a pointless sysreg-map write). Fixed in fast.rs and sys.rs.
Correctness: wasm_diff 0 mismatches, test_wasm/progs/smc/simd pass, real boot reaches the shell at 4,045,469,234 (identical).
Speed (3 alternating A/B runs of tools/speed.cjs 1.2e9, interpreter): old 78.8/89.1/83.9, new 85.0/78.1/86.2 MIPS -> no measurable
change (noise is +-6 MIPS on this container). Kept because it is correct and removes a sysreg pollution.

## Experiment 5 — native build of the same Rust interpreter (wasm/examples/runbin.rs, 2026-12-10)
`cargo build --release --example runbin; target/release/examples/runbin build/jitbench/out/<w>.bin` runs the jitbench binaries on the
core compiled for x86-64 (NullHost, best of 3). Native interpreter MIPS vs the Wasm interpreter column above:
mix 340 (220), vm 177 (150), sort 193 (150), fib 199 (150), crc 202 (~150), matmul 206 (~150), mem 248, spread 118 (90).
So a native build of the *interpreter* is only 1.2-1.5x: expect ~110-130 MIPS on the boot, not 1000. A native runner only pays off with a
native (x86-64/aarch64) JIT using patched direct block chaining, where an exit costs ~1 ns instead of the Wasm 5-10 ns; that, plus
porting the JS devices (devices.js, coproc.js, agx_hw.js) behind the Host trait or an in-process Node addon, is the real project.

## Experiment 6 — fast MRS record (2026-12-10, not kept)
MRS of any sysreg as a plain block record (kernel MRS TPIDR_EL1 / CNTVCT are ~1.4% of boot instructions and each one ended a block and
single-stepped). Hash-identical UART to 5e8 and 1.2e9. A/B with tools/ab.cjs (5 alternating fresh boots to 5e8, cpu MIPS): off median 106.9
(best 112.5), on median 104.4 (best 109.6): no gain, so reverted. Wasm-level profile (node --cpu-prof): 78% of time is inside the one
monolithic Machine::run, 5% JS devices, 4% advsimd, 3% exec_r: no single decoder hotspot left.

## POLLSKIP with GFX_MBOX=1 (not solved)
Tried: (a) skip only when the coprocessor is idle (no_skip), (b) give the GPU core ratio x skipped time in coproc.js, (c) end the AP slice
at each skip. None changed the result, because **this checkout without rootfs overlays panics with GFX_MBOX=1 even with POLLSKIP off**
("AGXArmFirmwareMapper accelerator handle timed out", idle-skip 7.7e9 at 1.5e9 insns): WFI idle-skips burn the 20 s virtual deadline.
The shell-reaching GFX_MBOX boot needs the full overlay set (HANDOFF-V7 Appendix A), which this thread has not rebuilt, so POLLSKIP+GPU
cannot be validated here and nothing was changed.

## Real boot with all assets (2026-12-10, GFX_MBOX=1, kbgpu overlay, tools/shellrun.cjs, 5e6-instruction slices)
Baseline: shell prompt at 3,970,469,207 in 64.7 s wall (61 MIPS overall; ~100 MIPS to 1.5e9, ~40-60 later), UART md5 860001d0af14.
**Boot results depend on the run-slice size** (the coproc.js time slicing runs per m.run call): with 1e6/2e6-instruction slices the same boot
panics in the AGX accelerator-handle wait, with 5e6 (tools/checkpoints.cjs) it reaches the shell. Always compare at one slice size.
- KJIT=1: same shell icount and UART hash, but 93 s wall (slower than interpreter).
- POLLSKIP with GFX_MBOX=1 (chunks 2e4, 2e5, 1e6; also with the coprocessor given its share of the skipped time and the AP slice ended at each skip):
  every variant panics in the AGX accelerator-handle wait or is far slower. Cause: a skip moves virtual time (the 20 s mapper deadline)
  forward without the other kernel thread getting instructions to finish, on one CPU. Not fixable inside the skip; abandoned.
- Late boot is flat: PC sampling at 2e9/3e9/3.6e9 shows no hot page over 7% (userland dyld/libs); the only hot pages are the poll loop near 1e9.

## Page interpreter and what did not help (2026-12-22, r170)
Boot code is bound by the host's caches, not by operations: a compiled page is ~17 KB of wasm and ~29 KB of machine code, and costs ~1.1-1.4 ms of lazy compile on the main thread (V8 bills that to the caller).
- Compile threshold 1000 / 2048 / 4000 / 8000 / 40000 entries instead of 16384: not faster, 1000-4000 clearly slower.
- One wasm function per run of a page, joined by tail calls: time in compiled code doubled.
- Lower TurboFan tiering budget: no change.
- JIT_WAIT (install finished pages inside a slice): was no gain with the old interpreter, +3 % now; kept.
- r171, with compiling on a worker: threshold 2048-8192 still not better than 16384 (4 cores: background compiling takes memory bandwidth and shares cores), calling each function 300-400 times in the worker so that
  TurboFan takes it at once: slower or equal.
- Interpreter: 16 fused pairs (LDP+LDP, CMP+B.cond, ... 26 % fewer dispatches): +2 % at most, inside the noise, not kept. The dispatch costs ~14 ns an instruction on cold code because of cache misses.
