# MTLCompilerService traced from the inside (2026-12-10)

Question: why does the Metal compile in `gputest clear` / backboardd end with errorCode 2 "Compiler encountered an internal error"?
Answer: the service itself died of an UNDEFINED INSTRUCTION in our CPU core. Nothing was wrong with files, sandbox, IOKit or sysctls.

## Chain
1. The service (MTLCompilerService, execs ~10.03e9 after `gputest clear` from the c3 shell snapshot) starts, loads libLLVM and compiles for ~2.3e8 insns.
2. At ic 10,268,780,673 (ASID 0x91 in that run) it takes a sync exception from EL0 with EC=0 (unknown reason, esr 0x2000000) at
   ELR 0x1c219fbe8 (dyld shared cache, boot slide 0x12484000; unslid 0x1afd1bbe8). The word is 0x5fc09028 = `fmul d8, d1, v0.d[0]`
   (scalar FP multiply by element). Surrounding code is timing arithmetic (fsub of timevals, getrusage just before).
3. The kernel turns it into SIGILL and the service exits without ever calling its reply function. The client sees
   XPC_ERROR_CONNECTION_INTERRUPTED three times, Metal sets errorCode 2, AGXMetalA13's completion block asserts (the abort seen in gputest and backboardd).

## How it was found
- `tools/mtlcs_trace.cjs <snap> <fromIc> <toIc> <out>`: breakpoint at VBAR_EL1+0x400, logs every EL0 sync exception with ASID: syscalls (number, strings in x0/x1),
  and any other exception (EC, ESR, FAR, ELR); an `UNDEF` line dumps the 16 bytes at ELR and all registers for EC 0.
  Run it from a snapshot taken just before the service starts (checkpoint with `tools/mtlc_run.cjs`).
- `tools/mtlcs_pagecmp.cjs <snap> <icFrom> <asid> <va> <len>`: compares guest pages in that ASID with `rootfs/dsc/dsc` (file offset = unslid va - 0x180000000).
- The bytes at ELR were searched in the extracted cache to get the slide (0x12484000) and `tools/dsc_addr.py <slide> <va>` names the image.
- Snapshots are tied to the Wasm core build hash: after any Rust change rebuild the snapshots.
- Run python from tools/ with `python3 -I` (tools/dis.py shadows the stdlib `dis` module); `capstone` is needed for mtlc_dis.py.

## Fixes
- c5e1c1f (compiler thread): scalar FMLA/FMLS/FMUL by element in `wasm/src/simd.rs` and `build/simdx.js`.
  With it `gputest clear` gets past the compile: "gt: encoder", "gt: commit", then the GPU firmware panics
  (`GFX DATA ABORT pc=0xffffff80000156e8 EC 0x25 iss=0x4 far=0 - agx_background(2)`, ic 1.115e10). That is the next wall (not the compiler).
- This thread: LD1 with 2 to 4 registers and the 1D arrangement (Q=0, size=3) was rejected as undefined because the check was `nregs > 1`; only LD2/LD3/LD4
  reserve 1D, so it is now `nstruct > 1` (Wasm core and emu.js). Seen as `ld1 {v16.1d-v19.1d}, [x1], #32` (0x0cdf2c30) in locationd
  (libsystem_m, called from CoreNavigation). Test: `node build/test_ld1_1d.cjs` (fails before, passes after, both cores).

## Still open (CPU side)
- FMULX by element (vector and scalar) is not implemented in either core. Not hit yet.
- Other processes' undefined instructions: scan with mtlcs_trace.cjs for `UNDEF` lines on every new snapshot window.
