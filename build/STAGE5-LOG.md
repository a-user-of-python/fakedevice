# STAGE5-LOG (repo continuation)

The original STAGE5-LOG.md lives in the owner's local workspace and is not in
this repository. This file continues the frontier record from inside the repo.
It starts from the newest core the repo actually held: the one embedded in
`docs/index.html` (site build of 2026-11-30), which is older than the
frontier-48 checkpoint described in HANDOFF.md.

All numbers below are host runs (Node 22, cloud container), JS core, real
iOS 14.8 18H17 kernelcache (SHA-256 2bf684f4…f246, re-fetched from Apple's
IPSW by HTTP range reads, never committed).

## Baseline (repo core as found)

- 900M instructions, 0 exceptions, UART 243 B (ends after the AppleImage4
  nonce-seeds lines).
- From ~460M the CPU spins in the PPL dispatcher (0xFFFFFFF00997A2xx).
  PC/LR/x15 sampled every 250k over 600M–650M: LR constant 0xFFFFFFF007A9B0A8,
  x15 = 2 in every sample. Ring buffer: GEXIT at 0xFFFFFFF00997A380 is
  followed by 0xFFFFFFF0081BAC8C (the instruction after a GENTER), not by the
  ELR the PPL just wrote (0xFFFFFFF0081BACAC).

## Frontier H-GXF — Apple GXF GENTER/GEXIT semantics

- Hypothesis (logged before the run): 0x00201420 is GENTER (six sites, all in
  kernel __TEXT_EXEC trampolines; the core treated it as an AMX no-op) and
  0x00201400 is GEXIT (six sites, all __PPLTEXT; the core jumped to
  GXF_ENTER_EL1). GENTER must save the return PC/PSTATE into the guarded bank
  and jump to S3_6_C15_C8_1. GEXIT must return through ELR/SPSR of that bank.
  In GL1 the EL1 encodings of ELR/SPSR/ESR/FAR/VBAR address the guarded bank.
  Evidence: the only C8_1 writers are locore (which sets the PPL bootstrap
  0xFFFFFFF00997D65C) and that bootstrap (which re-points it at
  0xFFFFFFF0081BAC8C and programs "VBAR_EL1" to the PPL vector page).
- Predicted signature: the dispatcher spin disappears and PPL calls return to
  0xFFFFFFF0081BACAC.
- Result: transitions verified by a transition trace. Every PPL call returns
  to 0xFFFFFFF0081BACAC with x15 = 0 (success). A new failure appears at
  ~465M: an instruction abort at VA 0 (retab with LR = 0 at
  0xFFFFFFF007BD6A58), with SP inside the PPL stack. → next frontier.

## Frontier H-SPSEL — SP_EL0 / SP_EL1 banking

- Hypothesis (logged before the run): the core had one stack pointer and
  dropped `msr SPSel, #imm`. XNU runs threads on SP_EL0 (13 `msr SPSel, #0`
  sites) and the PPL trampoline switches stacks, so every PPL return left the
  kernel on the PPL stack. The fix banks SP_EL0/SP_EL1, switched by SPSel
  (imm and register forms), exception entry (always SP_EL1; vector group
  +0x000 when taken on SP_EL0, +0x200 on SP_ELx), ERET (SPSR.M[0]), GENTER
  (enter on SP_EL1) and GEXIT (SPSR_GL1.M[0]). SP_EL0 mrs/msr is banked.
- Predicted signature: no abort at ~465M; UART grows past 243 B.
- Result: MET. 10 GENTERs complete. UART 243 → 346 B. The next stop is a real
  kernel panic at ~460M:
  `panic(cpu 0 caller 0xfffffff00810a110): "Unable to find driver for this platform: \"apple,t8030\"."`
- Targeted suites: test_emu PASS, simd 30/30, mul 14/14, keytest OK.

## Frontier H-ROOT — root node compatible

- Hypothesis (logged before the run): the pack's root `compatible`
  ("apple,t8030") was a guess. The real N104AP root is
  "N104AP\0iPhone12,1\0AppleARM", and the platform driver matches
  IONameMatch "AppleARM".
- Predicted signature: the "Unable to find driver for this platform" panic
  disappears and UART grows past 346 B.
- Result: (pending run)

## Frontier 49 — item 1 (pack: ANS IOP region slots)

- Pack gains `armIoMirror`: the real /arm-io/ans subtree (ans `iop,ascwrap-v2`,
  role ANS2, 9 reg regions, child iop-ans-nub `iop-nub,rtbuddy-v2`) and
  /arm-io/sart-ans, verbatim from DeviceTree.n104ap.im4p (IPSW). One phandle
  reference is remapped: ans `interrupt-parent` 26 (real aic) → 4 (pack aic),
  recorded as `remappedFrom`.
- Pack gains `iopRegions`: the fake iBoot fills iop-ans-nub region-base/size
  with a DRAM carveout at 0x800000000, size 0x1000000. That range lies below
  kernelPhysBase (boot_args physBase = 0x801004000), so it is outside the
  kernel's managed memory, as an iBoot carveout is.
- ADT 10,800 B, consistent. packcheck: build JSON, docs JSON and BUILTIN_PACK
  identical.
- emu.js gains a device-model hook (`addDevice`) on the MMIO path for the
  ASCWrap / mailbox / NVMe models (items 2–3).
