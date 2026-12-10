# Metal compiler service failure (2026-12-10)

Symptom: `gputest clear` (and backboardd) stop with
`failed assertion errorCode == MTLCompilerErrorNoError ... findOrCreateBackgroundObjectProgramVariant_block_invoke`.

## Chain, from the symptom down

1. The assert is in AGXMetalA13's compile completion block (dyld cache 0x1cd7dd72c): it is called with
   errorCode 2 and message "Compiler encountered an internal error" (read from x2/x3 at block entry).
2. That pair is made by Metal's XPC reply handler (cache 0x196703380 / 0x196703460): the connection to
   `com.apple.MTLCompilerService` reported `XPC_ERROR_CONNECTION_INTERRUPTED` on every try (it retries twice),
   which Metal turns into errorCode 2. (`XPC_ERROR_CONNECTION_INVALID` would give a different text.)
3. The service process (`Metal.framework/XPCServices/MTLCompilerService.xpc`) never calls its reply function, never
   calls exit/abort/terminate_with_payload. It is terminated by the kernel: its kernel stack at the end is the
   exception_triage -> task terminate path.
4. The exception is a synchronous EL0 fault with ESR class 0 (undefined instruction) at libLLVM
   (cache 0x1afd1bbe8, in a function that builds an AGX shader):
   `fmul d8, d1, v0.d[0]` = word `0x5fc09028`, **scalar FMUL by element**.
5. Root cause: the interpreter implemented AdvSIMD *vector* by-element FMUL/FMLA/FMLS (`0 Q U 01111 ...`) but not
   the *scalar* by-element forms (`01 U 11111 ...`).

## Fix

Scalar FMLA / FMLS / FMUL by element (half/single/double) in both cores:
`wasm/src/simd.rs` (`simdx`, before the vector by-element block) and `build/simdx.js`. Unit cases added to
`build/simdx_cases.json`. FMULX by element (U=1, opc 9) is still not implemented (no use seen yet).

## How it was found (tools, all in tools/mtlc_*)

- `bbd_exc.cjs <snap> <from> <to> <asid>` (other thread) listed the service's non-SVC EL0 exceptions; the last one
  was the undefined instruction.
- `mtlc_svc.cjs` finds the main-exe slide of each MTLCompilerService exec and samples its ASID
  (`STOP=<ic>` dumps registers and the fp chain). `mtlc_stubs.cjs` breaks on libsystem_kernel stubs.
- `mtlc_dis.py`, `mtlc_xref.py`: disassemble and find string xrefs in the dyld cache (`rootfs/dsc/dsc` from
  `tools/apfs_cat.py`). `mtlc_kstr.py`: strings near kernel addresses (the kernelcache has no symbols).

## Gotchas learned

- Snapshots are tied to the exact wasm build hash; a new core needs a fresh boot (about 2.5 min to the shell).
- Event times differ with the slice size (3e5 vs 5e7), compare by event, not by instruction count.
- Do not run more than two core processes at once (each holds about 4 GB; the container kills them).
