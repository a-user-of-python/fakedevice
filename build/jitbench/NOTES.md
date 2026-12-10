# Speed experiments log (emulator core)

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
