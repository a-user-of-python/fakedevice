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
- Result: MET. The platform panic is gone; 120+ PPL calls. UART reached
  3,695 B (now past AUC / ACM / AppleARMBootPerf / CoreAnalyticsHub), then a
  real kernel data abort at 0xFFFFFFF0082B1F00 on 0x56B7FFF00776E800: a
  PAC-signed pointer used as an address. → H-PAC.

## Frontier H-PAC — authentication returns the canonical pointer

- Hypothesis (logged before the run): the core modelled every PAuth op as a
  no-op, so signed pointers reaching registers kept their PAC field.
  AUTxx/XPACx (incl. the hint-space forms on x30/x17) and the authenticating
  branches (BRAA/BLRAA/RETAA...) must yield the canonical pointer (PAC field
  replaced by the sign extension of bit 55; VA size from TCR T0SZ/T1SZ), which
  is what hardware produces for a correctly signed pointer. Signing stays a
  no-op.
- Predicted signature: no abort at 0xFFFFFFF0082B1F00; UART grows.
- Result: MET (checked from a 440M snapshot). Next stop: a NULL virtual call
  in the same function. Its getProperty("usbphy-frequency") on arm-io is cast
  to OSData with no NULL check, and our arm-io lacked the property. → H-ARMIO.

## Frontier H-ARMIO — real arm-io properties

- Hypothesis (logged before the run): carry the real N104AP arm-io properties
  verbatim (usbphy-frequency, soc-generation "H12", chip-revision,
  iommu-present). The pmgr-referencing function-* properties and the IMPL
  windows are left out.
- Predicted signature: no fetch abort at PC 0; UART grows past 3,707 B.
- Result: MET. Clean boot: 900M instructions, 0 exceptions, UART 2,633 B, and
  the kernel goes quiet. This is byte-for-byte the frontier-48 measurement in
  HANDOFF.md (800M, 0 exceptions, 2,633 B): the repo core now reproduces the
  frontier-48 state.

## Frontier H-IRQ — interrupt model (prerequisite for F49)

- The core had no DAIF state and no asynchronous exceptions at all; WFI
  stopped the machine. RTBuddy's mailbox and any timed sleep need them.
- Added: PSTATE.DAIF (DAIFSet/Clr immediates, DAIF register, saved/restored
  through SPSR on exceptions/ERET/GENTER/GEXIT); an IRQ input pin; the
  virtual timer as an FIQ source; async delivery to the correct vector group
  (+0x80 IRQ / +0x100 FIQ, SP_EL0 or SP_ELx group); WFI wakes on a pending
  interrupt or lets virtual time skip to the next armed deadline (tracked as
  idleSkip; icount stays an instruction count).
- devices.js: AIC model (documented AIC1 register layout: EVENT with
  auto-mask, MASK/SW set/clear, IPI send/ack/mask, TARGET) attached at the
  pack's aic address; every reg window of every mirrored node (9 ANS windows
  + sart-ans) is a logged device, so the kernel's first ANS touch is
  recorded.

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

## Frontier H-SIMDX — census of unimplemented instructions

- With interrupts live, the kernel took new paths and hit undefined-instruction
  panics one per run (ADDP Dd; LDPSW; INS element). Every distinct word of
  __TEXT_EXEC + __PPLTEXT (1,057,261) was executed once on a scratch machine:
  7,149 were rejected. About 1,600 are udf padding and about 2,300 do not
  decode (data); the rest were real gaps (vector FP arithmetic, FMOV imm, FP
  conversions, ZIP/UZP/TRN, INS/SMOV, XTN, NOT, REV64, the modified-immediate
  class, pairwise/long integer ops, LDLAR/STLLR, LDPSW, ADDP scalar).
- simdx.js implements them; test_simdx.mjs checks 30 LLVM-assembled cases
  against hand-computed results (30/30).
- Re-census: 4,016 rejected, of which 125 decode as instructions. Those are rare
  forms (dot products, SHA3, saturating ops) plus non-canonical
  LDAR/STLR-space words (data).
- build_site.mjs regenerates the site core from build/ (emu + simdx + boot);
  checked in Chromium: the core loads, and the only errors are file:// fetches.

## Frontier H-ANDSP — logical immediate writes SP

- Observed (H-IRQ run, from the 440M snapshot): the first legitimate kernel
  page fault (a write to freshly allocated 0xFFFFFFE80DB4C000) is followed by
  `Kernel instruction fetch abort at pc 0x0, lr 0x0`. A per-instruction trace
  of the faulting function (0xFFFFFFF007CC94A4) shows its saved x29/x30 slot
  zeroed by `stp q0, q0, [sp, #80]`, because the preceding
  `and sp, x9, #0xffffffffffffffc0` left SP unchanged.
- Hypothesis (logged before the fix): AND/ORR/EOR (immediate) with Rd = 31
  must write SP (ANDS writes XZR). The core wrote XZR for all of them.
- Checked: the ADD/SUB immediate and extended forms with SP were already
  correct.
- Predicted signature: no PC-0 panic; UART grows past 1,317 B.
- Result: MET (clean boot, 2.0B instructions). The page fault is handled
  (1 exception, recovered), and the boot continues through AppleSSE, AUC
  start, AppleSEPKeyStore, APFS sysctl registration, AppleCredentialManager
  start, L2TP, and then:

      Waiting on <dict ID="0"><key>IOProviderClass</key><string ID="1">IOMedia</string>
        <key>Content</key><string ID="2">Apple_HFS</string></dict>
      Still waiting for root device   (repeating)

  UART 4,819 B at 2.0B instructions; ~50.6k timer FIQs taken.

## MILESTONE — full kernel boot (v1.3 gate)

The kernel finishes its own initialization with the serial console alive and
stops only for want of a root filesystem ("Still waiting for root device").
This is the v1.3 gate as HANDOFF.md §7 defines it. Host evidence, JS core,
clean boot from the real 18H17 kernelcache: 2.0B instructions, 1 handled
exception, UART 4,819 B. No kernel patches. (The full gate suite on the final
state comes with the next commit's checks: test_emu, simd, simdx, mul,
keytest, adtcheck, packcheck.)

## Frontier 49 (storage) — the arm-io driver never finished starting

- Measured: through 2.0B instructions, zero accesses to the AIC, to any of
  the 9 ANS windows, or to sart-ans. Nothing under arm-io gets a driver.
- The match chain read from the prelinked personalities: AppleT803xIO
  (IONameMatch arm-io,t8030, on the platform expert's IOPlatformDevice)
  publishes the AppleARMIODevice children that AppleInterruptController
  (aic,1), AppleASCWrapV2 (iop,ascwrap-v2), AppleSART (sart,t8030), …
  match on. RTBuddyV2 (iop-nub,rtbuddy-v2) sits on AppleA7IOPNub, and
  AppleANS2NVMeController on RTBuddyService role ANS2.
- AppleT803xIO::start (0xFFFFFFF0090A2C4C, located via the string xref) is
  entered at ~488M and never returns. A call trace shows it blocked in
  IOService::mapDeviceMemoryWithIndex(0) on arm-io. The pack's arm-io "reg" was
  one 4 GiB window, so that single mapping means ~262k PPL page-table calls.
- Hypothesis H-ARMIOREG (logged before the run): use the real arm-io reg (eight
  0x2000 implementation-register windows) and ranges (two entries) verbatim.
- Predicted signature: AppleT803xIO::start returns; the AIC sees its first
  register accesses; arm-io children start probing (ANS windows touched).
- Result: MET. AppleT803xIO::start passes the mapping and stops at a real
  panic: "AppleT803xIO::start: can't find 'function-clock_gate', update
  Device Tree".

## Frontier H-PMGR — the power manager

- Hypothesis (logged before the run): mirror the real /arm-io/pmgr subtree
  verbatim, add the real arm-io properties AppleT803xIO requires
  (function-clock_gate / function-power_gate → pmgr, clock-frequencies,
  acc-impl, cpm-impl), and model the PMGR power-state registers (TARGET in
  bits 3:0, ACTUAL in bits 7:4, settling immediately). Tool: build/mkmirror.py
  (reads the IPSW device tree, writes all pack copies).
- Predicted signature: no function-clock_gate panic; AppleT803xIO starts;
  arm-io children probe.
- Result: MET. The children start. Next stop: the SART driver (sart-ans)
  panics "iommu register address … (pa 0x27ac50000) is not PPL-protected".

## Frontier H-IORANGES — PPL-protected I/O ranges

- Hypothesis (logged before the run): PPL only accepts IOMMU registers listed
  in /defaults pmap-io-ranges, which the pack lacked. Carry the real
  property (DART, SMMU, DSID, NVMe and SRT1 ranges; SRT1 = 0x27ac50000,
  len 0x8000).
- Result: MET. Next stop: "ApplePMGR: AppleT8030PMGR::commonSramCheck()
  Incorrect sram state 0".

## Frontier H-PMGRSRAM — SRAM power state

- From the check's code: PMGR reg 0x23b0f0010, bits 15:12 must read 5 (SRAM
  on, as iBoot leaves it). Hypothesis: that register resets to 0x5000.
  Reset values are pack data (pack.pmgrModel.resetValues), not core constants.
- Result: MET. The kernel now reaches "Still waiting for root device" at
  ~587M (was ~1B). Next stop: "ApplePMGR::initDriver: REQUIRE failed:
  _optionalBridges & (0x1 << i)".

## Frontier H-BRIDGES — bridge settings iBoot adds

- From the code: for each of the 18 pmgr bridges the driver reads
  "bridge-settings-%d" from the pmgr node (a list of 8-byte register/value
  tunables), and a missing one must be optional (optional-bridge-mask 0xe00).
  The IPSW device tree has none: iBoot adds them at boot.
- Hypothesis (logged before the run): provide them as iBoot would if it
  programmed no tunables (empty lists), recorded in pack.iBootAddedProps.
  On silicon the tunables affect performance and power, not function.
- Predicted signature: no REQUIRE panic; PMGR init continues.
- Result: MET. Next stop: "voltage-states0 not found".

## Frontiers H-VSTATES … H-DVFMFILL — iBoot's DVFM data

Each frontier was diagnosed from the driver's own code. Each hypothesis and
its predicted signature were logged here before the run. All values are boot
data or device-model reset values in the pack; no kernel state is touched.

- H-VSTATES: ApplePMGR reads voltage-states<perf-domain id> (u32 frequency
  word, u32 mV) for each perf-domains entry (SOC 0, ECPU 1, DCS 2, PCPU 5,
  ANE 8, AVE 10, DISP 11). CPU domains count entries with a non-zero first
  word (< 16). iBoot adds these at boot; plausible tables were synthesized.
  MET.
- H-VSRAM: perfStateToVoltage asserts voltageStatesSRAM: a -sram companion
  table per domain. MET.
- H-DVFM: initACCDPE derives each cluster state's frequency from the ACC
  DVFM slot registers 0x2X0e70040 + 0x20*state (bit 21 enable, M bits 12:4,
  P bits 3:0; f = ref*M/(P+1)). Every P-cluster state must match an
  ifane-max row exactly. Its MHz column is the real A13 P-core set (540, 912,
  1296, 1860, 2184, 2400, 2592, 2664). The integer-ratio rows were used:
  912/1296/2184/2400/2592/2664. E-cluster: 600–1728 MHz. MET (with H-DVFMFILL).
- H-DVFMFILL: the slot table ends where a slot repeats the state-0 value
  (iBoot fills unused slots that way). Without it, slots read 0 → extra
  states → "state < perfStateCount". MET.
- P-cluster reference is 12 MHz (a fixed /2), so the P-cluster M values are
  doubled to land on the table frequencies. MET: ApplePMGR init completes.
  AppleCLPCv3, AppleBTM, AppleT8030BTM and AppleT8030PPM start.

## Frontier H-FPIMM — SIMD/FP load/store with large immediates

- Next stop: a data abort in ApplePPMCPMS::initLocal at `str d0, [x21,
  #31528]`. Isolated test: the core stored at +0. The decoder tested bit 21
  (register offset) before the unsigned-offset class, but in that class
  bit 21 is imm12[11]. Every SIMD/FP LDR/STR with imm12 >= 0x800 was wrong.
- Fix: register offset only in class 0x3C with bits 11:10 = 10.
- Predicted signature: no data abort in ApplePPMCPMS; boot continues.
- Result: (pending clean run)


## Frontier H-AIC / H-AICN — interrupt controller

- AppleInterruptController::start ran but returned at once: no
  "InterruptControllerName" on its nub, because the pack's synthesized aic node
  differed from the real one (device_type "aic" vs "interrupt-controller",
  aic-version 1 vs 2, one reg window instead of two, no ipid-mask /
  #main-cpus / target-destinations).
- H-AIC: build the aic node from the real properties verbatim (pack keeps
  phandle 4). MET: start proceeds, then panics "ipid-mask property length is
  72 but should be 112".
- H-AICN: the AIC INFO register must report 576 IRQs (72 B = 18 words), not
  896. MET: AIC driver starts (4 reads, 596 writes). The boot still reaches
  the root-device wait.

## Frontier 49 — current position

- AppleA7IOP::start (0xFFFFFFF0083918EC) runs on the ANS node at ~549M. It
  calls IOInterruptEventSource::interruptEventSource (0xFFFFFFF0080E7CC8) for
  the mailbox interrupt, and that call does not return by 1.0B. So the code
  that creates the AppleA7IOPNub (0xFFFFFFF0083921D8 → 0xFFFFFFF008398A4C)
  never runs, and RTBuddy never starts. Note: the AIC driver starts later
  (~572M) than this registration.
- Next: find where registerInterrupt waits (interrupt-controller lookup vs.
  ANS interrupt specifier), then build the ASC/RTKit IOP model.

## Frontier H-CPUS1 / H-NOCLPC / H-SEGMENTS / H-IOP — the storage chain comes alive

- H-CPUS1: AppleInterruptController::start blocked registering its input
  with IOCPUInterruptController, which is created only after all CPUs check in.
  The emulator runs one CPU, but the tree lists six. Hypothesis: boot-arg
  `cpus=1` (standard XNU option). MET: AIC start completes. AppleA7IOP's
  interrupt registration returns, AppleA7IOPNub is created, and
  `RTBuddy(ANS2): start` runs. AppleANS2NVMeController and
  AppleANS2CGNVMeController probe the ANS2 provider (console lines
  logged). First panic after that: AppleCLPC power_map assertion
  (virus_power monotonicity) on the synthesized DVFM tables.
- H-NOCLPC: pmgr/clpc left out of the ADT (pack.omitNodes; this machine has
  no CLPC characterisation). MET: no panic; boot reaches the root wait.
- AppleANS2NVMeController::start (0xFFFFFFF0094495AC) blocks in
  waitForMatchingService("ANS2Endpoint1"), the RTBuddy endpoint service
  published once the IOP's RTKit endpoint map arrives.
- H-SEGMENTS: iBoot adds segment-ranges/segment-names to the IOP nub (32-byte
  entries {phys, iova, remap, size, flags}; names ';'-separated). Added for a
  __TEXT/__DATA pair in the carveout. MET: RTBuddy's segment parse returns
  an object.
- RTBuddy setPowerState(2) (0xFFFFFFF0083A7AC0) runs at ~602M. Its gated
  action marks a power transition pending and returns kIOReturnNotReady. The
  boot routines (0xFFFFFFF0083A82E8 / 0xFFFFFFF0083A8404) never run, and no
  ASC register is ever touched.
- H-IOP: devices.js gains the ASC/RTKit IOP model (CPU running, apple-mailbox
  layout, RTKit endpoint-0 handshake: HELLO → EPMAP(0x20,0x21) → power acks;
  level IRQ on ans interrupts[2] = AIC 419). It sits idle: the AIC shows
  IRQ 419 registered (MASK_SET 0x4134 bit 3, TARGET 0x368c) but never
  enabled (no MASK_CLR 0x41b4). Nobody listens on the mailbox yet.
- Next: follow RTBuddy's pending power transition to what is meant to
  complete it.

## Frontier H-RUNNING / H-PRELOADED — how iBoot hands the IOP over

- RTBuddy's config routine (0xFFFFFFF0083A60FC) reads rtb_* boot-args and nub
  properties: disable, power-managed, dont-power-on, stand-alone,
  no-shutdown, watchdog-enable, timeout, pre-loaded (→ cfg+76), running
  (→ cfg+77), no-firmware-service, asc-dram-mask, sram-index, … Without
  pre-loaded/running, setPowerState(2) defers the boot (kIOReturnNotReady
  path) and waits for a firmware service that, for ANS, never comes.
- H-RUNNING (pre-loaded=1 + running=1 on iop-ans-nub): behaviour changes.
  AppleANS2NVMeController::start now runs earlier (~616M) and takes a data abort
  in IOService::getProvider on RTBuddy's service: the parent registry object
  has a zero vtable word (0xFFFFFFE4CCAB0000). Panic backtrace taken by
  frame-pointer walk: 0x80911244 ← 0x808F018 ← 0x80977D0 ← 0x94497D4
  (controller start). The mailbox is still never read.
- H-PRELOADED (pre-loaded only): no crash, same deferred behaviour as before.
  Kept as the committed state.
- Next: with running=1, find what replaces or frees RTBuddy's service before the
  controller uses it (RTBuddy takeover path vs an emulator memory fault). Then
  the IOP model's HELLO/EPMAP handshake.

## Frontier H-XPAGE — page-crossing loads/stores

- With running=1, RTBuddy's object (vtable 0xFFFFFFF00781D368) had only the
  low 32 bits of its vtable pointer zeroed at ~589.7M. A watchpoint found the
  writer: `stp x1, x1, [x3, #32]` at 0xFFFFFFF00995CB88 (a zeroing loop) storing
  to 0x…70BFFC. The store crosses a page boundary, and the core wrote all
  8 bytes to consecutive physical addresses after translating only the first
  byte. The upper half landed in the next physical page: RTBuddy's object.
- Fix (logged before the run): any access crossing a 4 KiB boundary is split per byte
  and translated per byte. Targeted suites: test_emu, simd 30/30, mul 14/14,
  simdx 30/30.
- running=1 restored on iop-ans-nub. Predicted signature: no controller-start crash;
  RTBuddy proceeds to the IOP.
- Result: (pending)
- Result: MET (H-XPAGE). With running=1 there's no corruption, RTBuddy logs
  "RTBuddy(ANS2): Resuming...", and **the first-ever accesses to the ANS
  registers** happen (the frontier-49 signature predicted in HANDOFF.md).

## Frontier H-MBOX* / H-PWRACK — the RTKit handshake completes

Each step was diagnosed from the kernel's own code or RTBuddy's own debug dump.
Each hypothesis and its predicted signature were logged before the run.
- Register map from RTBuddy's panic dump: IDLE_STATUS 0x8000, MAILBOX_SET
  0x8100, MAILBOX_CLR 0x8104, INBOX_CTRL 0x8108 (AP→IOP), OUTBOX_CTRL 0x810C
  (IOP→AP). Send 0x8800/0x8808, receive 0x8830/0x8838.
- From AppleA7IOPV2::_getOutboxEmpty: EMPTY = bit 17, bits 18–19 = error.
  From the receive routine (0xFFFFFFF008397F30): pending count in bits 23:20
  of OUTBOX_CTRL. Each message's RECV1 upper word bits 23:20 = messages
  remaining (the loop stops at 1). The AP writes bit 0 to enable the interrupt.
- Mailbox interrupt: AIC 419 (ans interrupts[2]), the line AppleA7IOP unmasks
  (416 was tried and rejected).
- H-PWRACK: an IOP resuming from iBoot reports power ON (type 7, 0x20) after the
  final EPMAP reply (bit 51 = LAST).
- Result: the full handshake runs: HELLO(v11) → HELLO_REPLY → EPMAP(eps 0x20,
  0x21) → EPMAP reply → IOP_PWR_ACK 0x20 → AP_PWR_STATE 0x20 → ack. The console
  shows `AppleANS2NVMeController::start::394: Found the ANS2Endpoint1`, and there's
  no panic through 850M instructions.
- Next: the ANS2 endpoint protocol and NVMe controller registers (ans reg window 3,
  0x27ACC0000), then serving the rootfs image read-only.

## Frontier H-ANSBOOT — NVMe block boot status

- After the handshake, AppleANS2NVMeController programs the SART (48
  accesses), ANS window 4 (0x279000000: +0x1410/0x1420/0x1430 = 0x1000,
  +0x8000 = 9, +0x1810 = 0x80, +0x8008 = 7, +0x8014 = 1) and windows 1/2, then
  polls window 3 (0x27ACC0000, the NVMe block) at +0x1300.
- Hypothesis (logged before the run): +0x1300 = ANS BOOT_STATUS, and the firmware reports
  BOOT_STATUS_OK 0xde71ce55 (mainline Linux apple nvme). Pack data:
  iopModel.windowResets.
- Result: MET. One read, then
  `AppleEmbeddedNVMeController::SetNamespacesStruct(): Obtained 7 namespaces from DT`
  and `CreateDeviceInterrupt: ANS2 NVMe interrupt index - 0x4`.
  The controller then goes quiet (no MMIO, no endpoint messages) through 1.1B.
- Next: find what the controller waits on (thread trace from its start), then the
  NVMe register model (CAP/CC/CSTS/AQA/ASQ/ACQ, Apple linear SQ + NVMMU TCBs) and
  admin commands (identify), then I/O reads from the rootfs image.

## Frontier H-NOSPI — SPI pin functions on ans

- The controller start blocked resolving ans `function-spi0_sclk_config`
  (a GPIO pin-mux function on phandle 0x23, a GPIO controller this machine
  doesn't have). The code tolerates the property being absent.
- Hypothesis (logged before the run): leave function-spi0_sclk_config / _mosi_config
  off the mirrored ans node (pack.omitProps).
- Result: MET. The controller proceeds into NVMe init: Identify-data
  assertions (`ReleaseIDNode: 0 != data`, no NVMe command model yet), then
  `InitializeWallTime: IOBSD didn't show up in 60 secs` →
  panic "Could not initialize wall time".
- Diagnosis: clock scale. The core charges 41 timer ticks per instruction, so
  60 s of kernel time ≈ 35M instructions, too little for BSD to publish IOBSD.
  Next hypothesis (H-CLOCK): a configurable, more realistic ticks-per-instruction
  ratio (pack data), relying on WFI idle-skip for sleeping waits. It needs a full
  re-validation of the boot (the 41 came from early frontiers). Then the NVMe
  command model (admin Identify, linear SQ / NVMMU TCBs, I/O reads).

## Frontier H-CLOCK — instruction-to-time ratio

- Hypothesis (logged before the run): timer ticks per instruction becomes pack data
  (timing.ticksPerInsn) and moves from 41 to 4 (60 s ≈ 360M instructions);
  sleeping waits still skip ahead via WFI idle-skip.
- Result: MET. Clean boot to 1.8B: the wall-time step passes, and the NVMe
  driver reaches controller init. It reads NVMe CAP (+0x0/+0x4 of ans#3) = 0,
  SetNVMeProperties fails (0xE00002C9), `InitializeController Failed`. The
  cleanup path panics:
  "pmap_remove_range_options: attempt to remove mapping of writable
  PPL-protected I/O address 0x27ace8000" (the error path itself).
- Next: the NVMe controller model in ans#3. Registers (CAP, VS, CC, CSTS,
  AQA, ASQ, ACQ, doorbells), Apple's linear submission queue + NVMMU TCBs
  (mainline Linux apple nvme as behaviour reference), the admin commands
  (Identify controller/namespace, create I/O queues, features), then
  read-only I/O against the rootfs image.

## Frontier H-NVME / H-INTMS — the kernel enumerates the emulated SSD

- devices.js makeNvme: an NVMe controller in ans window 3 (0x27ACC0000).
  Registers: CAP/VS/CC/CSTS/AQA/ASQ/ACQ, doorbells, INTMS/INTMC, Apple linear-SQ
  doorbells. Admin commands: Identify ctrl/ns/list, features, create I/O CQ/SQ,
  log page, vendor accept. I/O: reads from a read-only backing (zeros without
  an image); writes refused. Completions are written to guest RAM with the phase
  bit; level IRQ on AIC 422 (ans nvme-interrupt-idx 4). Pack: nvmeModel.
- First run: IRQ storm on 422. The driver masks via INTMS and expects the
  line to drop. H-INTMS: line = completions pending AND NOT masked. MET.
- Kernel-side setup observed: linear-SQ/NVMMU programming (0x24xxx; TCB bases
  0x28108/0x28110, 0x28100 = 0x3F; TCB invalidate 0x28118 + status 0x28120 per
  command), AQA/ASQ/ACQ, CC = 0x460001, then the admin sequence: Identify ctrl,
  Set Features(7), Create IO CQ, Create IO SQ, Identify ctrl, Identify ns 1–7.
  Console:
    nvme: Vendor ID 0x106b / Model "APPLE SSD AP0128N (emulated)" /
    Serial FAKEDEVICE0000000001 / Found 7 namespaces / nsid[1..7] as nstype[0]
- Stop: `CreateEmbeddedBlockDevice: Start failure for NS 255` (Apple's NVRAM
  namespace: fNVRAMSize 0) → Initialize Controller Failed → cleanup panic
  (PPL I/O unmap of 0x27ACE8000).
- Next: Apple's vendor-specific Identify fields (namespace types, NVRAM
  namespace/size, NAND geometry: "S3E A0 Invalid 1x slc 1D 0 plane 0GB"),
  then I/O reads backed by the rootfs image (not in this container: fetch the
  18H17 rootfs from the IPSW and prepare it per ROOTFS-PREP).

## Frontier H-NVRAM — iBoot's NVRAM handoff

- /chosen nvram-total-size and nvram-proxy-data are zero in the IPSW template;
  iBoot fills them. Hypothesis (logged before the run): 0x10000 bytes, with the proxy data an empty
  CHRP NVRAM (one free 0x7F partition, header checksum per IODTNVRAM).
  Pack: chosenBlobs (image generated in boot.js).
- Result: MET. `AppleEmbeddedNVMeNVRAM::GetNVRAMSize: NVRAM size is 65536
  bytes`; AppleANS2CGNVMeController finishes init (now listed among the
  platform panic actions). Next stop: `panic: cannot find IOAESAccelerator`.
  The storage stack needs the SoC AES engine (aes node + driver). Content
  protection leads on to the SEP.

## Performance — profile and JIT v1 (in progress)

- Profile, 60M instructions of real boot (node --cpu-prof): stepBody decode/
  dispatch 37%, translate 15%, fetchInsn 7%, read/writePhys+readMem/writeMem
  ~14%, GC 4%, setReg 3%.
- JIT v1 (emu.js): basic blocks (≤64 instructions, one 4 KiB page) compiled
  to JavaScript functions over the interpreter's own helpers. Covers ADD/SUB
  imm/reg, MOVZ/N/K, ADR/ADRP, logical reg, LDR/STR unsigned imm, LDP/STP
  (x/w; offset/pre/post), B/BL/B.cond/CBZ/CBNZ/TBZ/TBNZ/RET. Precise faults
  (PC + count published before each memory access); invalidation on code-page
  writes. Off by default until differential tests pass.
- JIT v1, measured (host run, Node 22, first 100M instructions of the real
  boot): interpreter 41.1 s, JIT 28.7 s (1.43×). UART byte-identical.
  Lockstep (build/lockstep.cjs: interpreter and JIT machines compared after
  every JIT step): identical through 100,000,003 instructions / 19.95M steps.
  Differential (build/test_jit.cjs) on sampled kernel words: see result line
  below.
- Fixes found by lockstep: blocks embed VA constants, so the cache is keyed by
  VA within each PA slot (the identity-mapped alias reused a kernel-map block). Blocks
  never span a point where an unmasked timer could fire, nor run with an IRQ pending.
  Interrupt timing is identical to the interpreter's.
- The generic in-block path runs uncovered instructions through the
  interpreter with the pre-fetched word. A block ends at branches,
  system/exception instructions, or any PC change.
- Remaining cost: BigInt arithmetic and memory translation. The next step
  toward the order-of-magnitude goal is register/flag state as Numbers (or a
  WebAssembly backend with i64), not more dispatch work. Usage: JIT=1 for
  snap.cjs; m.setJit(true) in code. Off by default until a lockstep pass
  across the interrupt-driven part of the boot (>440M) is recorded.
- Differential result (test_jit.cjs, the interpreter run for exactly the JIT block's instruction
  count): 8,001 sampled kernel words, 21,860 random-state cases, 0 mismatches.

## Next frontier (recorded, not started): IOAESAccelerator

- Panic after NVMe init: `cannot find IOAESAccelerator`. Driver:
  AppleS8000AESAccelerator (IONameMatch aes,s8000). Real node /arm-io/aes:
  reg 0x235008000 + 0x23D2D0000 (0x4000 each), interrupts 0x1C7, aes-version 3,
  iommu-parent 0x59 = /arm-io/dart-sio/mapper-aes,
  clock-gates 0x55 = /arm-io/sio/iop-sio-nub.
- Chain to model: (1) DART (dart-sio) with real page-table walking for DMA;
  (2) the SIO IOP: a second RTKit coprocessor (reuse the ANS IOP model:
  mailbox map, handshake); (3) the AES engine (command FIFO, key slots,
  DMA). The system volume itself is unencrypted on iOS 14, but the kernel
  requires the service before continuing.

## Session 2026-12-07 (cloud) — repo-side reconstruction toward the f566 state

Context: the handoff-V3 working tree (log f447–f577, SEP-era devices, seeds, overlay tools)
was never pushed. This session rebuilds from what the repo holds. Numbering: r-entries
(r1, r2, …) for this lineage, so they never collide with the local f-series.

- r1 (assets). Kernelcache range-fetched from Apple's 18H17 IPSW (kernelcache.release.iphone12b):
  46,748,272 B, SHA-256 2bf684f4…e4f246 — matches HANDOFF-V3 §3. DeviceTree.n104ap.im4p
  extracted → build/devicetree-n104ap.bin. Rootfs: 018-61920-016.dmg (5.57 GB, UDIF, LZFSE
  chunks) → tools/udif_extract.py → rootfs/rootfs-18H17.img, the Apple_APFS partition only:
  8,483,758,080 B = 2,071,230 × 4 KiB; NXSB block_count 0x1f9abe = 2,071,230 agrees exactly.
  SHA-256 3daf5221…206cec0. (HANDOFF-V3 quotes 8,483,792,384 B / a 66-hex-digit SHA; the
  container's own block count is the authority here.) All local only, gitignored.
- r2 (core). docs/index.html carries the newest pushed core: emu.js (f491/f523/f537 era: EL0
  contexts, stage-1 permission faults) and boot.js (f469–f486 trust-cache handoff, f415–f445
  root-matching, f409 system-volume-auth-blob, f483 anchor gap). docs/translator-pack is the
  SEP-era pack (sepModel, aesModel, sio/pmp/smcModel, filesystemsMirror, trustCacheHex).
  Promoted all three into build/. packcheck 3 copies identical; test_emu, simd, simdx, mul,
  keytest, adtcheck green.
- r3 (devices). devices.js rebuilt for that pack: one makeAscIop per RTKit node (ans, sio,
  pmp, smc, sep) from the pack; SIO asio app (START→STARTED v9, else ACK, tag/ep echoed);
  SMC app (INIT 0x17 → SRAM base; other keys logged unanswered) + SRAM window; AES completion
  contract (+0x200 → IntStatus bit0, W1C, level IRQ 455); NVMe window 3 over a read-only
  image + RAM copy-on-write overlay (writes land in the overlay; overlay file load/save).
  All 63 devices attach. JIT run: 2.5–4 M instr/s.
- r4 (first boot b1). PANIC ~650M: `RTBuddy(SMC)::_handleEPRollCall … REQUIRE failed:
  kRtbIopStatusVersionOk == _processor->getIopStatus()`. SMC is the first IOP touched
  (iop-smc-nub omits pre-loaded → "RTBuddy(SMC): Resuming..."). Mailbox: AP pops reset
  HELLO; sends SET_IOP_PWR 0x220; model acked at once (7/0x220); AP sends HELLO_REPLY; model
  sends EPMAP → panic. Breakpoint trace (runs/probe_status.cjs) on setIopStatus
  0xFFFFFFF0083A89D0 (stores processor+212): status 4 at the power request; 5 (VersionOk) from
  the HELLO handler (lr …83B3D14); 8 from the IOP-power-state handler (…83B406C: power state
  0x20 → 8) — then roll call (…83B3DD0) sees 8. The AP processes queued messages in order, so
  an instant PWR_ACK is consumed before the EPMAP.
  Hypothesis r4: the IOP acks SET_IOP_PWR only after the HELLO/EPMAP handshake completes.
  Model change: during the handshake the ack is held and sent on the AP's final EPMAP reply
  (the existing H-PWRACK point). Predicted signature: no SMC roll-call panic; SMC reaches
  power-on; later IOPs (ANS, PMP, SIO, SEP) start their handshakes. Verdict: (b2, below).
- r5 (volumes). tools/author_volumes.py authors xART (0x100), Preboot (0x10), Data (0x40),
  Baseband-Data (0x80), Update (0xC0), Hardware (0x140) — names/roles from the
  /filesystems/fstab mirror — into rootfs/volumes.overlay (46 blocks). Same checkpoint
  (xid 55) edited in place: 40 blocks allocated from chunk 0 (bitmap bits + chunk/CIB/device
  free counts 158657 → 158617), container omap leaf gains the 6 superblocks (oids
  0xc348…0xc356), nx fs_oid[] + next_oid updated in block 0 and the checkpoint copy.
  Volumes: plain inode numbering (no VOLGRP system-ino-space feature), incompat
  normalization-insensitive (as System), unencrypted. Data = System's /private/var directory
  skeleton (85 dirs + the symlink; staged_system_apps and MobileAsset kept as empty dirs,
  files not copied) + wireless/baseband_data, MobileSoftwareUpdate, hardware.
  Host check (own reader, independent of the writer's code paths): every object checksum
  valid, each superblock resolves through the container omap, each fs tree walks fully in
  key order, free counts consistent. No kernel verdict yet.
- r4 verdict (b2, from snap-b1-500m): MET. No roll-call panic; "RTBuddy(SMC/PMP/ANS2/SIO):
  Resuming", "AppleSEPManager::start: registered", "AppleANS2NVMeController::start: Found the
  ANS2Endpoint1", ApplePMP started, AppleSmartIO start. New: "RTBuddy(SMC): WARNING: ping
  timeout" (repeating).
- r6: SMC EP0 traffic (tools/probe_iop.cjs) shows unanswered type-3 management messages
  (0x0030_6d6c_0000_0000, 0x0030_b568_0000_0001, …). Hypothesis: RTKit ping; the IOP answers
  type 4 with the payload echoed. Predicted: ping warnings stop. Verdict: MET — every type-3 now
  has its type-4 pair in the trace (4 pings by 800M, all acked).
- r7: SMC app endpoint: after INIT the AP issues key commands (0x13 GET_KEY_INFO CLKH, WKTP,
  RGEN, LGPE, battery B0*/CH*/BM*; 0x10 READ aDC#, MBSW; 0x11 WRITE NTAP, D1DR) and waits.
  The model holds no SMC keys; it now answers every key command with SMC result 0x84
  (key not found), command ID echoed. Predicted: AppleSMC proceeds past its key probe.
  Verdict: MET — the key walk runs to completion; drivers that need a key say so
  ("AppleSMCHighVoltageCharger::probe: failed (84)") and continue. A keyed SMC model
  (battery/thermal keys) is a later frontier if a consumer turns out to need real values.
- r5 kernel exam (b3, overlay loaded): no panic; boot reaches
  `Waiting on <dict>…IOMedia…UUID 13DA1632-A062-41AC-899D-0004762289A1…` → "Still waiting for
  root device". The UUID is the System volume's own (vol_uuid read from the image), so the
  matcher is right; the NVMe controller simply never ran: zero NVMe commands, zero disk reads
  after 1.0B. One register polled 960× in 10M instructions: NVMe window +0x1300 → 0.
- r8: +0x1300 is the ANS BOOT_STATUS already solved at H-ANSBOOT (0xde71ce55). The SEP-era pack
  copy carried no nvmeModel.resets (its separate nvme-model/nvme.js, never pushed, presumably
  held the value). Restored as pack data in all 3 copies (packcheck green). Predicted: the
  controller proceeds to "Obtained 7 namespaces", issues admin commands, then reads block 0 of
  ns1 and the APFS container probes. Verdict: (b4).
- r8 verdict (b5): MET once a harness bug was fixed — makeNvme.restore() cleared the register
  file without re-seeding the pack resets (b4 resumed from a pre-init snapshot and read 0
  again); restore now re-seeds resets and the queue state. b5: "Obtained 7 namespaces from
  DT", "ANS2 NVMe interrupt index - 0x4", "Successfully initialized NVMe CoastGuard".
- Asset note: DeviceTree.n104ap.im4p's payload is LZFSE-compressed; the first extraction
  wrote the compressed bytes. Re-extracted decompressed: 220,328 B.

### r9 — AES command FIFO + FLAG completion
Hypothesis: "cannot find IOAESAccelerator" happens because the AppleS8000AES self-test sleeps on an async completion that never arrives. The IRQ handler at …91e0118 takes the bit-5 path, reads the completion code from +0x30 and compares it with [obj+340]. Model: parse the FIFO words at +0x200 (lengths KEY1/IV5/DATA4/STORE_IV2/FLAG1); a FLAG with bit27 queues its low byte at +0x30 and sets IntStatus bit 5.
Predicted: no IOAESAccelerator panic; the boot moves on.
Verdict (b6): MET. The boot got past the AES self-test and the AES accelerator start, through ACM, SSE, PPM and AppleSEPKeyStore. New panic: "AppleS8000AESAccelerator::Powering Down AES Block while Commands still in FIFO" (…91e2700). It comes from `tbz [regs+0x24], #1` at …91e1de8.

### r10 — AES FIFO status register
Hypothesis: +0x24 is FIFO status. The driver reads bits 15:8 (fill level, polled <127), 15:11/15:12 (sub-levels) and bit 1 (empty, required before power-down). Commands execute synchronously in the model, so the register reads 0x2.
Predicted: no "Commands still in FIFO" panic.
Verdict r10 (b7, resumed from b1-500m; the first b7 resumed from a post-panic snapshot and was void): MET. There is no FIFO panic, and NVMe init completes (7 namespaces, NAND Ready). New stop: "Still waiting for root device" on IOMedia UUID 13DA1632-…. The NVMe log shows only 4 I/O reads on ns1: LBA 0 ×3, then LBA 1. Nothing follows.

### r11 — GPT on namespace 1
Hypothesis: on device, disk0 (ns1) carries a GUID partition table whose partition 1 (disk0s1) is the APFS container. The volumes are disk0s1sN. The LBA0/LBA1 reads are the partition-scheme probes (MBR, then GPT header). The model serves the bare container with no GPT, so no partition media is published, the APFS container scheme never matches, and the volume UUID never appears. Fix (environment, disk layout only): synthesize a protective MBR, a GPT header and entries at LBA 0–5. Partition 1 has APFS type 7C3457EF-0000-11AA-AA11-00306543ECAC and starts at LBA 6 with the image. A backup GPT sits at the end. Invented but consistent disk and partition GUIDs. The image and overlay stay container-relative.
Predicted: reads of LBA 2+ (entries), then LBA 6 (NXSB), then the checkpoint area (6+0x3a69…) and omap/volume reads. An APFS container gets published, then a root mount or the next stop.
Verdict r11 (b8): MET. The kernel found the GPT: "Got boot device = …/IOGUIDPartitionScheme/Container", "BSD root: disk0s1s1". apfs mountroot: checkpoint xid 55, mounted volume AzulSecuritySky18H17.N104N841OS (UUID 13DA1632-…), and launchd ran (initproc). New stop: NVMe assert "PRPEntryCount <= fPRPSize/8+1" (AppleNVMeRequest.cpp:779), then "disk0s1: resource shortage" on the 4 MB dyld shared cache read. initproc exits: "dyld cache load error: code signature registration for shared cache failed" / libSystem not loaded.

### r12 — NVMe MDTS
Diagnosis (bp at …947b904 via tools/snap_before.cjs + bp_mem.cjs): request length [req+208] = 0x40000 (64 pages), fPRPSize [req+424] = 0x100 = 8<<MDTS (MDTS=5 → 32 entries + 1). The block layer issues 256 KiB requests, independent of MDTS, while the PRP buffer is sized from MDTS. Hypothesis: the model's MDTS 5 is smaller than the real controller's. MDTS 8 (1 MiB, 2 KiB PRP buffer, one page) covers it.
Predicted: no PRPEntryCount assert, the shared cache read succeeds, and the boot moves past dyld in launchd.
Verdict r12 (b9): MET. No PRPEntryCount assert, and the dyld shared cache loads ("dyld: setting comm page"). New stop: initproc exits with reason namespace 2 (signal), subcode 4 = SIGILL.

### r13 — stale code fetched in launchd (JIT coherency)
Diagnosis (emu.undefLog + tools/probe_fault_page.cjs, deterministic in JIT mode from b1-500m): EL0 undefined instruction at VA 0x18e504000 (shared-cache text, file offset 0xa8000), insn 0x6562206f (ASCII "o be"). At the moment of the fault the page-table walk gives PA 0x80d2e8000, and that PA already holds the correct code (0x540004c0, matching the cache file). So the CPU executed stale bytes: the JIT block carries its words pre-fetched (`c.x(w)`), compiled when the page held old data.
Hypothesis r13: writePhys skipped invalidation because the per-array `.jit` flag was missing. Change: invalidate on `jitPages.has(pa>>12)`.
Verdict (b10): NOT MET. Same SIGILL. Next lead: `jitVa` hits are keyed by VA only (`hit.va === pc`) with no PA check. If the VA is remapped to a new PA without a TLBI that clears jitVa (an invalid→valid map needs no TLBI on ARM), the old block keeps running. Fix to try: store the PA in the jitVa entry and re-translate (or compare the TLB PA) before using a hit. Quick check: rerun b10 with JIT=0 past 1.03 G; if launchd survives, the bug is JIT-only.

### r14 — JIT VA cache PA check: NOT the cause
Change: re-translate on each jitVa hit and compare PA. Verdict (b11): same SIGILL. Reverted (it cost speed).

### r15 — JIT blocks ran into the physically-next page
Decisive test (tools/run_until.cjs from snap-prelaunchd, ~890M): with JIT=0, launchd does NOT fault; it runs to fsck. So the bug is JIT-only. Root cause: in jitCompile, the loop guard `(pa & 0xFFF) <= 4092` passes again when pa wraps to offset 0 of the next page. A block starting near a page end kept compiling words from the PA-contiguous page, which is not the page its VA maps to (fault VA = exact page start 0x18e504000). Fix: stop the block when pa reaches a page boundary (n > 0).
Verdict: MET. With the JIT on, launchd runs past the shared cache with no SIGILL. JIT differential test: 0 mismatches.

### r16 — fsck: authored omap nodes
fsck_apfs: "btn: invalid btn_table_space (0, 64), given btn_flags (0x7)". Apple sizes a fixed-kv node's TOC to the node's capacity rounded up to 8 entries (orig container omap root: 448 = 112×4; sysvol omap index root: 576). Fix in tools/author_volumes.py (fixed_cap / fixed_toc). Verdict: MET (object map check passes).

### r17 — fsck: volume superblocks; mount-phase-1: Preboot
fsck: "apfs_next_doc_id (0) should not be less than MIN_DOC_ID (3)". Set it to 3. Verdict: MET. fsck reports "QUICKCHECK ONLY; FILESYSTEM CLEAN", and xART (disk0s1s2) and Preboot (disk0s1s3) mount.
Next: mount-phase-1 exit(66), "failed to mount /private/preboot/<BMH>/usr/standalone/firmware". Authored <BMH>/usr/standalone/firmware and <BMH>/System/Library/Caches in Preboot, with BMH = pack deviceTree.bootManifestHashHex, the hash the fake iBoot publishes.
Also noted: kernel warning "fs_alloc_count mismatch … 6 != 11" for authored volumes (total_blocks_alloced too low); RTC is unset (fsck sees current time ≈ 207 s).
Iteration speed: snap-prelaunchd.gz (≈890M, taken just before the NVMe "NAND Ready" line) + tools/run_until.cjs (RELOAD_OVERLAY, SAVE_EVERY) cut one launchd iteration from a full replay to about 5 min.

### r18 — ID_AA64ISAR0_EL1 (speed)
Observation: after mount-phase-1 the boot is not crashing but crawling (1.5–2.2 M/s, JIT coverage 99.9%, average block 4.2 insns). The hottest kernel PCs (…832d694/…832d794) are corecrypto's NEON software SHA-256 (rev32 + vector adds): code-signing page hashes for every page paged in. ISAR0 was unmodelled and read 0, so the kernel and userspace see no AES/SHA/atomics and use the software paths, even though this core implements AESE/AESD/AESMC/AESIMC/PMULL, SHA1*/SHA256H/H2/SU0/SU1 and LSE atomics.
Hypothesis: advertise exactly those (ISAR0 = 0x201120; CRC32 left 0, not implemented). corecrypto then takes the hardware-instruction paths, with many fewer instructions per hashed page.
Predicted: a fresh boot reaches the same milestones (fsck clean, xART/Preboot mounted) at a lower icount and higher effective speed, with no new undefined instructions.
Verdict r18 (b12, fresh boot): no regressions. Same milestones (fsck clean, xART + Preboot mounted, no undefined instructions). Effective speed unchanged at ~1.7 M/s; the SHA-path effect is not yet measured, so speed is INCONCLUSIVE.

### State at end of session (2026-12-08)
No crash. After Preboot mounts (≈1.75 G) the UART is silent through 3.15 G. Sampling (tools/hotpc.cjs, snap-b12-3000m): 0/3000 samples in EL0, and the hot functions are scheduler and context-switch code (…81c1a60 thread-state PAC sign/switch, …7acc648 with a CNTVCT timestamp on switch, …7ac7bec). The kernel is cycling between waiting threads. Leading hypothesis (not yet proven): mount-phase-2 waits on the Data volume (disk0s1s4), which needs the keybag (MKB_INIT → SEP). SEP mailbox traffic in that window is ~1 message (tools/probe_ioplog.cjs). Next: identify the blocked launchd boot task, then answer the SEP per HANDOFF-V3 Part A.
Fast iteration: snap-b12-*.gz (fresh boot with ISAR0, current overlay) every 500M; tools/run_until.cjs with SAVE_EVERY for finer resume points.

### r19 — SEP firmware preload (the SEP is booted by the AP kernel)
Finding: AppleSEPManager boots the SEP itself. AppleSEPBooter::bootSEP drives a SEPROM bootstrap protocol on EP_BOOTSTRAP (status check 1 → BootTz0 → status check 2 → LoadSEPART from xART → IMG4 → "SEP booting"). The firmware comes from AppleSEPFirmware::fromPreload, i.e. /chosen/memory-map "SEPFW", gated by chosen/sepfw-load-at-boot (=1 in the real N104AP ADT). Our fake iBoot published neither, so the manager registered with no SEP ever booted, and the boot idles (state at end of 2026-12-08 session). The kernel does not parse the image; it maps it to the SEP.
Change (environment only): the fake iBoot preloads the real sep-firmware.n104.RELEASE.im4p (from Apple's IPSW; local only under rootfs/sep/, never committed) into the anchor gap at TC + 0x100000 (anchorGap widened 0x200000 → 0x1000000; pack.sepFirmware), and publishes SEPFW + sepfw-load-at-boot=1.
Predicted: the AP now sends EP_BOOTSTRAP messages to the SEP mailbox (SEND 0x8800 writes in the census). The model doesn't answer them yet, so expect a "SEP ROM timeout" / "status check 1 failed" style stop. That message gives the first opcode to model.

## r19 verdict — NOT MET (new panic)
b13: with anchorGap 0x1000000 the trust cache lands at PA 0x800004000; kernel panics "pmap_enter_options_internal: page locked down ... pa=0x800004000". AP never sent EP 0xFF traffic.

## r20 hypothesis
anchorGap 0xC00000 (TC at 0x800404000, SEPFW at 0x800504000, ends below kernel 0x801004000) removes the lockdown panic; AppleSEPBooter then sends EP_BOOTSTRAP (0xFF) commands to the SEP mailbox.

## r20 verdict — NOT MET; root cause found
b14 panics the same way at pa=0x800404000: RTBuddy maps the ANS firmware carveout (iopRegions iop-ans-nub, 0x800000000+0x800000 — traced via RTBuddyFirmwareBundle map, bundles 0x800000000/0x800400000 size 0x400000) and the widened gap put the PPL-locked trust cache inside it.

## r21 hypothesis
Move the ANS carveout to 0x818000000 (between SIO 0x810000000 and SEP 0x820000000); TC/SEPFW then sit in free DRAM below the kernel. No lockdown panic; AppleSEPBooter sends EP 0xFF bootstrap traffic.

## r21 verdict — NOT MET; hypothesis wrong
b15 panics identically. Bundle trace: the 0x800000000/0x800400000 (and 0x810000000/0x810400000) 4 MiB maps are NOT ADT region-base fills (built ADT has ANS 0x818000000) — the kernel itself hands DRAM 0x800000000-0x800800000 to IOP buffers. ANS move reverted.

## r22 hypothesis
anchorGap 0x804000 (TC at 0x800800000, above the IOP-buffer range, as the pre-r19 TC at 0x800E04000 was), SEPFW at TC+0x10000 ending 0x800FD8000 < kernel. Lockdown panic gone; AppleSEPBooter sends EP 0xFF traffic.

## r22 verdict — MET (panic) / SEP still silent
b16: no lockdown panic; boot reaches user space past 1G (root disk0s1s1, AppleSEPManager "registered", power state 0 -> 2). AP pops the RTKit HELLO from the SEP mailbox, enables the I2A irq (0x810c=0x20001) and waits.

## r23 finding — cold boot never calls bootSEP
bootSEP (0x...8c0edb4) has two callers: 0x...8c18680 (inside the IOHibernateState==2 wake routine 0x...8c18368, called from _setPowerState 0x...8c1ad04) and 0x...8c1afd4 (_setPowerState, only when +200 == 1; +200 is set from IOPMSystemSleepType in a virtual at 0x...8c1b7a0). Cold boot: +204 = 0 -> _setPowerState marks SEP on (state 2) and waits. So on cold boot this kernel expects iBoot to have booted sepOS already; the emulator must play a *running* sepOS on the mailbox (HANDOFF-V3 Part A), not the SEPROM. ROM-mode census (no HELLO, from 500M to 1.1G): AP sends nothing — it waits for sepOS to speak first.
Tools: tools/bp_bt.cjs, fnstr.py, blxref.py, fn_trace.cjs, sep_rom_census.cjs.

## r24 hypothesis — sepOS discovery
Decoded AppleSEPDiscovery::_msgReceived: EP_DISCOVERY = 0xFD; byte2 opcode 0 = advertise_ep (byte3 id, bits 63:32 name, first char in MSB; nub "sep-endpoint,<name>" via template "sep-endpoint,xxxx", trailing spaces trimmed), opcode 1 = advertise_ep_ools. AppleSEPKeyStore matches "sep-endpoint,sks". Boot stalls after xART/Preboot mount (data volume needs the keybag) with zero AP->SEP sends.
Prediction: sepOS model advertising sks (id 8) when the AP enables the mailbox -> the kernel exposes the sks nub, AppleSEPKeyStore attaches, sets OOL buffers and sends its first sks request(s) to EP 8 (logged). Resume from snap-b16-500m.

## r24 verdict — PARTIAL
sks advertised (2 discovery msgs consumed by the AP); AppleSEPDiscovery builds nub "sep-endpoint,sks" (name builder hit, x2=0x736b7320). Through 2.8G no AP->SEP send; the keystore's lazy endpoint lookup (0x...905e6d4: waitForMatchingService("sep-endpoint,sks")) never runs — nobody has asked the keystore anything yet.
At 2.5G every thread is blocked: kernel samples are all the idle thread (0x...7acc6f8 loop, no WFI); user side is one launchd libdispatch worker polling gettimeofday (shared-cache slide 0x13d30000, tools/dsc_addr.py). Timer IRQ every ~1800 insns: emulated time only advances per instruction, so timed waits crawl.

## r25 hypothesis — idle-loop time skip
Treat the idle loop head (pack.idleLoop.pc) like WFI: skip emulated time to the timer deadline. Prediction from snap-r24-2500m: idleLoopSkips climbs, emulated time advances orders faster, launchd's timed wait expires and the boot moves past the Preboot mount (new console output and/or first keystore request).

## r25 verdict — MET (time) / stall is not a timeout
snap-r24-2500m -> 2.9G: 53,409 idle-loop skips; emulated time advanced 5.45e9 vtime (~909 s at 4 ticks/insn, 24 MHz) in 400M instructions (~13x). No new console output, no SEP traffic: launchd is blocked indefinitely, not on a timer. Idle skip kept (general speed-up).

## r26 finding + hypothesis — the blocked boot task is init_data_protection
Process census 1.3G-1.45G (tools/proc_ident.cjs, code-signing identifiers): mount, mount_apfs x2, launchd, and com.apple.seputil. launchd boot task "data-protection" runs /usr/libexec/init_data_protection (symlink -> seputil, CSIdentityOverride com.apple.seputil; seputil picks its mode from argv[0]). seputil strings: gigalocker-init, /private/xarts, "%s/%s.gl" — it initialises the SEP gigalocker on the xART volume through the SEP xART/ART services. tools/apfs_cat.py now decodes decmpfs (zlib resource fork) to extract it.
Prediction: also advertising xars/xarm/arts/artr (ids 9-12) -> AppleSEPXARTService / ART services attach, init_data_protection proceeds and the AP sends its first requests to those endpoints (logged); the console moves past the Preboot mount.

## r26 verdict — PROGRESS (new panic)
All 10 discovery messages consumed; AppleSEPXARTService attached to an advertised endpoint and panicked: "REQUIRE fail: kXART_buffer_size <= ds->getSepPageSize() * ds->getSendOolMaxPages() @ AppleSEPXARTService::start:403". OOL max of 1 page too small.
## r27 hypothesis
OOL [min 1, max 64] both directions -> xART service starts; init_data_protection's gigalocker exchange begins (first AP->SEP requests logged).

## r27 verdict — MET (panic gone) / still no AP->SEP request
To 1.8G: no panic; AppleSEPARTService starts ("_ensure_nvram_readable: Got IODTNVRAM OK"), ANS2 endpoint found, AppleCredentialManager matches. All 10 discovery messages consumed. Still zero AP->SEP messages. Next: find what init_data_protection (seputil) now blocks on.

## r28 finding — init_data_protection blocks forever in gethostuuid
WASM core (CORE=wasm, ~45 s to 1.8G), assets rebuilt from the public IPSW (rootfs System volume extracted with udif_extract: 8,483,758,080 B, sha256 3daf5221…; author_volumes overlay regenerated). Census (tools/svc_census_w.cjs, svc_return_w.cjs): at 1.2795G a process stats "/private/xarts" from its main image, then calls syscall 142 gethostuuid(uuid, timeout={0,0} = wait forever) and is still inside it 150M insns later. The gigalocker is "/private/xarts/<uuid>.gl", so this is init_data_protection waiting for IOPlatformUUID.
Kernel (0x…8107100): IOPlatformUUID is built from /chosen "unique-chip-id" (+ "chip-id") as a v5 UUID and published; with no unique-chip-id it returns without publishing (cbz x0 after getProperty). Our /chosen has chip-id but no unique-chip-id (real iBoot always writes the ECID there).
## r28 hypothesis
Add /chosen/unique-chip-id (u64 ECID, model-fixed value, pack chosenEnv hex) -> IOPlatformUUID published -> gethostuuid returns, init_data_protection proceeds to the gigalocker / first AP->SEP xART request (logged), new console output past the Preboot mount.
## r28 verdict — MET (new stop)
IOPlatformUUID published; gethostuuid returns. Console: "init_data_protection: Gigalocker file (/private/xarts/4AFFF97C-6754-558B-BD88-FA70E68811BE.gl) doesn't exist" -> "Failed to initialize gigalocker: 2" -> panic "userspace panic: boot task failure: data-protection - exited due to exit(2)". Restore creates the gigalocker (seputil --gigalocker-init talks to sepOS); it is restore-time state like the authored volumes.
## r29 finding — gigalocker logic (seputil 0x100007744)
init_data_protection mode: needs /private/xarts/<IOPlatformUUID>.gl to exist with size > 4 MiB (st_size>>21 > 2), then calls the SEP user client (selector 0x2c = 44, the path as 1024-byte input) -> "Gigalocker initialization completed". Missing file: only --gigalocker-init (restore) creates it: open(O_RDWR|O_CREAT|O_EXCL, 0600), F_PREALLOCATE contiguous, ftruncate 6 MiB, fsync (helper 0x1000095b4) — zero-filled, then the same selector-44 call.
## r29 hypothesis
Author that restore-time file into the overlay (author_volumes.py: xART root, 6 MiB, one contiguous zero extent, mode 0600 root; J_DSTREAM_ID + J_FILE_EXTENT + extent-ref J_PHYS_EXT; volume file/alloc counters). Prediction: console "Gigalocker file (...) exists"; seputil issues IOConnectCall selector 44 -> the kernel's SEP user client sends the first AP->SEP request on an xART endpoint (sep appLog a2i), or a new, specific error.
## r29 verdict — MET (gigalocker) / new stop: emulator bug
Console: "Gigalocker file (...) exists" + "Gigalocker initialization completed" (no SEP traffic). Then panic "boot task failure: data-protection - exited due to SIGSEGV". tools/el0_faults_w.cjs + step_trace_w.cjs: pc 0x19ddbce2c `ldrsb x8, [x10, #0x1b]` (0x39806d48) loaded byte 0xff as x8 = 0xffffffff; `cmn x8, #1` missed, `ldr x0, [x9, x8, lsl #3]` -> FAR 0x96db2e150.
ROOT CAUSE (both cores): LDRSB/LDRSH immediate/register forms had the opc widths swapped — opc 2 (Xt) was sign-extended to 32 bits and opc 3 (Wt) to 64. Differential fuzzing could not see it (both cores agreed); llvm-mc confirms 0x39806d48 = ldrsb x8. Fixed in emu.js (generic ld/st), wasm lib.rs h_ldst, fast.rs LDST, jit.rs ldst_body.
## r30 hypothesis
With the LDRSB/LDRSH fix, init_data_protection completes; launchd moves to the next boot task (keybag: keybagd --init) — first AppleKeyStore / sks traffic or a new, specific stop.
## r30 verdict — MET (SIGSEGV gone) / new stop
init_data_protection: "can't open '/private/preboot/<bmh>/usr/standalone/firmware/sep-firmware.img4'" -> "rejecting zero-byte firmware" -> "auto load failed" -> exit(5) -> boot-task panic.
seputil (0x100002e24, 0x100003d50): reads IODeviceTree:/arm-io/sep "sepfw-loaded" (u32); non-zero ("SEP firmware preloaded in memory") skips the auto load. Our /arm-io/sep mirror has no sepfw-loaded (iBoot adds it when it preloads).
## r31 hypothesis
iBootAddedProps.sep: sepfw-loaded = 1 (we do preload, r19) -> seputil skips the auto load, init_data_protection exits 0, launchd runs the next boot task (keybag).
## r31 verdict — REFUTED (reverted)
Kernel panics early: "4 is locked down (0x2800000000000000), cannot enter" after AppleSEPManager "control endpoints created". sepfw-loaded is not an iBoot property: the kernel itself sets it (0x…8c14e3c, in the user-client firmware-load path next to protected-data-access / sepfw-load-at-boot) once sepOS is loaded; presetting it sends AppleSEPManager down the already-loaded path. Reverted.
Consequence: on this cold boot sepOS is loaded by userspace — init_data_protection (seputil) reads <Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4 (personalized IMG4 that restore writes) and hands it to the kernel, which boots it through the SEPROM and sets sepfw-loaded.
## r32 hypothesis
Author the restore-time personalized SEP image: <Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4 = IMG4 { Apple's IM4P unchanged, IM4M issued by the model's signing root (ECID/CHIP/BNCH from the pack, sepi DGST = SHA-384(IM4P)) } (tools/author_sepimg4.py, author_volumes.py). Prediction: seputil reads it and calls the kernel's load-firmware method; the kernel sends the SEPROM bootstrap traffic (EP 0xFF) to the sep mailbox (logged), or a specific img4/load error.
## r32 verdict — MET (load reached the kernel) / new stop
seputil hands the image to the kernel: "AppleSEPFirmware::_copyInFirmware: sepos_va:<ptr> sepos_avail_size: 0x7cc000" (= our SEPFW region), then panic "Unexpected fault in kernel static region", bcopy writing VA 0xfffffff006810000 (= static VA of SEPFW PA 0x800810000), ESR 0x96000047 (L3 translation, write).
tools/va_watch_w.cjs / va_unmap_w.cjs: the SEPFW VA is mapped (IM4P header readable) from boot until ic 15,823,375, where arm_vm_init writes TTBR1_EL1 (0x…81c14f0) with the final tables: only the TrustCache range of the gap below the kernel survives.
## r33 hypothesis
Place SEPFW after the ADT and extend top_of_kernel_data over it (boot-data region, always mapped). Predictions: no lockdown panic; _copyInFirmware completes; the kernel starts the SEPROM bootstrap (EP 0xFF traffic logged) / sets sepfw-loaded.
## r33 verdict — MET (copy) / new stop: SEPROM silent
_copyInFirmware completes; AP sends EP 0xFF tag 1 op 2 (status) -> no answer -> "SEP ROM timeout - no response" -> "SEP Boot Failure: status check 1 failed - 0xe00002d6". Wait loop 0x…8c0ec88: flag +164 set before the send, 1 s commandSleep, cleared by _bootAction (0x…8c0e690) on a reply. _bootAction jump table (101..108): 101 ping, 102 status (clears +164, stores data in +174), 103/104 data, 105 Tz0 accepted, 106 IMG4 accepted, 107 SEPART accepted, 108 resumed. Next request after status: op 6 (0x601) with the image page number in bits 63:32.
## r34 hypothesis
SEPROM model on EP 0xFF: reply op+100; op 6 reads the IMG4 from the page given, verifies it against the model signing root / ECID / sepi digest, replies 106. Prediction: status checks 1 and 2 pass; the kernel proceeds to expect sepOS (new console lines / next stop).
## r34 verdict — PARTIAL
Status reply consumed ("_bootAction: SEP status: 0") -> panic "unexpected status 1:0". Boot sequence (0x…8c0f0a0): status must be 1; op 5 (boot Tz0, 0x501ff) -> 105; status must be 2; then op 6 (IMG4).
## r35 hypothesis
ROM state: status 1 at reset, 2 after Tz0 (op 5), 3 after a verified IMG4 (op 6). Prediction: past both status checks; rom-img4 verdict 'ok' logged; next stop is sepOS bring-up.
## r35 verdict — MET: SEP booted, data protection passed, Data volume mounted
ROM log: status 1 -> Tz0 (105) -> status 2 -> op 6 IMG4 (iova 0x4000, read from the SEPFW region) verdict ok -> 106. Console: "SEP accepted IMG4", Obliterator check, Data mounted on /private/var, Baseband-Data / Update / Hardware mounted.
New stop: mount-phase-2 exit(66): "failed to mount /private/var/hardware/FactoryData/System/Library/Caches/com.apple.factorydata -> /System/Library/Caches/com.apple.factorydata" (restore-time directory on the Hardware volume, not yet authored).
Full gate suite on this tree: test_emu, simd, simdx, mul, keytest, adtcheck, packcheck, test_wasm, test_wasm_progs, test_smc PASS; test_jit 55,715 cases 0 mismatches; wasm_diff 0 mismatches; lockstep_wasm 100M OK.
## r36 hypothesis
Author Hardware:/FactoryData/System/Library/Caches/com.apple.factorydata (restore-time). Prediction: mount-phase-2 completes; next boot task runs (keybag / keybagd --init).
## r36 verdict
Confirmed: mount-phase-2, MSUEarlyBootTask, FIPS POST all pass. New stop: panic "SEP/OS failed to boot at stage 1 / Firmware type: SEPI / SEP state: 5" (caller 0xfffffff008c29d7c) after ROM 106 and AP EP 0xFE op 16 (shmbuf 0x7d8). Next: model booted-sepOS replies on EP 0xFE.
## r37 hypothesis
Control EP 0 rx (0x…8c0cd04): untagged op 21 = OS Active -> AppleSEPManager::notifyOSActive (state 5 -> 7, "SEP/OS is alive"). Model sends it after EP 0xFE op 16 (shmbuf). Prediction: no stage-1 panic; next stop is endpoint traffic (sks/keybag).
## r37 verdict
Confirmed: op 21 on EP 0 -> notifyOSActive; no stage-1 panic. Control EP 0 tagged requests (ops 2-5 OOL addr/size per endpoint, 20 security mode) now answered (reply copied over request; byte3 = status). FIPS POST completes, MKB_INIT, SEP EP 8 (sks) enabled. New stop: "sks timeout strike 0..19" — AppleSEPKeyStore's first command (EP 8 op 1, data 0x640000) gets no reply. Next: sks command model (OOL buffers via SEP DART).
## r38 hypothesis / verdict
sks (EP 8) requests carry their record in the endpoint's OOL in-buffer, an IOVA behind dart-sep. DART: register 0 = SID 0 TTBR ((PA>>12)|bit31), 2 levels, 16 KiB pages (verified from live tables). AppleSEPKeyStore rx (0x…905ec24) takes a frame as the reply to request <tag> only if tag bit 7 is set (3/6/7 = notifications). Replies also arrive after the send returns (pushLater, 2000 insns; devices tick in short slices while a reply is in flight) — an in-send reply is a lost wakeup.
Confirmed: no more "sks timeout strike"; the keystore proceeds ("failed to negotiate, defaulting to v1", "failed to create refkey" — echo replies carry no payload). New stop: MKB_INIT cannot open /private/var/keybags/systembag.kb -> "Can't load the keybag. tears in rain". Next: real sks command handling (negotiate, refkey) and a restore-time system keybag.
## r39 notes (keystore wire format, in progress)
AKS unified call (0x…906f300) builds a 136-byte call struct; transport (0x…9056da4) runs the sks send/wait (0x…905d178) under the gate, selector 0x4d.
Reply frame: ep 8, tag|0x80, same op (byte 2 checked), byte 3 = signed status, bytes 6-7 = reply length in the OOL out-buffer.
Codec (0x…907b548, encode w0=1 / decode w0=0): stream of items; header item = u32 0x50 + 80-byte call header; then transform item (0x…907c8a0), item 0x…907c1bc, u32 status (ctx+80, raw 4 bytes), request: u64 ctx+88 + buffer ctx+96/104 (u32 len + data, 4-aligned); reply: u64 ctx+112 + buffer ctx+120/128.
Requests seen: op 1 len 0x64 (negotiate), op 2 len 0x470, op 3 len 0x8c and op 4 len 0x6c (DER parameter set {cb, kt, oo}).

## r40 — deferred (async) NVMe reads for the page's IPSW-backed disk
Hypothesis: the page's "waiting on root device" is just the missing disk; an on-demand UDIF view of the IPSW's
rootfs dmg serves it if the guest is frozen the instant a host read goes pending.
First try (check hostBlocked only between run slices) failed: the guest ran on after the doorbell, WFI idle-skip
jumped to the NVMe command deadline -> "Fatal error occurred" panic. Fix: NVMe calls m.hostStop() from the pending
path (core status -> wfi at once, both cores), the run wrapper resumes when the read lands.
Verdict (Node, rootfs-18H17.img wrapped to defer every first read): 492 deferred reads, root mounts, boot reaches the
same mount-phase-1 exit(66) as the synchronous path (no Data volume on a System-only disk). Confirmed.

## r41 — merged-session restart (2026-12-08, cloud): assets re-derived, frontier reproduced, sks codec decoded
Context: HANDOFF-V5. This container holds the repo line only; the canonical local tree (~/workspace/xnu-browser, the
f-series, krnl11-sh, procursus, f-seeds) is NOT reachable from here, so Phase 0 R1/R2/R3/R7 (inventory, canonical
rootfs, discrepancy, shell staging transfer) cannot run in this session. Done here: R6(ii) on the repo lineage.
Assets re-derived from Apple's 18H17 IPSW (5,964,207,650 B, downloaded to the gitignored runs/): kernelcache.raw
46,748,272 B sha256 2bf684f4…e4f246 (= §3); rootfs-18H17.img 8,483,758,080 B sha256 3daf5221…4206cec0 (= r1);
SEP IM4P; sep-firmware.img4 + volumes.overlay regenerated (3,575 overlay blocks).
R6(ii) verdict — REPRODUCED: CORE=wasm boot reaches "IN MKB_INIT" → "failed to negotiate, defaulting to v1" →
"failed to create refkey -536870212" → "Can't load the keybag. tears in rain" at ~1.85G (tools/sks_capture.cjs).
Gates on this tree (with the debug-core APIs, commit 0279ceb): unit suites PASS; test_jit 55,715 / 0; lockstep 100M OK.
sks requests captured verbatim (runs/sks1.txt): op1 0x64, op2 0x470, op3 0x8c, op4 0x6c.
Decoded (kernel disassembly):
- Negotiate (0x…905edcc): AKS call op 1, in = u64 1, out = u64 at x29-56; on status 0 the version = min(out, 2),
  else "failed to negotiate, defaulting to v1".
- Codec (0x…907b548), client side (x1 = 0): request = [u32 0x50][80-byte header][u32 status][u64 ctx+88][u32 len +
  data, 4-aligned]; reply decode = [u32 hlen][header, min(hlen,80) copied over the call header][u32 status -> ctx+80,
  nonzero ends the stream][u64 -> ctx+112][u32 len + data -> ctx+120/128].
- Header transform (0x…907c8a0) runs only when header byte 28 bit 0 is set (0 in every request seen: plaintext).
- Header checksum (0x…907ca34): header[0:16] = SHA-256( hdr[16:20] u32 version | hdr[20:28] u64 | hdr[28:32] u32 |
  hdr[32:40] u64 | hdr[40:72] (32 B for version 1; 40 B for version 2) | the item stream after the header )[0:16].
  Mode 1 writes it, mode 0 compares (16 bytes). Verified against op1/op3/op4 captures: SHA-256 matches exactly.
  Unkeyed: an integrity checksum, so the SEP model can produce correct replies without any Apple secret.
## r41a hypothesis
The sepOS model answers sks op 1 (negotiate) in the codec: header = the request's header (same ids/nonce), status 0,
u64 = 1 (the model's keystore protocol version — the model speaks v1, the lowest version the kernel accepts), empty
buffer, checksum recomputed; reply written to EP 8's OOL out-buffer, frame byte 3 = 0, bytes 6–7 = reply length.
Every other op keeps the r38 framing-only reply (one change at a time).
Predicted signature: "failed to negotiate, defaulting to v1" no longer printed; "failed to create refkey" still
printed (op 2 unchanged); the MKB stop otherwise unchanged.
## r41a verdict — MET
Console: "AppleSEPKeyStore:6041:17: negotiated to ipc header theirs:v1, ours:v2 -> negotiated:v1" (was "failed to
negotiate, defaulting to v1"). The kernel decoded the model's reply and accepted its checksum. "failed to create
refkey -536870212" unchanged (op 2 still framing-only), MKB stop unchanged — as predicted. runs/sks2.txt.
## r41 next (A12, refkey) — notes for the next session
Refkey create = 0x…9060bcc -> 0x…9052914(handle -1, cb 13, kt 4, 0, 0, &out): builds a DER dict {cb, kt, oo} and
sends it (0x…9052bac); on success the reply blob becomes the refkey object (ptr/len at obj+0/+8, handle at +40) and is
DER-parsed (0x…9052a68, 0x…9052a84). Requests op3 (0x8c) and op4 (0x6c) carry that dict:
31 1b 30 07 0c 02 "cb" 02 01 0d 30 07 0c 02 "kt" 02 01 04 30 07 0c 02 "oo" … after [u32 0xffffffff][u32 3][u32 0x1d].
The item layout after the u64 differs per op (op1: empty buffer; op2: len 0x40c; op3: ffffffff, 3, 0x1d + DER) —
decode the buffer item writer (codec +1512 = 0x…907bc50) before modelling the op-3 reply. Op 2 (0x470) is not refkey.
## r42 hypothesis (krnl11-sh staged; environment-only change)
Boot with rootfs/volumes-ksh.overlay (author_volumes.py --krnl11-sh: /private/var/krnl11/bin/sh on Data,
/System/Library/LaunchDaemons/com.krnl11.sh.plist on System via tools/sys_insert.py) and the serialized trust cache
carrying 2 modules (IPSW module 0 byte-identical + shell/out/krnl11.tc, 1 CDHash). Nothing about kernel state is touched.
Predicted signature: "iBoot: trust cache module 1: 1 extra CDHash(es)" logged; no "trust cache module" panic (the
kernel's validator walks a 2-module frame); APFS mounts System and Data unchanged (no apfs_ panic from the edited
System leaves); the boot stops at MKB_INIT exactly as r41a — launchd never reaches LaunchDaemons, so no prompt yet.
## r42 verdict — MET
No panic (2-module trust-cache frame accepted). All 7 volumes mount, System included ("failed to retrieve default
root snapshot xid" then "mounted volume: AzulSecuritySky18H17…": the live tree, with our records, is the root).
Boot stops at "MKB_INIT: Can't load the keybag. tears in rain" by ic 2.4e9, as r41a. The shell is staged; S1 (first
prompt) waits on the keybag frontier (A12 refkey, then systembag.kb). Transcript: runs/ksh-transcript.txt (local).
## r43 context (refkey create decoded)
Refkey create 0x…9052914 -> send 0x…9052bac -> 0x…9061fe4 (gated, args {handle, cmd 3, DER, len, &out, &outlen})
-> 0x…905bc00 -> sks op 3. Request item = [u32 handle 0xffffffff][u32 cmd 3][u32 DER len 0x1d][DER]. The DER is a
set of (UTF8String key, value) pairs: {bc: 13, kt: 4, o: "oc"}; "o" is the operation ("oc" create; the key table at
0x…70ec0c2.. also has oe/ocwe/osgn/oskc/ow/ou). On success the reply buffer IS the refkey object: stored at obj+0/+8
and looked up for "rk" (obj+32) and "ed" (obj+24) by 0x…907d388 (return values unchecked); a later rebuild from a blob
(0x…9052c20) requires the blob to be exactly one DER element.
## r43 hypothesis
The sepOS model answers sks op 3 with o="oc": status 0, u64 0, buffer = DER set {bc, kt (echoed), rk: 16-byte key id,
ed: nonce16 | key32 XOR SHA-256 keystream | MAC16, under the model's own device key (not an Apple secret)}.
Predicted signature: "failed to create refkey -536870212" no longer printed; op 4 (0x6c) still framing-only; MKB still
stops at "Can't load the keybag" (systembag.kb absent) — the next wall is creating the system keybag.
## r43 verdict — MET (after two decode fixes)
(1) op 3's stream is [hdr][status][u64 +88][u64 +96 = handle 0xffffffff | cmd 3 << 32][u32 len + DER]: the refkey
codec 0x…907ba00, not the op-1 codec; (2) its reply is [hdr][status][u32 len + data] — NO u64 item (+120/+128).
With both, "failed to create refkey" is gone. New line: "AppleSEPKeyStore:5973:17: failed to get pub" — op 4 (0x6c).
MKB stop unchanged, as predicted.
## r43b/c — refkey public key (MET)
get-pub (0x…9053888) is local: inside the reply's "rk" value — itself a DER dictionary — it finds "kt" (must be 4)
and "pub" (OCTET STRING, 32 bytes = the P-256 field size; curve params at 0x…7801848 = P-256), then imports it as a
compact P-256 public key into a 65-byte point at obj+64. The model now gives each refkey a real P-256 keypair (private
scalar from the model's device key, compact y), rk = {kt, kid, pub}. Console: "failed to get pub" gone; new line
"AppleSEPKeyStore:6011:17: re-seeded prng with 65 bytes" (the imported point). Kernel keystore init is now clean.
The MKB stop is unchanged: /private/var/keybags/systembag.kb does not exist (a restore creates it).
## r44 — the "tears in rain" wall, mapped (no run; plan for the next session)
"Time to die" is MobileKeyBag (dyld shared cache, MobileKeyBag.framework), not the kernel or launchd:
KBLoadLoadKeyBagFile -> validateSecureFile: /private/var/keybags/systembag.kb is a plist {_MKBWIPEID, _MKBIV,
_MKBPAYLOAD}; loadWipeIDInfo(wipeID) fetches the wipe key + IV from AppleEffaceableStorage (IOKit; "Can't find
EffaceableStorage kext!"), the payload is AES-decrypted with it (KBSecureLoadObjectWithCrypto) and handed to AKS.
A restore creates all of this; nothing on our image did. Kernel chain: NVMe namespace of EmbeddedDeviceType
Effaceable -> IONVMeEffaceableDevice -> AppleEffaceableBlockDevice -> AppleEffaceableStorage (lockers: getLocker /
setLocker / effaceLocker). DT "namespaces" = (nsid, type, size): (1,1,0) (2,2,0x800) (3,3,0x20) (4,4,2) (5,5,2)
(6,6,1) (7,8,0x100); types in enum order Root, Firmware, SysConfig, ControlBits, NVRAM, Effaceable, Calibration, …
so ns 6 is Effaceable. Our NVMe model serves ns 2–7 as read-only zeros: effaceable is unformatted, no BAG1 locker.
Next, in order (environment only):
  1. NVMe: a writable, persisted backing store for ns 6 (and the others the kernel writes), in the overlay.
  2. Decode AppleEffaceableStorage's on-media format (header, locker records) and author a formatted area with a
     BAG1-style wipe locker — or let the kext format it if it does so on an empty area (check first).
  3. Decode the AKS "load bag" sks op; the SEP model defines the bag it creates and must open it (real state).
  4. Author /private/var/keybags/systembag.kb the way restore would (MKBKeyBagCreateSystem path), from 1–3.
Local only: rootfs/dsc/dsc (the extracted shared cache, git-ignored with rootfs/).
## r45 hypothesis (NVMe namespaces typed and writable)
DetermineNamespaces (0x…9442214) reads each namespace's EmbeddedDeviceType from Identify Namespace byte 384 (< 14;
type 5 has a special path). We returned 0 for all: "Identified nsid[N] as nstype[0]" x7, so no effaceable device.
Change (environment): Identify reports the DT table's size and type-1 (zero-based); ns 2..7 become writable media in
the overlay (key nsid*2^44+lba). Predicted signature: "Identified nsid[6] as nstype[5]" (and the others by table);
an IONVMeEffaceableDevice / AppleEffaceableStorage start on ns 6, which finds the area unformatted (zeros) and either
formats it or reports it unformatted. MKB stop otherwise unchanged (no keybag yet). Risk: the firmware / syscfg /
NVRAM consumers now attach to empty media and may fail differently — record whatever appears.
## r45 verdict — MET (after correcting the numbering)
Byte 384 carries the DT table's type as-is (one-based): type 5 is NVRAM ("Set NVRAM NSID"), so the first try
(zero-based) mis-typed everything and panicked silently in the debugger path (pc 0x…7bda100, no UART message).
With the DT numbering: "Identified nsid[1..7] as nstype[1,2,3,4,5,6,8]"; AppleEmbeddedNVMeNVRAM: "NVRAM size is
65536 bytes"; block devices for ns 2, 3, 6, 7; "[effaceable:INIT] started" with "[effaceable:ERR ] unable to find
content" — the effaceable area is empty (never formatted), exactly as an un-restored device. Boot reaches the same
MKB stop. ns 2..7 writes now persist in the overlay (key nsid*2^44+lba).
## r46 — effaceable on-media format, partly decoded (static; next session continues)
AppleEffaceableStorage (0x…904c800..) on ns 6 (1 x 4 KiB block). Geometry comes from the block device's ops table
(ops+8 .. +32: groups / UnitsPerGroup / UnitSize / CopiesPerUnit / CopySize; published as properties by 0x…904d1a0).
Unit read (0x…904d730): bytes [0:16] of a copy are XORed with [16:32] (whitening); the rest is [32:len].
Header check (0x…904d81c): u32 +0 magic 0x46616365; +4 major version == 1; +8 minor version (0 = unknown,
0xFFFFFFFF = invalid); +56 generation (same sentinels); +60 checksum = ops72->fn64 chained over hdr[0:16], hdr[32:60]
(28 B) and hdr[64:unitSize] (0x…904dc68; the function behind ops72+64 still to identify — crc32 suspected).
Empty area: "[effaceable:ERR ] unable to find content", "[effaceable:INIT] started" — the driver runs, unformatted.
It formats only on request ("formatting storage" 0x…904e3c0, user client format from a trusted root = restore).
MobileKeyBag (dsc 0x1953d3ac0..): KBisxARTBasedKeyBag(handle, dict) = AKS bag config byte+2 bit 6 (handle) or a
key in the bag plist — a property of an existing bag, not a way around the wipe key. KBLoadLoadKeyBagFile 0x1953d5180.
Remaining to build the keybag, in order: geometry values + checksum function (dynamic: one wasm breakpoint run) ->
author a formatted area with a wipe locker -> MKB payload crypto (AES with the locker's key/IV) -> the AKS load-bag
sks op and the bag the SEP model owns -> /private/var/keybags/systembag.kb.
## r47 — authored effaceable area (hypothesis)
Locker area decoded (parse 0x…904ed54, serialize 0x…904f20c): records `u16 0x4c6b, u16 len, u32 type_id, data`,
list ends at type 'DONE' (0x444F4E45) or a bad magic; total must fit copySize-64 = 960. Bit 31 of type_id = protected.
Geometry measured (eff_vals.cjs): unitSize 4096, copySize 1024 -> 4 copies. ops72+64 = standard CRC-32 (seed 0).
tools/author_effaceable.py writes ns6 lba0: 4 whitened copies, minor 1, generation 1, lockers BAG1 + DONE.
Prediction: the "unable to find content" line is replaced by a found-generation line and INIT started; MKB still
stops at "tears in rain" (no systembag.kb yet). Falsified if the ERR line remains (crc/whitening wrong).
Verdict r47: confirmed. Console: "[effaceable:INIT] found current generation, 1, in group 0" then "started" (ERR line
gone). MKB_INIT unchanged: systembag.kb missing -> "tears in rain". The BAG1 key/IV are kept in runs/bag1.key
(git-ignored) for authoring the keybag. Next: MKB payload AES (KBLoadLoadKeyBagFile 0x1953d5180 / loadWipeIDInfo),
the AKS load-bag sks op, then systembag.kb.
## r48 — first systembag.kb (hypothesis)
From MobileKeyBag strings: _MKBWIPEID names the effaceable locker ("Can't load wipe info for ID:%08x") -> 'BAG1';
_MKBIV must equal the locker IV; payload is CCCryptor-decrypted then must hold KeyBagKeys. tools/author_keybag.py
writes that (AES-256-CBC PKCS7, inner binary plist {KeyBagKeys, KeyBagVersion}); KeyBagKeys is a 16-byte
placeholder this run. author_volumes.py --systembag places it at /private/var/keybags/systembag.kb.
Prediction: the "Could not open" lines go; MKB gets past decryption and fails later — at AKS load-bag (an sks op the
SEP model doesn't know, or an AKS error code). If instead "Wipe Info ID is wrong"/"mismatch"/"Unable to decrypt":
the locker data layout or crypto guess is wrong.
## r48 verdicts
(a) First run: "Wipe Info ID is wrong: 826753346" (0x31474142) — the BAG1 locker data starts with u32 LE 0x42414731,
    not ASCII "BAG1". Fixed in author_effaceable.py.
(b) Second run: file validates, AES-256-CBC/PKCS7 payload decrypts, inner plist parses; KeyBagKeys (placeholder) reaches
    the SEP model as sks op 5 = AppleSEPKeyStore sel 6 (load bag): [hdr][status][u64 0xef839718a39f09df][u32 len][bag].
    Kernel: "operation failed (sel: 6 ret: e00002bc)"; MKB: "Kernel doesn't like this keybag:0xe00002bc".
    So the file format above is right (wipe ID 'BAG1', IV = locker IV, payload {KeyBagKeys, KeyBagVersion}).
(c) The model now verifies the bag (DER {v, uuid, mac}, mac under the model device key; author_keybag.py --model)
    and replies status 0, u64 = handle. Model accepts ("bag handle 0") but the kernel still returns e00002bc: the
    reply's expected layout/content differs. Next: tools/kb_trace.cjs (single-step after the op-5 reply, find where
    e00002bc is produced).
## r49 — load-bag reply layout (hypothesis)
tools/kb_trace.cjs (now on the wasm core: single steps need no breakpoints, ~1 min) found e00002bc loaded as the
default result at 0x…905dad4 in the reply waiter, then the op's decoder 0x…906fdbc returning -1: for this op it
reads [status] then ONE u32 item (ctx+108) and requires the stream to end exactly there (consumed == length).
The model sent [status][u64][u32 len][data]. Change: reply [status 0][u32 handle].
Prediction: no "operation failed (sel: 6 …)"; MKB_INIT passes "Loading System KeyBag" and fails at a later step
(the next AKS call on the bag handle, or set-system-bag).
## r49 verdict — MET; r50 set system bag (hypothesis)
Load bag passes (reply 92 bytes). MKB's next call: "operation failed (sel: 5 ret: e00002c2)", "Can't set system
keybag" — sks op 6 = [status][u64 client][u32 handle 0], answered framing-only. Change: the model records the loaded
handle as the system bag and replies [status 0] only.
Prediction: MKB_INIT passes set-system-bag; next failure is a later MKB step, or MKB_INIT completes and boot proceeds
past "tears in rain" toward launchd's later jobs.
## r50 verdict — hypothesis wrong; r50b
sks op 6 is not set-system-bag: it comes AFTER the failure (MKB unloading the bag, [u32 handle]). Selector 5 (set
system bag, 0x…9063ee4) never reaches the SEP: it takes 4 scalars and returns e00002c2 when scalar[0] (the bag handle)
< 1. The model handed out handle 0. Change (r50b): handles start at 1 (also removes a Node-only Buffer use, so the page
runs the same code). Prediction: set-system passes; the next stop is a later MKB step.
## r50b verdict — MET; r51 the command is the frame tag (hypothesis)
Handles from 1: MKB_INIT logs "AppleSEPKeyStore:7750:17: set handle 1 as special bag 0" and no "tears in rain". Then the
boot goes quiet (no console output to 8G). Requests 7/8 were answered framing-only, and the kernel's decoders for them
failed (-1 -> e00002bc -> e00002f0).
Finding (tools: which cmd sender ran before each request): the frame op byte is a SEQUENCE number; the command is the
frame TAG byte — the value passed to the transport by each sender (0x…9069b00..0x…906f400, one per cmd, w1 = cmd):
seq1 tag 77 negotiate, seq3 tag 34 refkey create, seq5 tag 3 load bag, seq6 tag 13 set special bag (handle, slot 0 =
system), seq7 tag 5 unload bag (MKB's temporary handle), seq4/seq8 tag 4 poll events (consumer 0x…9056e7c: u64 flag
mask — bit0 lock timer, bits1/2 bag notifications). Earlier ops 1/3/5 matched by coincidence.
Each request carries the sender's input fields; the reply carries its output fields (load bag: u32 handle; set
special / unload: none; poll events: u32 + u64).
Change: the model dispatches on the tag: 77, 34, 3 as before; 13 keeps the bag in the special slot; 5 frees the handle;
4 replies "no events" (the model has no lock timers or notifications — true of it, not a forced yes).
Prediction: no decoder failure after "special bag 0"; MKB_INIT finishes and launchd continues to later jobs (new
console lines past MKB), or stops at the next unmodelled command, visible as a framing-only reply in the sks log.
## r51 verdict — MET (MKB_INIT done); r52
"****** DONE MKB_INIT ****". launchd continues: early-boot jobs (init_featureflags, fud, tzinit), the launchd job cache
is validated and sent ("Cache sent to launchd successfully"). With the event replies MKB now finds /private/var
mounted without content protection ("does not support Data Protection") and reports "System Keybag loaded" on that
path; earlier runs went through load-bag/set-special — both complete MKB_INIT.
Remaining framing-only command was tag 27 (fetch event, sender 0x…906c0f0 -> consumer 0x…9056e7c): r52 replies
"no event" (flags 0, bag -1). Unchanged after it: panic "initproc exited -- exit reason namespace 2 subcode 0xb"
= launchd killed by SIGSEGV ~790M instructions after the cache handoff. Next: the faulting EL0 pc
(tools/el0_faults_w.cjs).
## r53 — effaceable: Dkey and EMF! lockers
Hypothesis: a real effaceable area carries, besides BAG1, the class-D key locker ('Dkey', 40-byte RFC 3394 wrap)
and the media key locker ('EMF!', u32 length + key). Lockers the kext does not ask for are skipped by type id, so
adding them must not change the "found current generation, 1" path; the BAG1 key is reused so systembag.kb still opens.
Change: author_effaceable.py writes BAG1, Dkey (wrapped under the SEP model's device-bound key), EMF!, DONE; all keys
persist in the git-ignored key file. Generation bumps on save are the kext's own writes to the writable ns6 media.
Prediction: same console up to MKB_INIT as r52.
## r54 — which fault kills launchd
r53 trace (all EL0 aborts 2.95e9 → panic): every abort is a level-3 translation fault (ESR 0x92000007 read /
0x92000047 write) on dyld/shared-cache/linkedit pages, each from a different pc = ordinary demand paging; the earlier
"unresolved" list was threads still blocked in page-in at panic time, not crashes. None identifies launchd.
Hypothesis: launchd's fatal abort is distinguishable only by address space. Filter EL0→EL1 entries on launchd's
TTBR0 (recorded at the first EL0 entry of the boot) and keep the last 300 (svcs with x16, aborts with FAR).
Prediction: the tail ends in an abort that repeats at one pc (unresolvable) or a permission fault (DFSC 0x0d/0x0f).
## r54 verdict — found; r55
The shared cache is slid by 0xa5fc000 (found from the proc_info stub `mov x16,#336; svc #0x80` in libsystem_kernel);
earlier image lookups had used unslid addresses. launchd's last abort, unslid: libsystem_platform+0x51e4
(OSAtomicDequeue: `ldr x6,[x2,x1]`, head x2 = 0x4580) called from libxpc+0x11cfc on an xpc object queue at +224.
OSAtomicEnqueue/Dequeue update {head, generation} with CASP/CASPA/CASPL. Both cores decoded CASP (bit31=0, bit23=0,
bit21=1, Rt2=11111) as LDXP/STXP with size from bits 31:30 = 01 (2-byte elements) — so the "swap" wrote 2-byte halves
and never compared: the queue head became garbage. An emulator bug (environment), not kernel state.
Change r55: CASP implemented in wasm/src/lib.rs and build/emu.js (pair compare, store on match, old pair -> Rs,Rs+1).
Prediction: no "initproc exited" panic; launchd proceeds past "Cache sent to launchd" to later daemons / the shell.
## r55 verdict — MET; r56
No initproc panic: "Early boot complete. Continuing system boot." The core then stopped: status halted, BRK #1 at EL0
pc 0x1022c01ec. Both cores treated BRK as a bare-metal halt even with VBAR_EL1 set; on hardware BRK is a synchronous
exception (EC 0x3C, ELR = the BRK) that the kernel turns into SIGTRAP / a crash report for that process.
Change r56: BRK is delivered to EL1 whenever VBAR_EL1 is set (bare-metal tests, VBAR=0, still halt).
Prediction: the trapping process is killed by the kernel (crash line or launchd respawn), boot continues.
## r57 — SEP tag 25 (AppleSEPKeyStore selector 17)
After launchd's early boot, daemons fail "AppleSEPKeyStore:<pid>:operation failed (sel: 17 ret: e00002bc)". Selector 17
sends tag 25 (sender 0x…906be18): inputs u64 (+88) and two u32 (+96/+100); output a data buffer (+104 pointer /
+112 length, freed by the caller). Two reply layouts tried in parallel: A status+u64+u32 (errors stay), B status +
u32 length 0 = empty data blob (errors gone). Kept B: the model has no per-client data to return.
## r58 — the shell job never loads: launchd reads only its signed job cache
Hypothesis: a release launchd loads jobs only from /System/Library/xpc/launchd.plist (validated by
launchd_cache_loader via launchd.plist.sig, cdhash = sha256(alternate SHA-256 CodeDirectory)[:20], checked against
the trust caches — log: "cdhash … eae3d139… is trusted"), so com.krnl11.sh.plist in LaunchDaemons is never read.
Change: tools/author_launchd_cache.cjs (build/launchd_cache.js, shared with the page) adds the job to the cache (same size, padded before the offset table), re-hashes
both CodeDirectories (scheme verified: recomputing the stock hashes reproduces the stock slots), and the new cdhash
joins our own trust-cache module (shell/build_tc.py --cdhash=). Apple's files are edited only in the local overlay.
Prediction: "cdhash 63953ab5… is trusted", then launchd spawns /private/var/krnl11/bin/sh and `krnl11# ` appears.
## r58 verdict — job loads; r59 the spawned shell dies at its first page-in
"cdhash … is trusted" for the re-signed cache, and launchd's xpcproxy spawns /private/var/krnl11/bin/sh every
~60M instructions (KeepAlive respawn). Trace (wasm svc/abort ring, krnl_svc_break): after the spawn the new address
space shows exactly one event, an EL0 instruction-abort translation fault (ESR 0x80000007) at 0x1047fb79c, then
nothing — no syscall, no abort_with_payload. Hypothesis for r60: that page-in fails (code-signing page validation of
the shell's or dyld's page, or a Data-volume read) and the kernel kills the process before it executes.
Next: identify the image at 0x1047fb79c (dyld or krnl11-sh) and the kill path (cs_invalid / vm_fault error).
## r60 — exec from the Data volume is refused; the shell runs from System — MET
Spawner thread traced by TPIDR_EL1 (krnl_svc_thread): xpcproxy's posix_spawn(SETEXEC) of
/private/var/krnl11/bin/sh returns EPERM (x0 = 1, C set), then xpcproxy exit(78) and launchd respawns it.
Change: author_volumes.py also places the shell at /usr/libexec/ksh on the System volume (sys_insert; the
usr/libexec leaf has room for a 3-char name) and the job execs that path (launchd_cache.js, com.krnl11.sh.plist).
Result: "krnl11-sh: root shell on the console", `krnl11# ` at ic 3.30e9. Acceptance transcript (runs/r60-uart.txt):
`type`, /bin/df (all 7 volumes + both bind mounts), /usr/bin/vm_stat run as real iOS binaries.
Open: /bin/ps prints only its header (no process rows); /sbin/mount did not return within 2e9 instructions.
## r61: ps -A hang bisect. Hypothesis: ps hangs reading its own proc args (KERN_PROCARGS2) for the running pid; predict 'ps -p 1' completes, 'ps -A -o pid' hangs only if args read hangs.
## r62: framebuffer handover. Hypothesis: with boot_args.Video = 828x1792x32 at PA 0x9_0000_0000 (display=1), the kernel's video console (PE_init_platform -> initialize_screen) draws into it under -v: predict non-black pixels (verbose text or boot logo) within ~1e9 instructions, and boot reaches the krnl11# prompt unchanged.
## r63: no serial=3. Hypothesis: serial=3 routes console ops to serial only; with BOOTARGS='-v debug=0xa' the verbose console draws text into the framebuffer: predict lit>0 by 8e8.
## r64: v_display=0. PE_init picks kPETextMode when v_display==0 (fffffff008190974). Predict the kernel console text is drawn into the framebuffer (lit>0) by 8e8, with serial=3 kept.
## r65: text console with BOOTARGS='-v debug=0xa' (no serial=3). r64 drew only the cursor; predict kernel log text rendered on the framebuffer.
## r66: shell on the screen. Predict with no serial=3 the krnl11# prompt is drawn on the framebuffer by ~3.6e9, and a line typed on UART RX (ps) is echoed and run (PE_poll_input still reads the UART).
- r62: v_display=1 -> kPEGraphicsMode, kernel never touched the framebuffer (graphics mode leaves iBoot's logo, which nobody drew).
- r63: no serial=3, still v_display=1: nothing drawn, UART silent.
- r64: v_display=0 -> PE_initialize_console(kPETextMode) (fffffff008190974): the kernel clears the screen and draws its text cursor; text stays on serial (serial=3).
- r65: v_display=0, no serial=3: CONFIRMED. The kernel draws its verbose log on the framebuffer (docs/screen-verbose.png).
- r66: screen console + typed '/bin/ps': at 4.8e9 the boot is still in launchd MKB_INIT. Per-line glyph drawing and scrolling slow the boot, so no prompt yet. Serial stays the default console.
- r61 (ps -A bisect): the run produced no output twice; still open.
## r67: display nodes mirrored (disp0, dart-disp0, dapf-disp0, mipi-dsim/lcd) verbatim. Predict AppleCLCD (AppleMobileDispH12P) matches disp0,t8030 and starts probing disp0 MMIO at 0x230000000; unmodelled reads show up in STUB-MMIO and its log lines on the UART; it may panic or stall on a register poll.
## r68: disp0 display-target='DisplayTarget5' (iBoot-added, chosen). Predict setup_tunables_base_target passes and IOMFB proceeds to touch disp0 registers; the next failure names a register poll or missing prop.
## r69: disp0#0 +0x46020 = 0x70045 (the status-reg version IOMFB did_boot checks), dart-disp0 windows get the t8020 DART reset values. Predict did_boot passes; next failure is a later disp0 register.
## r70: /product mirrored verbatim (pack.rootMirror). IOMFB lazily resolves '../../../product' (fffffff009843b80); NULL -> data abort in set_ffr_index. Predict no panic; the driver proceeds further into disp0 programming.
## r71: disp0 +0x2b0130 bit0 self-clears (PCC soft reset). Predict PCC did_program_static passes; next blocker further in did_power_on.
## r72: VFTG h_total read back as 1118 (JS bp at fffffff0098afaa0); videoClock table knows 682/974/1127/1158/1272/1650/2256/2418/2772 only, so 1118 -> videoClock 0. Searching for where 1118 is programmed.
- r72 checkpoint: display-target chosen DisplayTarget5 (index 9 reported); next blocker is panel timing (h_total 1118 not in videoClock table). Shell unaffected (ps OK).

## Speed checkpoint (core changes, interpreter path)
- Changes: block chaining continues while IRQ/timer checks are live (it breaks only when DAIF, fire_at or the IRQ pin changes); block revalidation on mem_epoch change when the fetch pointer is unchanged; geometric page-slab allocation instead of a per-page Box; PAC strip masks cached from TCR_EL1 (updated on TLB flush, GENTER/GEXIT and sysreg set); SIMD dispatch reads the vector file through a view instead of copying 512 bytes per instruction; JIT region backoff (RN 8192, retire after 16·4^gen misses).
- Hypothesis: the guest-visible behaviour is unchanged and only host speed moves. Prediction: same UART text (digits masked) at 9e8 and 1.2e9 instructions, and the ksh `ps` check still passes.
- Result: UART hash unchanged (89cf3bf747e1 at 9e8, a4a7d2e99fc4 at 1.2e9); wasm_diff 20000 cases with 0 mismatches; SIMDX 30/30; ksh `ps` OK at ic 3.29e9.
- Speed (tools/speed.cjs, interpreter): 30.1 MIPS before, now 38–46 MIPS depending on host noise (an A/B of alternating runs on the same host spreads ±5 MIPS). The late window (0.9–1.2e9, launchd/userland) is the slowest at about 25–30 MIPS. 120 MIPS is not reached; the remaining cost is per-instruction dispatch in `run` (about 52% of the profile) and NEON (about 20%).

## Page JIT: interpreter fallback inside compiled pages
- Change: a compiled page no longer leaves at every word it does not emit natively. It calls the core's `krnl_jit_safe` (imported as `env.h`, a direct wasm-to-wasm call), which runs the word through `exec_r` exactly as run_block runs a SAFE record, after the page has stored the PC and flushed icount. The page goes on only if the word fell through and nothing the run loop acts on changed (status, DAIF, timer, IRQ pin, memory or code epoch). System words that follow a listed word are now listed in the page too. Native SIMD&FP LDR/STR/LDP/STP (S, D, Q) and vector MOV. run_block tries the compiled page before looking up an interpreter block. JIT threshold 64 to 512 block entries (a page compile costs about 0.37 ms).
- Hypothesis: exact equivalence with the interpreter. Prediction: lockstep state (pc, x0–x30, icount) identical every 1e7 instructions to 1.2e9, same UART hash.
- First run failed: diverged at icount 600,935,xxx. Cause: with IRQs masked and no timer, run_block chained without re-checking DAIF, but the page now runs MSR DAIFClr inline, while the interpreter always returns to the run loop after a system word. Fix: after a page returns, stop chaining whenever DAIF or the timer changed, checks or not.
- Result: lockstep identical through 1.2e9; UART hash a4a7d2e99fc4 equal to the interpreter. JIT calls average 23 instructions (was 6.6); JIT covers 94% of instructions to 6e8, where it runs at about 59–70 MIPS wall clock.
- But: per CPU second the JIT is slower (15 MIPS against 40 for the interpreter), because V8 tiers up the 72 MB of generated modules on background threads, and the userland window (0.9–1.2e9) stays at about 20 MIPS. The JIT stays opt-in (KJIT=1). tools/speed.cjs now reports CPU-second MIPS as well.

## r73: disp0 clocks. Correction to r72: the h_total table is only the fallback; videoClock is getClockFrequency(1) on disp0 (clock-ids [0x161, 0x160]). AppleARMIO resolves clock ids 0x100+ from arm-io `clock-frequencies` + `clock-frequencies-nclk` (equal length, kind <= 3), which iBoot fills/adds; the real ADT has a 384-byte zero placeholder (96 clocks, 0x100..0x15f) and no nclk, so 0x160/0x161 are out of range -> 0. Pack: iBootFilledProps['arm-io'] (CHOSEN, documented): 98 entries, all 0 except 0x160/0x161 = 63155820 Hz (the driver's own videoClock formula, refresh x h_total x v_total / 2, for display target 9's 1118 x 1883 at 60 Hz); nclk kinds 0. Prediction: no "videoClock is 0"; start_hardware gets past init_timing_mode_params; next failure is later in IOMFB start (or the driver loads).
- r73 result: a 98-entry table panics (ApplePPMCPMS budget message before its initLocal created the mutex; timing-dependent). Clock ids in the ADT reach 0x178, so the iBoot table must be >= 121 entries; with 121 entries (disp0 0x160/0x161 = 63155820) the boot is clean but IOMFB still says "videoClock is 0". Not committed to the pack yet; next: trace getClockFrequency(1) with the 121-entry table. Tools added: wasm-core PC breakpoint (krnl_set_bp), krnl_debug_va2pa, tools/wbp.cjs.
- r73 correction: the earlier "121 entries, still videoClock 0" run did not apply the table (the boot.js mechanism had been reverted). With it applied: no panic, no "videoClock is 0", no "DRIVER DIDN'T LOAD"; IOMFB prints "Video Mode Cebu/Sicily/Ellis" and goes on to bandwidth setup; boot reaches krnl11# as before. Committed to the pack (iBootFilledProps, CHOSEN).

## r74: GPU nodes mirrored (sgx gpu,t8030; gfx-asc iop,ascwrap-v2 + iop-gfx-nub; mapper-gfx-asc) verbatim. Prediction: AGX (AGXG12P / AGXFirmwareKextG12P) matches sgx and gfx-asc's RTBuddy starts; first unmodelled gfx-asc MMIO accesses appear and the driver logs (or stalls on) the firmware boot handshake; boot still reaches krnl11#.
- r74 result: no panic; "RTBuddy(GFX): start" appears, no "Resuming" (nothing answers the gfx-asc mailbox). Boot reaches krnl11#.
## r75: gfxModel = the ANS/PMP mailbox model on gfx-asc (AIC 411, app endpoint 0x20). Prediction: "RTBuddy(GFX): Resuming..." follows the handshake; AGX then sends its first application messages on 0x20 (logged, unanswered) and waits or times out there.
- r75 result: no change visible: the gfx-asc mailbox is never read and no sgx/gfx-asc register is touched by 4.5e9. AGXG12P and AGXFirmwareKextG12PRTBuddy are in the kernelcache but log nothing: the GPU driver boots the GPU firmware itself, and that firmware (loaded by iBoot on a real device) is absent. Boot unaffected (krnl11#).

## r78 — PMP bring-up words (GPU power gate blocked on pmp_control)
Finding: AGX start sleeps in ApplePMGR::_enableDeviceGated (power gate 0xd0) on a commandSleep that is woken only
once pmgr's function-pmp_control is available; ApplePMP never got a READY on its endpoint (no app traffic at all).
ApplePMP dispatch: type bits 55:52, sub 51:48; type0 sub0 READY -> AP sends sub1 INIT_MEMORY -> sub2 ACK.
Hypothesis: the PMP model sending READY (ep 32) and acking INIT_MEMORY lets ApplePMP reach state 2.
Prediction: a2i type0 sub1 appears in the pmp app log; AGX start passes 0x93116e4 and logs IOUAT errors next.

## r79 — SEP keystore cmd 101 (console: "AppleSEPKeyStore operation failed sel: 101 ret:e00002e2")
Finding: the message is printed by the kernel sks command path 0x…90692e0 ("sel" = the sks command, sent as the
mailbox tag byte), so the SEP model receives tag 101 and answers it framing-only.
Hypothesis: the framing-only reply to cmd 101 is what the kernel turns into kIOReturnNotPermitted.
Prediction (baseline run, model unchanged): the sepOS app log shows an sks request with tag 101 near the end of boot.

## r79 — GPU coprocessor infrastructure: Apple's GFX firmware on a second ARM64 context
Built: wasm CpuCtx + Machine::swap_ctx (second CPU sharing RAM; TLB/VA caches/blocks invalidated by epoch bumps on
each swap), wasm_machine.cjs runCoproc/swapCtx with a separate MMIO map for the coprocessor, build/coproc.js (loader
into the CHOSEN carveout 0x910000000, start on CPU_CONTROL RUN, time slicing), tools/gfx_run.cjs.
Hypothesis A (forced start, GFX_START=1 GFX_ONLY=2e6): the firmware's startup at 0x204 runs MMU-off from the carveout,
sets VBAR, builds its page tables and enables the MMU; prediction: it then either touches ASC-local MMIO (logged, reads 0)
or takes a first exception, reported with ESR/ELR.
Hypothesis B (normal boot): the AP never writes RUN to gfx-asc CPU_CONTROL by 4e9 (r75: gfx-asc untouched; AGX start
is blocked on the PMP power gate), so the GPU core stays in reset and the boot reaches krnl11# at unchanged speed.
- r79 result A (bootArg only): startup runs MMU-off from 0x910000000 (VBAR = load base, d0 = PA-VA delta), then builds
  page tables at PA 0 (writes 0x0, 0x4000, 0x8000, 0xc000.. land in the GPU core's empty MMIO space). The table base is
  not from x0: the startup reads an RTKit boot-argument table inside __TEXT (byte-reversed fourcc records: STKG SOC_ SOCR
  CpAd WrAd IOBA IOSZ DSRL DSVS DSCL RTSZ(=0xb4000) v8Fq PTPB PTPS IGNT SNeo PTVB T1Ps GptB GptS PplB DSZS DSZL TUNS TUNZ
  RTTO McRA), shipped zero for iBoot to fill. PTPB (page-table physical base) = 0 -> tables at PA 0.
## r80: fill PTPB = carve+0x100000, PTPS = 0x100000 (CHOSEN). Prediction: tables land in the carveout (no MMIO writes at
  0..0xffff), the startup enables the MMU and continues at its high VA; next stop is MMIO (IOBA = 0 still) or an exception.
- r80 result: tables now in the carveout; MMU on (SCTLR 0x881005, TTBR1 = PTPB); the expected instruction abort on the
  PA after the MMU switch is caught by the high-VA vector and execution continues at 0xffffff80000005ec (by design).
  Next stop: unknown-CPU panic: the startup matches MIDR & 0xff0ffff0 against Apple ASC parts (partnums 0x0d 0x0e 0x0f 0x14
  0x15 0x26 0x240-0x245 0x250-0x252); the core returned the AP's MIDR 0x611F01A0. Core change: MIDR_EL1 reads the
  context's own sysreg when set. With MIDR 0x611F0150 (CHOSEN, partnum 0x15, guess: not identified from any document) it
  runs 33k instructions then panics "GXF !update_map": its genter is 0x00201421 (GENTER with imm5), which the core treated
  as an AMX no-op.
## r81: GENTER decodes 0x00201420..0x0020143f (imm5 ignored). Prediction: the GL1 map-update path at GXF_ENTER 0x6630
  runs and the firmware passes its first update_map; next stop further into RTKit init (MMIO or another panic).
- r81 result: GL1 entered (GXF_ENTER 0x6630) and the first update_map (page tables mapped at VA 0xffffff8001f00000) succeeds;
  then "GXF !invalid range" for a page at VA 0: the init maps two more iBoot-provided regions, GptB/GptS (base PA, size;
  GptS ships 0x4000) and PplB (one page; the firmware writes a header with magic 0x4b1d000000000002 there), both zero.
## r82: GptB = carve+0x200000, PplB = carve+0x204000 (CHOSEN, unknown real meaning), MIDR 0x611F0150 in the pack.
  Prediction: init passes the region mapping, programs TTBR1/TCR again and continues into RTKit (first MMIO access
  in the GPU core's own space, or the next panic).
- r82 result (forced start, 5e7 GPU instructions): init completes; RTKit runs (SVC exception = its syscall path) and the
  firmware touches real SoC MMIO from its own core: gfx-asc ASC regs 0x206400040/0x400/0x80c/0xa00-0xa8c/0xc00-0xc18,
  0x206150000, 0x206120010/0x8, 0x206051838, and then polls 0x206404108 / reads 0x206404810, 0x206404818 (~1344 times each)
  = the IOP side of the ascwrap-v2 mailbox (ASC+0x4000): it reached its mailbox wait loop.
## r83: normal boot with the GPU core attached (not forced). Hypothesis B above. Prediction: no RUN write, gpu status
  'reset', krnl11# reached, speed within noise of the pre-change core (git stash baseline).
- r83 result: confirmed. Normal boot to 4e9 with the GPU core attached: no RUN write (gpu status 'reset', 0 GPU MMIO),
  krnl11# reached (fb_boot 4e9 and gfx_run 4e9). speed.cjs 1.2e9 (two runs concurrently): new core 39.1 cpu MIPS,
  pre-change core 39.8, UART hash identical (77f4115f0a72). Next: the AP never starts the GPU (AGX start is blocked on the
  PMP power gate, r78); once it does, the GPU core's MMIO (ASC regs, the IOP-side mailbox at ASC+0x4000) must be wired
  to the gfx-asc mailbox in place of the scripted gfxModel.

## r84 — mcc node (PMGR start blocks on function-mcc_ctrl)
Finding: ApplePMGR::start (0x87e87bc) reaches 0x87e91fc then looks up pmgr function-mcc_ctrl ('Mem$' on arm-io/mcc);
the mcc node was not mirrored, so PMGR never calls initPMP (vtable+0x5b8) and the GPU power gate (pwrG 0xd0,
_enableDeviceGated commandSleep) is never woken. Fix: mirror arm-io/mcc verbatim (mkmirror --nodes ...,mcc).
Prediction: an MCC driver starts, PMGR initPMP runs, AGX start passes 0x93116e4 and IOUAT logs the missing
gfx-shared-region-base property (or a new MCC register stall appears).

## r85 — /pram node (MCC start)
Finding: with arm-io/mcc mirrored, AppleT8030MemCacheController loads (3 register reads) but PMGR's
function-mcc_ctrl lookup (waits on resource IOFunctionParent<phandle>) never returns; MCC start reads the
/pram node (16-byte reg, iBoot-filled), which our ADT lacked. Added /pram with CHOSEN reg 0x912000000/0x4000.
Prediction: MCC start finishes and publishes Mem$, PMGR reaches initPMP (0x87e9244), AGX passes 0x93116e4.

## r86 — MCC way-power status model
r85 result: MCC start now runs and spins in _mccWaitForWaysPwrOn: writes 0x10 to mcc#1+0x1c00, polls +0x1c04
(749k reads) for data ways 14:10 / tag ways 9:5 == target. Model: status reflects the target at once (pack mccModel).
Prediction: MCC start finishes, PMGR reaches initPMP (0x87e9244), AGX passes power-on (0x93116e4); boot still reaches the prompt.
r86b: per-plane status (planes 0x40000 apart, broadcast target) — all 4 planes report 16 ways, spin gone.

## r79b — sel 101 = sks cmd 63 (absinthe), now answered by the SEP model
Finding: the print site 0x…9069510 reports the AppleSEPKeyStore user-client selector (not the sks cmd). Selector 101
(jump table at 0x…90639f4 -> 0x…90663b8) requires entitlement com.apple.keystore.absinthe (else e00002c1), takes a
2-element array + one scalar, and sends sks cmd 63 (0x…905fa0c -> 0x…906e994, ctx 0x98, codec 0x…90793a4).
Codec: request [status][u64 +88][u32 +96][data +104/+112][data +120/+128]; reply [status][data +136/+144]; a nonzero
reply status is returned as is. The model had no cmd 63 handler (framing-only reply), so the call failed.
Hypothesis: answering [status 0][u32 len][32-byte model signature] ends the failure.
Prediction: the next boot that hits selector 101 logs "sks-reply 63 status 0 absinthe 32" and no sel 101 error.
Result so far: fresh boots (kb overlay) to 1e10 and 2e10 never call selector 101 (no print at 0x…9069510); the
trigger is a user action/daemon not yet reproduced here, so the change is verified only for syntax and boot regressions.

## r87: PMP type-2 command replies
Hypothesis: IOMFB power_up_ctrl_cpu -> pmgr BIRQ -> ApplePMP 0x90959e4 sends a type-2 command and waits for a
reply (cmd+1, slot/id echoed, non-zero status). Nothing replied, the call failed, IOMFB then used a null map
(far 0x98). Prediction: with replies the panic at pc 0x81012a4 is gone and the boot reaches the shell prompt.

## r89: real gfx-asc mailbox (GFX_MBOX=1 / pack gfxCoproc.realMailbox)
Finding: with a forced start the firmware's inbox poll (0x37784) reads ctrl 0x206404108 and treats bit 17 (EMPTY) clear
as "message present", so against the unmodelled window it drains endless zero messages. Its driver tables (literals at
image va 0x45458, 0x461b0) give two FIFOs: ctrl 0x108 / push 0x800 / pop 0x810 and ctrl 0x10c / push 0x820 / pop 0x830,
IRQ mask set/clear at 0x100/0x104 (bit 4 inbox not empty, bit 12 outbox empty). The AP side is the same pair at +0x8000.
Hypothesis: a FIFO pair with m1n1 R_MBOX_CTRL bits, seen from both sides, is the whole transport.
Prediction (GFX_ONLY): the firmware stops draining, pushes an RTKit HELLO (type 1, ep 0) to I2A and idles in WFI.
Prediction (full boot, GFX_START=1): AGXFirmwareKextG12RTBuddy receives that HELLO, answers HELLO_REPLY (type 2) and
the firmware sends EPMAP (type 8).

## r88 — AGX hardware model (build/agx_hw.js)
Finding: the GFX firmware alone (GFX_START=1 GFX_ONLY) touches four blocks: gfx-asc control (0x206400000), its
coprocessor-side mailbox (+0x4000), an ADT-less GPU-local block at 0x206000000 (+0x51838, +0x120008/10, +0x150000),
and nothing in sgx (0x204000000/0x204d00000) or PMGR yet. It spun draining the mailbox: A2I ctrl (+0x4108) read 0,
code tests bit 17 (EMPTY, m1n1 asc.py R_MBOX_CTRL).
Hypotheses: +0xa00/+0xa80 are AIC-style MASK_SET/MASK_CLR (0x80 apart, like the AP AIC 0x4100/0x4180); EMPTY is
set when no message is queued; G12 ID_VERSION gen byte = 3 (extrapolated from asahi G13 = 4, not yet read).
Model: agx_hw.js (storage + set/clear mask + ID block) and an EMPTY mailbox stand-in that yields to any device the
mailbox code registers. Result: firmware sends RTKit HELLO 0x0010_0000_000b_000b (ep 0, v11) and idles in WFI.
Prediction: once the mailbox is wired to the AP's gfx-asc, HELLO_ACK -> EPMAP and the first sgx reads appear.
Plan: build/AGX-HW.md.

## r88 — IOUAT (AGX mapHardwareResources 0x…8164714): GUAT carve-outs
Static reading: IOUAT::mapHardwareResources reads, from its provider's registry entry, gfx-shared-region-base (8 bytes,
u64 PA), ttbat-phys-addr-base (4 bytes, u32 page number, PA = n<<14) and gfx-handoff-base (8 bytes, u64 PA); each is
wrapped by IOMemoryDescriptor::withPhysicalAddress(pa, 0x4000, 3) and mapped (TTBR1 map(0), TTBAT/handoff map(0x700)).
The kernel VAs go to globals 0x…9b58d10 (TTBAT) /d18 (TTBR1) /d20 (handoff) and into pmap_iommu_init(uat ops,
"IOUAT", {0xbee5000000010003, ttbat, ttbr1, handoff}, 32) -> PPL uat init 0x…9979470. The PPL checks (0x…997223c) that
each PA is NOT kernel-managed DRAM and lies in a /defaults pmap-io-ranges entry with flag bit 14 and signature 'GUAT'
(0x47554154), then takes over the handoff page itself (writes magic 0x4b1d000000000002, init lock/fields; needs
handoff+17 == 0 at entry). TTBR1/TTBAT contents are not read by IOUAT or the PPL init.
Change: CHOSEN (iBoot-filled) sgx properties + three 16K carve-out pages after /pram: TTBR1 L1 0x912004000,
TTBAT 0x912008000 (page 0x248002), handoff 0x91200c000, and three GUAT pmap-io-ranges entries (flags 0x4007 like
the template's DART entries). Pages left zero (fresh DRAM).
Hypothesis: with these, IOUAT logs no property error, the PPL accepts the ranges, AGX proceeds and writes RUN to
gfx-asc+0x44. Prediction: wbp at 0x…8164d8c (IOUAT map success return) hits; RUN write follows.
Blocker found first: the boot panics at ic 0.83e9 in IOMFB (pc 0x…81012a4, far 0x98, r87 open) before AGX reaches
IOUAT (RTBuddy(GFX) start at 0.76e9). Verification runs drop disp0 from the ADT in a scratch runner only (not committed).
r89 GFX_ONLY result: confirmed. The firmware reads EMPTY, unmasks, pushes HELLO 0x0010_0000_000b_000b (ep 0) into I2A
(AP-side ctrl 0x810c reads count 1) and sits in WFI. The IOP-side device is first in the coprocessor map so it
shadows the agx_hw.js EMPTY stand-in.

## r89: PMP shared-buffer descriptor tables
r87 did not fix the panic: IOMFB's bw_req BIRQ -> ApplePMGR 0x880cc40 -> ApplePMP cmd 16 -> PMP cmd 10 (0x90951bc).
0x90959e4 rejects it before sending: index 0 is not below the counts [196]/[216], which ApplePMP 0x9094b40 counts from
name tables in the INIT_MEMORY buffer at +0x4000 that the firmware fills. On failure 0x880cdc4 releases the two
IODeviceMemory outs but leaves the pointers in IOMFB's out slots -> use-after-free -> null vtable at 0x81012a4.
Model now writes one CHOSEN-labelled group and entry at INIT_MEMORY (via dart-pmp). Prediction: cmd 10 goes out
(type 2 on ep 32), the r87 reply satisfies it, no panic at 0x81012a4.

## r88 (IOUAT) result: properties in place; AGX never reaches IOUAT (blocked earlier, two separate issues)
Pack: sgx gfx-shared-region-base / ttbat-phys-addr-base / gfx-handoff-base and the three GUAT pmap-io-ranges entries
are in (committed in 63f5672). Boot with them reaches launchd (disp0 renamed, scratch only), no regression.
Not verified: IOUAT is never entered. (1) Normal boot: the IOMFB panic at ic 0.83e9 (r87/r89, open).
(2) With disp0 renamed: AGXAcceleratorG12P::probe (0x…9324628) -> ProbeConfig::map (0x…93109c0) -> 4th step
0x…9311674 calls IODelay(10) at 0x…9311798 (10 us; delay_for_interval 0x…7a953bc takes the assert_wait_deadline +
thread_block path because the spin threshold [cpu+168] is 0). The IOConfigThread (thread 0xffffffe19a21a930 in this
boot) never runs again: its wait timer (thread+0x450 deadline 0xb3db6974 = ic ~0.754e9 x tpi 4, func 0x…7ac363c)
stays armed while the clock passes it (ic 0.9e9 / 1.2e9 / 1.5e9: thread struct unchanged, ProbeConfig+16 still 0,
0x…93117a0 never executed). So the probe never returns, start() and AGXUATMux::create (0x…9316608 -> IOUAT
create 0x…8166004) never run. Next: why that thread's wait timer never fires (timer queue of another CPU? lost
CNTV deadline?) -- a scheduler/timer issue, not a GPU one.
Also noted: wbp breakpoints at pure return sites (e.g. 0x…93246c4) look unreliable; prefer branch targets.

## r90: AGX probe "stuck in IODelay" -- environment check
Finding: the timer is not at fault. In the disp0-renamed boot the kernel panics at ic 0.7545e9, right at the IODelay
deadline: "ApplePMP: _messageHandler:329 REQUIRE failed: _pmCommandPending[domain]" (CPU then spins in the panic path
0x…7bda100 with DAIF masked, so no thread runs again; CNTV/FIQ delivery was live until then, async count rising).
PMP log: a2i 0x20e00000810001 (type 2, cmd 14) -> the model's r87 reply 0x20f00000810001 -> type-2 handler
(0x…90935f4) finds no pending slot -> panic. ApplePMP's sender 0x…90959e4 treats cmds 14..16 as fire-and-forget
(w26 = cmd-14 < 3: no pending slot stored, no wait for a reply).
Hypothesis: replying only to cmds outside 14..16 removes the panic; the IOConfigThread then wakes from IODelay(10),
probe returns and AGX start() reaches AGXUATMux::create (0x…9316608). Prediction: bp 0x…9316608 hits; normal boot
still reaches krnl11#.
r89 IOP-side interrupt: the firmware's IRQ dispatcher (0x36d2c) reads the local interrupt controller's event register
gfx-asc+0x81c (AIC v1 layout). Delivering HW irqs 101..104 (the ones it unmasks) reached handlers that only check the
FIFO error bits (0x37ce8); the mailbox is event type 4 (0x36dbc skips the +0xa80 unmask for it). Probing n = 0..3 with
the firmware waiting: n0 = A2I not empty (drains, then clears mask 0x10), n1 = A2I empty (it masks 0x1), n2 = I2A not
full (mask 0x1000), n3 = I2A empty (it masks 0x100). Model: reading the event masks the returned source.
r89 transport test (host plays the AP side through the AP registers, scratch script): HELLO 0x0010_0000_000b_000b ->
HELLO_REPLY 0x0020_0000_000b_000b -> firmware EPMAP 0x0080_0000_0000_0003 (base 0, eps 0/1) -> reply -> EPMAP
0x0088_0001_0000_0003 (LAST) -> reply; the firmware then waits in WFI. Both directions and both interrupts work.
r89 full boot (GFX_START=1 GFX_MBOX=1, 4e9): the AP never touches gfx-asc (0 A2I writes, 0 I2A reads): AGX start is
still blocked before RTBuddy starts (r78/r84), so the kernel's AGXFirmwareKextG12RTBuddy never reads the HELLO waiting
in I2A (AIC 411 stays raised). This boot panicked at pc 0x81012a4 far 0x98 (the IOMFB null map of r87), not
GPU-related. Next: the kernel-side handshake can only be verified once AGX start reaches RTBuddy.
r90 result: confirmed. No PMP panic; IODelay(10) returns (bp 0x…93117a0 at ic 0.7544e9), ProbeConfig::map completes
(0x…93246d4). Timer/FIQ/WFI model needed no change. New blocker (GPU model, not timer): AGXAcceleratorG12P::probe
then fails -- its score vfunc 0x…9323470 gets an all-zero GPU config struct from vfunc +2768 (first word 0 ->
score 0), so probe returns NULL and start() (0x…92fdb40) / AGXUATMux::create never run. Ordinary boot (volumes-kb)
still reaches krnl11#.

## r91: AGX probe score -- the sgx ID registers (AP side)
Finding: score vfunc +2768 is 0x…9347e78. It maps sgx reg[1] (global object [0x…(page)+1536], getVirtualAddress) and
reads ID block +0x4000/+0x4010/+0x4014/+0x4018/+0x401c (= 0x204d04000.., asahi ID_VERSION/ID_COUNTS_1/2/UNK18/
ID_CLUSTERS); +0x4008 is a dummy read. Kernel decode:
  cfg.gen  = 9 (name table 0x…79e5b48: "G12P") iff ID_VERSION[31:16] == 0x0300, else 0
  cfg.rev  = 1 (A0) if ID_VERSION[15:8] == 0; 3 (B0) if [11:8]==0 && [15:12]==1; any other revision returns early
  cfg@12 = ID_COUNTS_1[7:0], cfg@32 = [15:8], cfg@28 = [23:16]; cfg@20/16/24 = ID_COUNTS_2 bytes 0/1/2;
  cfg@48 = ID_CLUSTERS[19:12]; cfg@36/40/44 = UNK18 nibbles 4/5/6 x ID_CLUSTERS nibbles 0/1/2.
Score 0x…9323470 needs gen, cfg@12, cfg@32 non-zero, then matches {gen, rev, cfg@8} in the table returned by vfunc
+2760 (0x…92fcdc4 -> 0x…720f270): the only entry is {9 G12P, 3 B0, 0}. So the kernel itself says ID_VERSION =
0x0300_1x00 (G12P B0; [7:0] ignored, 0 chosen). ID_COUNTS_1[7:0] = 4 cores (A13 has a 4-core GPU), [15:8] = 4
(CHOSEN: one fragment unit per core as on M1), ID_CLUSTERS[19:12] = 1 (1 cluster). Other fields stay 0 (no basis).
Hypothesis: with iopModel.windowResets['sgx#1'] holding those values the score is non-zero, probe returns the
driver, start() 0x…92fdb40 runs and reaches AGXUATMux::create 0x…9316608 and IOUAT 0x…8164714.
r91 result: confirmed. sgx#1 reads 0x03001000/0x404/0/0/0x1000; score 0x2710; probe returns the driver (ic 0.7715e9),
start() 0x…92fdb40 runs (0.7716e9), AGXUATMux::create 0x…9316608 (0.872e9) and IOUAT 0x…8164714 (0.872e9) are hit.

## r92: AGX start -> RTBuddy: kernel data abort at 0x…97fc510 (far 0)
Finding: start -> 0x…934a0c0 -> 0x…930f14c ([acc+928] firmware object, vfunc +192 = 0x…93377e0) -> RTBuddy vfunc
+1352 = 0x…97fc3ac(rtb, [fw+3360]). [fw+3360] is NULL: its only writer 0x…9337a1c (in 0x…9337970, which copies a
caller-supplied firmware image into a new buffer) has no caller anywhere in the kernelcache (no bl/b, adr/adrp+add
or chained-fixup pointer to it). 0x…97fc3ac skips the image path entirely when 0x…83aee84 returns true: byte
+0x2168 of the RTBuddy state, set at 0x…83a6644 from provider->getProperty("pre-loaded") != NULL. The template ADT
has no pre-loaded on iop-gfx-nub (only the 4-byte placeholder on iop-smc-nub, which iBoot fills); gfx-asc's nub has
no-firmware-service, and our coproc.js loads the firmware the way iBoot preloads it. So the kernel's only working
configuration for this GPU is pre-loaded present: iBoot adds it when it preloads the GFX firmware.
Hypothesis: iop-gfx-nub 'pre-loaded' (CHOSEN, iBoot-added, value 1 as 4 bytes like the smc placeholder) skips the
image path; start continues into RTBuddy boot, writes RUN to gfx-asc+0x44, and with GFX_MBOX=1 reads the HELLO.
r92 result: partly. pre-loaded removes the AGX-start NULL path, but RTBuddy(GFX) now panics earlier (ic ~0.68e9):
"_attemptFirmwareLoad():336: REQUIRE failed: result == kIOReturnSuccess". Its pre-loaded branch 0x…83a7254 needs
state+0x2158, filled at 0x…83a692c from the nub's "segment-ranges"/"segment-names" (0x…83ab18c, 32-byte entries
{phys, remap, iova, u32 size, u32 flags}) or else "region-base"/"region-size" (0x…83ab548); absent -> 0xe00002f0.
In the template ADT these are on every preloaded IOP nub (smc, pmp, aop; ans has zero placeholders) and none on
iop-gfx-nub, so iBoot adds them with the preload.
Hypothesis: iop-gfx-nub region-base = gfxCoproc.carveBase 0x910000000, region-size = carveSize 0x2000000 (CHOSEN,
the carveout coproc.js loads the firmware into) lets _attemptFirmwareLoad succeed; RTBuddy(GFX) boots the IOP (RUN
write to gfx-asc+0x44) and, with GFX_MBOX=1, sees the firmware's HELLO.
r92b result: confirmed. With region-base/size RTBuddy(GFX) "Resuming...", the AP writes RUN (0x10) to gfx-asc+0x44
and the real-mailbox handshake runs: I2A HELLO 0x0010_0000_000b_000b -> A2I 0x0020_0000_000b_000b (HELLO_REPLY,
v11) -> EPMAP 0x0080_0000_0000_0003 / ack -> A2I 0x0050_0001_0000_0002 (STARTEP ep1) -> EPMAP LAST
0x0088_0001_0000_0003 / ack -> firmware's first ep1 (crashlog) message 0x0010_2000_0000_0000. The AP reads it but
does not answer: its buffer path goes through mapper-gfx-asc (AGXArmFirmwareMapper), which waits for the
accelerator handle and panics after 20 s guest time ("Timed out waiting for AGXArmFirmwareMapper accelerator
handle", 0x…93222a0: IOLockSleepDeadline 20 x NSEC_PER_SEC). Meanwhile AGX start is still running (it is in
IOReporter/GPU-stats setup at 0x…935bbd8, not blocked), so this is the guest-clock rate: at timing.ticksPerInsn 4
(6M instructions per guest second) 20 s is ~120M instructions, less than AGX start needs before it publishes the
handle.
Hypothesis (scratch only, no pack change yet): ticksPerInsn 1 (24M instr/s) gives AGX start enough instructions to
publish the accelerator handle; the mapper wait returns and RTBuddy answers the crashlog request.
## speed (stage 5 perf agent): profile + interpreter fast path
Measured on a frozen worktree at 35bb07e (so device-model commits landing meanwhile do not move the numbers), speed.cjs 1.2e9,
interpreter, UART hash 77f4115f0a72 unchanged by every core change below. The host is shared and noisy (+-10% run to run).
- Profile (prof feature, 1.2e9): 91.4% of instructions run in interpreter blocks, 8.5% slow decoder (SIMD scalar 5e0/4ea
  ~3.3%, LDR q 0.8%, MSR/MRS ~1%), 0.1% single step. 260M block entries (avg 4.6 insns/block), 6.4M block builds,
  2.9M read-cache misses, 1.4M TLB walks, only 59k MMIO reads. node --cpu-prof: 70% Machine::run (blocks, inlined),
  advsimd+simdx 10%, exec_r 4%, build_block 3.4%, page_slow 1.6%; JS host (MMIO, devices) under 1%. Host calls and
  sysreg lookups are not the bottleneck on this boot; per-record dispatch is.
- Late-boot segments (9e8..1.2e9, 30-45 MIPS) are EL0 userland, not a spin loop (a run(9973) sample loop misled: it
  always returned at the same kernel PC).
- Change (998c0fb): plain records (ALU, branches) skip the per-record run-loop checks; icount limit becomes a length clamp
  per block, full checks only after memory/SAFE/HCALL records. Native bench (wasm/examples/bench) 96.6 -> 151.7 MIPS
  (220 in a quiet moment); kernel boot within noise (frozen tree: 46.0 -> 46.8 cpu MIPS; current tree 62.6 -> 62.9).
  krnl11# reached at 3.846e9.
- Tried and dropped (no gain within noise): BLKN 16384 -> 65536 (block builds 3.0M -> 1.3M, same speed); a self-loop
  block shortcut; a spin fast-forward (exact icount skip of fixed-point pure loops: hash-neutral but never fired on
  this boot).
- Page JIT (KJIT=1) on the same boot: 15-19 cpu MIPS vs 38-41 interpreter. 3300-6200 page compiles, 4-13 s of module
  compile + instantiate (~2 ms a page, 50-100 MB of wasm). Raising the threshold (2048/4096) or the region table
  (65536) cuts compiles to ~3300 but stays far below the interpreter. Decision: stays opt-in, not default in the page.
  The JIT's UART hash also differs from the interpreter's at 1.2e9 (15057 vs 15066 chars): needs a lockstep check.
- docs/index.html runs the core on the main thread (no Worker); not changed here.
r92c result: refuted (scratch TPI=1, no pack change). At 24M instr/s the AGX start thread blocks earlier, in
IOGPU::start waitForMatchingService("IOCoreSurfaceRoot", forever) (0x…92efb0c), the CPU idles (idle-skip 0.47e9 of
1.77e9) and the mapper still times out. At tpi 4 the start thread had passed that wait but got ~2% of the CPU between
0.77e9 and 0.85e9 (busy: a kext-load request loop at 0x…90d0838, IOMFB reporting at 0x…992c050).
State: GFX firmware boots on RUN from the kernel's own RTBuddy(GFX); HELLO/EPMAP/STARTEP complete over the real
mailbox. Open: the 20 s AGXArmFirmwareMapper::waitForAccelerator timeout (the AP serves the firmware's crashlog
buffer request through the GFX mapper before AGX start has published its accelerator handle). Next: find what AGX
start waits on / spends its time on between 0x…930b9b0 and the handle publication (the accelerator handle store
read by 0x…93222e8, [mapper+224]), and why IOCoreSurfaceRoot appears late at tpi 1.
Normal boot (no GFX_MBOX, volumes-kb overlay) still reaches krnl11# (ic 4.03e9).

## r93: the accelerator handle the GFX mapper waits for
Finding: AGXArmFirmwareMapper's handle is set by 0x…9322e64 (stores the accelerator at mapper+224 and wakes the
waiter), called only from 0x…9348a20 = accelerator vtable slot 0x820, which AGX start calls late in its init
0x…930b6c0 (at 0x…930d27c, just before the RTBuddy/firmware call). Normal boot (scripted mailbox): handle set at
ic 0.8678e9. GFX_MBOX=1: the mapper wait starts at ic 0.7721e9 (RTBuddy answering the firmware's crashlog buffer
request, size 0x4000, needs the mapper) and times out after 20 s guest = ~0.86e9. So the real-mailbox path misses by
a few M instructions: the guest clock (tpi 4 = 6 MIPS; an A13 does >1000 MIPS on 6 cores) is far slower in work per
second than the hardware.
Hypothesis: tpi 2 or 3 (12/8 MIPS) lets AGX start publish the handle inside the 20 s wait; the mapper returns, RTBuddy
answers the crashlog request, and the firmware continues init. tpi 1 is known to stall on IOCoreSurfaceRoot (r92c).
r93 result (tpi 2 / 3, scratch): tpi 2 still hits the mapper timeout. tpi 3 panics earlier: "RTBuddy(GFX)::
_setManagedStateGated No response received in 20s" ~1M AP instructions after RUN. The AP was idle waiting for HELLO,
WFI idle-skip jumped guest time to the 20 s deadline, and the GPU core only gets ratio x (AP instructions executed),
so it had run ~0 instructions of those 20 s; its HELLO arrived (I2A 1, AIC 411 raised) after the panic.
Hypothesis: a busy GPU core must run ahead of the AP until it idles (WFI), bounded (gfxCoproc.burst, 5e6), before each
AP slice; then an AP that sleeps on a firmware deadline cannot outrun the firmware, at any tpi.
r93 result: partly confirmed. The pre-slice burst alone did not fix tpi 3 (HELLO_REPLY -> the AP idle-skipped to the
20 s deadline inside the same AP slice, before the firmware's EPMAP). Added: an A2I push ends the AP slice
(m.hostStop) and the core gets 100k instructions plus a burst-to-WFI before the AP resumes. With that the full
handshake (HELLO .. EPMAP LAST .. ep1 crashlog request) completes at tpi 3 as well as 4 (build/coproc.js).
Remaining blocker, root cause found: the GFX mapper's 20 s wait (starts at the crashlog request, ic 0.772e9 tpi 4 /
0.790e9 tpi 3) can only end when AGX start publishes the handle (accelerator vtable +0x820 -> 0x…9322e64), and AGX
start first blocks in IOGPU::start on waitForMatchingService("IOCoreSurfaceRoot"). IOSurfaceRoot's personality has
IOResourceMatch = IOBSD, so it starts only after bsd_init has mounted root (tpi 4: IOSurfaceRoot::start 0.8232e9,
handle 0.8678e9 in a normal boot, just after the timeout at ~0.86e9; tpi 3: not by 1.3e9). Between RUN and root mount
the single emulated CPU is mostly busy (OSKext string scanning in a kext load-request loop at 0x…90d0838 ~25%, IOMFB
reporting), so 20 s of guest time is not enough work on 1 CPU where the A13 has 6. Lowering tpi does not help (more
instructions per guest second also stretch every busy-wait on the way to root mount).
Normal boot (scripted mailbox) still reaches krnl11# with the coproc change. realMailbox stays opt-in.
Next: what the kext load-request loop is (0x…90d0838; it was already the top CPU user) and whether root mount can
happen earlier; or why the firmware asks for its crashlog buffer before the AP has an accelerator (on hardware the
same order would need AGX start + root mount inside 20 s, which 6 fast cores do).

## r94: fractional timer rate (tickDiv)
Hypothesis: the 20 s AGXArmFirmwareMapper wait (and RTBuddy's 20 s) expire because guest time runs ~1000x faster per
instruction than on a 6-core A13 (4 ticks/insn = 6M insn per guest second). The counter can now advance tpi/tpd ticks
per instruction (wasm state 16; pack.timing.tickDiv; env TPI/TPD for experiments). Prediction: with GFX_MBOX=1,
TPI=1 TPD=4 (96M insn/guest s, 20 s = 1.9e9 insn) the mapper gets the accelerator handle before timing out and the
crashlog buffer request is answered; boot still reaches krnl11# (later in icount because timed waits are longer).
## speed (stage 5 JIT agent): JIT lockstep + recompile storm fix
- New build/lockstep_jit.cjs: the WASM core with the page JIT vs the same core interpreting, compared every 100k
  instructions (icount, pc, sp, nzcv, daif, X regs, UART). On the kb overlay it is clean to 1.3e9, and plain runTo
  UART hashes match (b0ab888e002f on HEAD, both cores). The earlier 15057-vs-15066 char difference no longer reproduces.
- The JIT's slowness was a recompile storm: any write to any code page bumped the global code_epoch and retired
  every compiled page (58.8k compiles, 840 MB of wasm to 1.2e9; 14.0 MIPS). Code pages now carry a per-page
  generation; a region whose own page was not written is revalidated (5.3k compiles, 43.7 MIPS). Of those, 4.1k
  were entry-point-miss recompiles; capping those at 2 per page gives 3.5k compiles (0.9 s compile) and 48.6 MIPS.
- A/B on the frozen worktree 7c06e12 (devices fixed), 1.2e9, back to back on a busy host, UART hash 0ae003b111f9 on
  every run: interpreter old 71.1/68.4, new 66.8/72.6 MIPS (unchanged); JIT old 46.2, new 52.0 MIPS.
- The JIT stays opt-in (KJIT=1). With compile time now under 1 s of 23 s, the compiled code itself runs no faster than
  the interpreter's predecoded blocks: guest state lives in Machine memory and every instruction is a br_table entry.
  Getting past the interpreter needs the trace redesign (registers in locals, batched modules, chained traces), which
  is not done here. ksh_boot with the kb overlay still reaches krnl11#.

## r95: wasm-core save/restore
The snapshot is the core's whole wasm linear memory (both CPU contexts, RAM, TLBs), sparse in 64 KiB chunks, plus the JS
side: the IRQ lines, UART rx, every device's snapshot(), the coproc g/mailbox and agx_hw blocks (m.snapExtras /
cp.devices), and the ASC IOP app state (sepOS st/state, pmpApp). tools/snaptest.cjs 2e8 3e8 (kb overlay): MATCH
(icount, pc, x0..x30, UART identical). Save 1.4 s / 43 MB, restore 0.4 s. KJIT must be off (JIT table not saved).
Not yet tested across an active GPU coprocessor.

## r94 correction
The r94 run (tools/r94_boot.cjs) did not set CORE=wasm and ran emu.js: no GPU coprocessor (attachGfxCoproc returns null
without m.coproc) and no tickDiv. Its krnl11# result says nothing about the GPU path. On the wasm core with GFX_MBOX=1
TPI=1 TPD=4 (tools/checkpoints.cjs) the mapper times out at ic 9.35e8, so the slower rate does not help: the AP sits in
WFI during the wait and idle-skip jumps guest time to the next deadline (the 20 s timeout) regardless of tpi/tpd.

## r96: GPU core starved by AP idle-skip
Measured from the r95 checkpoint (GFX_MBOX=1 TPI=1 TPD=4): 5.2 guest s at ic 5e8. Between 9.2e8 and 9.34e8 the AP wrote
RUN (gfx-asc+0x44 = 0x10; the coproc shows running, icount 0), then the whole system idled waiting on the GPU, and
one WFI idle-skip jumped guest time to the earliest deadline, the 20 s AGXArmFirmwareMapper::waitForAccelerator
timeout (deadline from 0x…93222a0: clock_interval_to_deadline(20, NSEC_PER_SEC)), at 29.7 s. The firmware got no
instructions during the skip. Fix: core state 17 (no_skip) makes a WFI/idle-loop skip stop with wfi instead;
coproc.js sets it while the GPU core is busy, runs the GPU until it idles (cap gfxCoproc.idleCap, default 5e7), then
lets the AP skip. Snapshots now carry the core build hash and refuse a mismatched build.
Prediction: the firmware runs after RUN, the mapper gets the handle before the deadline, no panic at 9.34e8.

## r97: one UAT L1 table for the AP and the GPU firmware
r96 + normal clock (GFX_MBOX=1): the mapper timeout is gone; the next panic is "RTBuddy(GFX)::_setManagedStateGated No response
received in 20s" (ic 9.75e8). Cause: the AP sends the crashlog buffer (ep1 0x104fa003340000, VA 0xffffffa003340000), and
the firmware takes a data abort writing it (ESR 0x96000045, FAR 0xffffffa003340000), then spins. Firmware TTBR1 =
0x910100000 (our bootTags PTPB), whose L1 has only its own entries 0/1. The AP mapper wrote its entry (L1 +0x10 ->
0x80c450003) into gfx-shared-region-base 0x912004000, a table the firmware never walks. Both are CHOSEN; on hardware
they must be one table. Fix: gfx-shared-region-base and its GUAT pmap-io-ranges entry = 0x910100000 (PTPB).
Prediction: the crashlog write succeeds, RTBuddy gets its response, the boot goes past 9.75e8.

## r98: the shared L1 outside the firmware region
r97 (shared base = PTPB 0x910100000, inside iop-gfx-nub region-base 0x910000000/0x2000000): AGX start runs at ic 7.6e8 but
the handoff page stays empty and the mapper times out at 8.5e8 (no IOUAT hit by then). Reverse it: keep the shared
L1 at 0x912004000 (outside the firmware region, as in r96, where the PPL init worked) and set the firmware's PTPB to it
(pool 0x912004000..0x912104000); ttbat moves to 0x912104000 and handoff to 0x912108000; GUAT entries to match.
Prediction: the PPL init writes the handoff magic, and the firmware's crashlog write maps through the AP's L1[2] entry.

## r99: handoff page overwritten by the firmware's page tables
r98 (g6): RUN at ic 7.63e8; HELLO, EPMAP and STARTEP complete; the firmware's crashlog request (ep1 0x10200000000000) is
never answered and the mapper times out at 8.55e8. The handoff page (0x912108000) holds firmware L3 PTEs
(0x9100004c3, ...): the firmware's page-table pool from PTPB (0x912004000) grows past PTPS 0x100000 and overwrote the
PPL handoff (magic gone), so the AP's UAT calls fail. Probably also the earlier "Invalid microPPL magic" panic.
Fix: ttbat 0x913000000, handoff 0x913004000 (CHOSEN, 16 MB clear). Prediction: the crashlog request is answered.

## r99 result + CORRECTION of r98
r99 (g7): identical panic at ic 855149854. The r98 "handoff overwritten by firmware PTEs" reading was a scratch-script
bug: it dumped 0x91200c000 (a firmware L3 table) under the label "handoff". The real handoff (0x913004000) and ttbat
pages are entirely zero: the AP's IOUAT/PPL init has not run yet, so nothing overwrote them. The r99 move is harmless
but did not fix anything. The blocker is still r93's: AGX start publishes the accelerator handle only after
IOSurfaceRoot (root mounted), which does not happen within the mapper's 20 guest seconds.

## r100: emulated CPU throughput 16 insn per tick (TPI=1 TPD=16, 384M insn per guest second)
A real A13 runs about 2.6 GHz on 6 cores; 6M insn per guest second (the default) is 400x slower in guest time. Hypothesis:
at 384M insn/s guest, root mounts and AGX publishes the handle before the 20 s mapper deadline. Prediction: no
waitForAccelerator panic; the next stop is either a later GFX/RTBuddy issue or krnl11#.

## r100 result: krnl11# with the GPU firmware running
g8 (GFX_MBOX=1, TPI=1 TPD=16): no waitForAccelerator panic. RTBuddy(GFX) resumes, root mounts, launchd finishes early
boot, and the shell comes up at ic 4045469234. Pack timing is now ticksPerInsn 1, tickDiv 16 (CHOSEN, noted).
Not yet checked: whether AGXAcceleratorG12P/IOSurfaceRoot registered (ioreg from the shell), and the GPU firmware's
command queue state. Next: S1-S3 of AGX-HW.md (initdata, power/status, command processor).
r100 check from the g8 shell (`ioreg -r -d 1 -c IOSurfaceRoot`, `-c IOGPU`, `-n sgx`): IOCoreSurfaceRoot and
AGXAcceleratorG12P_B0 are registered (sgx@4000000 -> AGXAcceleratorG12P_B0). The kernel graphics stack is up on the real
GPU firmware. Next: item 1, the command queue (see what the firmware does when a client submits work).

## r101: gputest, a real Metal client (item 1: command queue)
New `gputest` fallback builtin in krnl11-sh (shell/gpu.h; Darwin only, runs in the forked child): dlopens libobjc and
Metal, then MTLCreateSystemDefaultDevice -> newCommandQueue -> commandBuffer -> commit -> waitUntilCompleted
(`gputest clear` adds a 64x64 clear render pass). A standalone binary (gputest/) could not be added: every System
directory b-tree leaf is full and sys_insert does not split leaves. Overlay: rootfs/volumes-gpu.overlay (systembag + new
ksh). Hypothesis: the device and queue are created; commit reaches the firmware as a submission over the mailbox and
hangs in waitUntilCompleted because the hardware model never completes work. That hang is what item 1 fixes.

## r102: AGX shader ISA decoder (item 3, part 1)
build/agx_isa.js decodes the AGX shader ISA from Mesa's AGX2.xml (MIT, copied to build/agx/ with its README), read as
data (no Mesa code is run). tools/agx_isa_test.cjs: 555/555 Mesa disassembler cases match name and length; spot-checked
operands match. G12 vs G13 encoding differences are unverified until real device shaders are captured.
g9 (gputest ksh + volumes-gpu + effaceable): boot reaches "Early boot complete" but no krnl11-sh banner by 6e9. A/B run gA
(old ksh, same authoring) is running to tell whether the gputest build of the shell is the cause.

## r103: AGX shader interpreter (item 3, part 2)
build/agx_usc.js runs one 32-lane SIMD group over agx_isa.js decodes: integer/float ALU, bit ops, shifts, bitfield
extract/insert, conversions, icsel/fcsel, the r0l nesting-counter control flow (if/else/while/pop_exec, jmp_none/any,
semantics from Mesa agx_opt_empty_else.c), device load/store, and caller hooks for iter/ldcf (varyings) and
ld_tile/st_tile (tile buffer). Unmodelled opcodes throw AgxUnimplemented with the name. tools/agx_usc_test.cjs: iadd with
uniforms and live-lane masking, fmul/ffma with uniforms, shifted iadd, all on encodings from Mesa's case list.
Unverified: memory index scaling, while_* edge cases, texture sampling (smpf/smpi not yet), G12 encoding differences.

## r104: fresh overlays never reach the shell; patch the shell into the saved kb overlay instead
g9 (gputest ksh) and the A/B run gA (old ksh, same fresh authoring) both stop after "Early boot complete" with no
krnl11-sh banner by 5-6e9: rootfs/volumes-kb.overlay is a SAVED overlay (makeCowDisk.saveOverlay after a boot, past the
first-boot launchd tasks such as finish-restore), and fresh author_volumes output runs those tasks and stalls. So the
gputest shell now goes into a copy of kb in place: tools/ksh_into_overlay.py swaps both copies of the shell (System
/usr/libexec/ksh at lba 0x40be, Data copy at 0x40cc), same blocks and inode size. That needs the binary <= 50320
bytes: build.sh now uses -Oz, no unwind tables, -no_data_const (no extra page), stripped symbols, and gputest calls
dlopen/dlsym through the GOT (no lazy-bind segment): 49968 bytes, zero-padded. Run g10 on rootfs/volumes-kbgpu.overlay.
Prediction: krnl11# appears as in g8; `gputest` then hangs in waitUntilCompleted (no command-processor model yet).
r104 correction: g10 panicked "boot task failure: launchd_cache_loader - SIGABRT": the cdhash of the authored launchd
job cache (f58dff..., runs/launchd-cache.cdhash from tools/author_launchd_cache.cjs) was missing from the rebuilt trust
cache. That is also why g9/gA (fresh overlays, no author_launchd_cache step) never started the shell; it was not
first-boot tasks. shell/build.sh now adds --cdhash=runs/launchd-cache.cdhash when present (2 entries). Re-run g10.
Full recipe for a fresh overlay: author_volumes.py -> author_effaceable.py -> author_launchd_cache.cjs -> build.sh.

## r105: tiler + fragment + end-of-tile core; first triangle (offline)
build/agx_raster.js: bins triangles into 32x32 tiles, rasterizes with edge functions (top-left rule), runs the fragment
shader on agx_usc.js per 32-pixel row (live mask = coverage), iter/ldcf read cf plane equations, st_tile/ld_tile use
the tile buffer, end-of-tile stores RGBA8/BGRA8. agx_isa.js gained encode() (inverse of decode) to build test shaders.
tools/agx_raster_test.cjs draws one triangle with a real AGX shader (iter 4 x f16 -> st_tile u8norm): clear outside,
vertex colours at corners, mixed centroid: all ok. Image: docs/agx-first-triangle.png. This is the hardware model
drawing from a hand-built draw, NOT yet from an iOS command buffer: the VDM/PDM front end still needs captured G12
command streams (gputest on g10).

## r106: first gputest run (g10 shell)
`gputest` from runs/ckpt/g10.shell.snap: the child aborts in dyld ("dyld: Assertion failed", exit 134) before any
Metal call prints. Likely cause: dlopen from a binary linked with -nostdlib/no libSystem initialisation (libdyld/
libSystem initializers never ran in our freestanding process), so dlopen of libobjc/Metal asserts. Fix to try next:
link gputest as a normal libSystem client (crt + _main via libSystem initialisers), e.g. a separate binary in place of
an unused file, or make ksh exec a launchd-job binary; or call dyld's dlopen only after libSystem_initializer.
r107: gputest now runs in the shell process (shell_builtins), not a fork()ed child, to test whether the dyld
assertion is the fork-without-exec. Boot g11 on the re-patched volumes-kbgpu.overlay.
r107 result (g11 shell): in-process gputest passes the dyld stage ("gt: dev" printed; no assertion, so r106 was the
fork-without-exec). MTLCreateSystemDefaultDevice has not returned after 3e9 more instructions: next, find what it
waits on (sample the AP pc / backtrace of the shell thread from runs/ckpt/g11.shell.snap after typing gputest;
likely the AGX user client open or a GPU firmware round trip that the hardware model never completes).

<!-- r108-r115 spliced from muse/STAGE5-LOG-r108-r115.md (Muse's local runs 2026-12-09/10) -->

## r108: what MTLCreateSystemDefaultDevice waits on (Muse, local run)
Context: r107 result -- in-process gputest prints "gt: dev", then MTLCreateSystemDefaultDevice never returns
(3e9 insns, Claude's host). Hypothesis: device creation opens the AGXAccelerator user client and the AGX Metal
driver's device-init path makes a synchronous request that the kernel AGX driver forwards to the gfx firmware over
the RTKit mailbox; the firmware, while servicing it, polls a hardware status in the SGX register model
(build/agx_hw.js) that the model never changes (or waits for a completion/IRQ the model never raises), so the
firmware never replies and the AP thread sleeps indefinitely inside the user-client call. The wait is on the
firmware side, not an AP-side spin. Prediction: (1) from a shell snapshot, `gputest` prints "gt: dev" and no
"device 0x" line within ~6e8 insns (hang reproduced); (2) the AP shell thread is blocked in the kernel, not
spinning in userspace; (3) the gfx coproc loops in a tight region and g.hw.census() deltas show one SGX register
(or a small set) read repeatedly with no forward progress -- that register is the missing model behaviour.
Refutation: if the AP thread instead spins in userspace polling a shared-memory stamp, the census stays static
and the AP PC sample shows a userspace poll loop. Plan: build current shell (r107 in-process gputest), patch into
the saved kb overlay (volumes-kbgpu.overlay), tc with shell + launchd-cache cdhashes, one wasm-core boot with
checkpoints to a local shell snapshot, then probe by snapshot restore only.

## r109: data-protection panic on the local kb overlay -- missing sep-firmware.img4 in Preboot (Muse)
Local boot (wasm core, volumes-kbgpu.overlay from the locally authored kb overlay) panicked at ic 2075469234:
"boot task failure: data-protection - exited due to exit(5)". UART: init_data_protection cannot open
/private/preboot/<BMH>/usr/standalone/firmware/sep-firmware.img4 (errno 2), "rejecting zero-byte firmware",
"auto load failed". Cause: author_volumes.py places the personalized SEP image into Preboot only if
rootfs/sep/sep-firmware.img4 exists at authoring time (tools/author_sepimg4.py output); the local authoring
never created it, so both local overlays lack the file. This is an authoring omission, not a keybag problem
(effaceable INIT found generation 1; Gigalocker init completed). Fix: author_sepimg4.py from the local
sep-firmware.n104.RELEASE.im4p, re-author the kb overlay (author_volumes -> author_effaceable, reusing the
existing runs/bag1.key so runs/systembag.kb stays valid -> author_launchd_cache), re-swap the current shell
with ksh_into_overlay. Prediction: data-protection passes, boot reaches krnl11# at ~4.05e9 as in r100/g10.

## r109 result: krnl11# reached on the re-authored local overlay
Boot (wasm core, GFX_MBOX=1, volumes-kbgpu.overlay with the re-authored kb base): data-protection passes;
the shell prompt appears at ic 4045469234 -- the same icount as g8/g10, so the local overlay chain is
equivalent to the saved one. Local shell snapshot: runs/ckpt/m13.shell.snap (via m12 checkpoints + resume
after a host restart killed the first attempt at ~3e9). Next: the r108 probe from that snapshot.

## r108 result: hang reproduced; the wait is NOT a firmware round trip
Probe from runs/ckpt/m13.shell.snap (restore, `gputest`, 6e8 insns): UART shows "gt: dev" and nothing after --
hang reproduced. But the firmware side is completely quiet: gfx pc constant 0xffffff8000030b50 (WFI), gfx icount
+1 per 2e7 AP insns (wake checks only), AGX census delta ZERO registers, mailbox a2i 9->9 / i2a 8->8 (no new
messages). The AP stays 'ready' with idleSkip frozen: runnable work exists the whole time, pcs sample across
kernel and userspace (dyld-cache range). So MTLCreateSystemDefaultDevice waits on the AP side only; no
submission ever reaches the firmware. r108's firmware-poll hypothesis is REFUTED. Next: PC histogram + backtrace
of the spinning thread, plus AP-side gfx device log deltas, to name the exact wait (probe2, r110).

## r110: name the AP-side wait inside MTLCreateSystemDefaultDevice
Hypothesis: the gputest thread spins in a bounded set of userspace/kernel pcs (a poll or retry loop), because the
AP never idles and nothing reaches the firmware. Prediction: a PC histogram over tiny slices concentrates on a
few addresses; the backtrace at the hottest pc names the waiting function (AGX driver user-client call, IOKit
wait, or a shared-page poll), and the AP-side gfx device log shows what was poked last before the loop.

## r111: is the busy work gputest's, or background noise?
Probe2 evidence: no tight spin -- top kernel pcs are bzero (0x...995caa0, dc zva loop) and memcmp
(0x...81c1c40, NEON loop), each <0.5% of samples, plus steady NVMe command traffic and one repeating userspace
pc (0x1de5d3144, lr 0x1de5d3130). Hypothesis: either MTLCreateSystemDefaultDevice retries an init sequence that
allocates/zeroes/compares buffers per attempt, or the gputest thread is simply blocked and the busy work is an
unrelated respawning daemon. Prediction: a paired histogram (idle shell vs gputest hang, same snapshot) separates
the two -- gputest-specific pcs appear only in the second; a repeating userspace pc there yields its backtrace.

## r112: breakpoint the hot decoder loop
Paired histograms (r111) separated the signal: idle shell = userspace idle loops only; gputest hang = one
kernel function family at 0x...953e50c-540 / 0x...953f5a4-5b0 taking ~14% of all samples. Disassembly: a Huffman
table builder (953f5xx) + a bitstream/FSE decoder state machine (953e4xx) -- an in-kernel decompressor
(LZFSE-family) running without progress, with bzero/memcmp support and steady NVMe reads. Hypothesis: device
creation makes the kernel decompress something (file-backed or a driver blob) and retries forever because the
input or its expected result never matches our environment. Prediction: breakpointing the decode loop shows
repeated hits with near-identical arguments and a caller chain through the subsystem that owns the loop.

## r113: decoder progress test + stream identification
The input stream is a VALID zlib stream: dumped from guest memory at the loop, host zlib decompresses it
cleanly to exactly 65536 bytes of ARM64 code (one 64 KiB chunk of a compressed file; the byte pattern
78 5e b4 7c... occurs exactly once in the base container, at 0x1a64f786d). So the kernel inflate fixed-point
(r112) is not corrupt input. Test: catch the decoder state twice, 2e8 insns apart, and diff every field plus
the output buffer fill -- if nothing moves, it is a true fixed point inside one inflate call.

## r114: core-divergence test (JS interpreter vs wasm core)
Prediction: if the decoder stall is a wasm-core instruction/memory-semantics divergence, the JS interpreter
will progress the same gputest run past the chunk (UART advances or decoder counters jump); if both cores
stall identically, the cause is shared (machine model / kernel caller behaviour), not a core bug.

## r113 result: NOT a fixed point, but pathologically slow / repetitive decode
Between catches 2e8 insns apart the decoder state MOVES: +0x20 0x30b08 -> 0x3b680, +0x28 0x390 -> 0x231d0,
output cursor +~38.5 KB, bit-state fields all change -- yet the input cursor (+0x18) sits on the SAME chunk
start and the 26-insn inner cycle (r112) shows the symbol loop making no bit progress for long stretches.
Net: the in-kernel inflate processes the compressed file at a tiny fraction of expected rate and device
creation does not complete in 6e8 insns here (3e9 on the r107 host). Input is valid; the stall is in the
kernel inflate path under emulation, NOT in the GPU model (r108) and NOT corrupt data.

## r114 result: BLOCKED on snapshot format
The JS interpreter cannot restore the wasm-core snapshot (emu.js restore expects its own pages-Map format;
TypeError at build/emu.js:2474). The core-divergence test needs either a snapshot converter or a full JS
boot (0.72 MIPS here -- ~90 min to the shell; not attempted). Named as the next discriminating test.

## r115: interpreter comparison test, run for real (JS emu.js vs wasm core)
r114 was blocked on snapshot format (emu.js cannot restore wasm snapshots), so this runs the
comparison the guaranteed way, racing two routes to a JS shell state: (1) a full JS-interpreter
boot (emu.js, CORE unset; same overlay/tc/GFX_MBOX=1 env as the m13 wasm boot; ~0.72 MIPS here,
~90 min to the shell), restart-resilient with progress markers + periodic JS snapshots; and
(2) in parallel, a wasm->emu snapshot converter assessment (wasm snapshot = whole linear memory
+ device state; emu restore wants a pages Map + architectural regs). Whichever yields a
probe-ready JS shell first wins. Known asymmetry, recorded before the run: emu.js has no second
CPU context (coproc.js:96), so the JS boot runs WITHOUT the GPU firmware coprocessor even with
GFX_MBOX=1 -- acceptable for this question because r108 proved the firmware is idle (WFI, zero
census delta, mailbox frozen) throughout the hang; the stall is entirely AP-side. Hypothesis A
(wasm-core instruction/memory-semantics divergence in the decoder inner loop): the JS probe gets
past "gt: dev" (UART advances: a "device 0x" line or further) within 6e8 insns, and/or decoder
counters sampled 2e8 insns apart progress at a normal inflate rate (chunk completes; input cursor
advances past the chunk start). Hypothesis B (shared machine-model / kernel-caller behaviour):
the JS probe stalls identically -- UART stops at "gt: dev" for 6e8 insns and decoder progress
matches r113's wasm numbers in character (+0x20/+0x28 creep, output cursor +~38.5 KB per 2e8,
input cursor pinned on the same chunk start). Also recorded: JS shell icount (wasm: 4045469234;
a match is evidence the paths agree to the shell, a mismatch quantifies the no-coproc asymmetry)
and the JS core's measured MIPS on this run.

## r115 result: verdict (B) -- shared machine-model/kernel-caller behaviour, NOT a wasm divergence
Converter route: live extraction from the wasm machine worked mechanically (139,835 nonzero DRAM
pages, 78 sysregs, 80 devices aligned by name) but the converted state panics in the JS core
within 2e6 insns ("JOP Hash Mismatch Detected") -- PAC/JOP state does not transfer between cores
(gxfBank and cntvDeadline also have no wasm export). Converter abandoned; the full JS boot ran.
JS boot (emu.js confirmed: no coproc, no wasm exports, no gfxCpu): krnl11# at ic 3275000000
(5e6 slice boundary) in 4037.7 s, 0.811 MIPS; idleSkip 1640542205. Shell ic differs from wasm
(4045469234) -- expected asymmetries: no GPU firmware coprocessor in emu.js, and emu.js has no
setTickDiv so its timer ticks 16x faster per insn than the pack's tpi1/tpd16. Probe (6e8 insns,
0.805 MIPS): UART stops at "gt: dev", exactly as wasm r108; decoder-family pcs 21/300 samples
(7.0%, coarse 2e6 slices; wasm histogram ~14%). Decoder progress, r113-style catches 2.008e8
insns apart (identical x19 both catches, deterministic across a host-restart rerun): +0x20
0x48578 -> 0x48578 (wasm r113: 0x30b08 -> 0x3b680), +0x28 0x32c -> 0x32c (wasm: 0x390 ->
0x231d0), input cursor +0x18 pinned on the same chunk start in both cores, output buffer nonzero
qwords 0 -> 0 (wasm output cursor +~38.5 KB); only +0x8 (0x10000 -> 0x8000) and +0x38 moved.
The JS interpreter stalls in the same decoder, with even less counter progress than the wasm
core. Hypothesis A (wasm semantics divergence) is REFUTED; verdict is (B): the stall is in the
shared machine model / kernel caller behaviour and reproduces under any core. Next step: the
kernel caller/wrapper around the decompressor (who requests the chunk, what it does with a
short/slow result, why the chunk size halves) plus identifying the compressed file by a
live-tree extent walk (block 0x1a64f78 is in no System extent in rootfs/sysrecs.pkl). Local
artifacts: runs/ckpt/js1.shell.snap, runs/jsboot_probe.cjs, runs/probe_js_progress.cjs,
runs/js1-progress.log, runs/js1-progress2.log, runs/convert_snap.cjs (abandoned converter).

## r116: baseline rebuilt from the IPSW; the "inflate stall" is not a hang (Claude, cloud container, 2026-12-10)
Assets rebuilt from scratch in a fresh container with the repo's own tools (kernelcache sha 2bf684f4 exact; rootfs carve sha
3daf5221 = repo r1; sep img4 8,161,067 B; armfw 776,480 B; shell cdhash 25d384f3; launchd-cache cdhash f58dffb1 for both overlays;
krnl11.tc 2 entries; packcheck 3 identical). Wasm core built (rustup target add wasm32-unknown-unknown). Shell reached at
ic 4,045,469,234 (checkpoints.cjs, ~2.5 min wall at ~34 MIPS) -- identical to Muse/g8/g10. gputest from that snapshot stops at "gt: dev"
for 6e8 (baseline reproduced, 25 s per probe).
Findings: (1) the decoder is Apple's inflate called through decmpfs for MANY different compressed daemon binaries, not one file.
The input chunk matched by byte search is /System/Library/PrivateFrameworks/IMCore.framework/imagent.app/imagent (resource
fork, file block 26): the earlier "block 0x1a64f78 is in no System extent" was a unit slip -- offset 0x1a64f786d is block 0x1a64f7,
which IS covered (extent oid 1152921500312155951, a ResourceFork dstream). Other chunks seen: ReportCrash, cfprefsd, logd, a plist.
(2) It is not a hang. Running gputest for 3e10 insns: UART "gt: dev" at ~4.1e9, then at ic 8.2e9 (4.2e9 insns after the command) it
prints "AGX: agxa_trace_event.cpp:88 ... signpost enablement notifications queue is uninitialized", "device 0x0", "gt: no dev" and
the shell prompt returns. The earlier 6e8/3e9 probes simply stopped before the decompress/daemon-launch work finished (~2 min wall).
(3) New frontier: MTLCreateSystemDefaultDevice returns nil, and at ic 10.745e9 the kernel panics "UAT PPL: Invalid microPPL magic
value found in the handoff region. Expected 0x4b1d000000000002, Actual 0x0" (the V7 Q1 panic, now reproduced on the kbgpu config).
The handoff page (PA 0x913004000, kernel global 0xFFFFFFF009B58D20 -> ffffffe81cfa0000) holds the AP PPL's magic at +0 (written by
the init at 0x99795f8-0x9979624) but the validator (0x9979d98-0x9979da8 and 0x9978874-0x9978888) reads [handoff+8], which stays 0.
Hypothesis: +8 is written by the GPU firmware's microPPL once the firmware has progressed past its idle WFI (gfx pc ffffff8000030b50,
icount ~171k, mailbox a2i 9 / i2a 8 never advance), i.e. the firmware bring-up stalls before it initialises its side. Next: why the AGX
kext does not complete firmware start (what message the firmware waits for), not decompression.

## r117: the nil Metal device is a MAC (Sandbox) denial of IOServiceOpen on the AGX accelerator, system-wide (Claude, 2026-12-10)
Userland actually runs: after the shell prompt (ic 4.045e9) launchd keeps booting the full stock daemon set (svc log: xpcproxy execs of
runningboardd, configd, mediaserverd, backboardd, SpringBoard.app/SpringBoard opened at ic ~5.45e9; backboardd and configd respawn). That
boot work (~4e9 insns) is what earlier runs mistook for an inflate hang. IOServiceOpen (IOKit @0x18b33d58c, dyld slide 0x12484000 in this
boot) returns kIOReturnNotPermitted 0xe00002e2 for gputest's AGX open (ic ~7.81e9, ~248k kernel insns per call) and also for a second
client at ic 8.27e9 (type 1, likely backboardd): the denial is not shell-specific (backboardd carries no extra iokit entitlement). Kernel
path (tools: single-step ring, runs/p/stepk.cjs): the error is produced by a mac_error_select-style combiner (0xfffffff0081b17b8 area, called
from 0xfffffff008131810; w24=0xe00002c2 +0x20 = NotPermitted when the MAC result is nonzero), and the call tree contains Sandbox profile
evaluation (0x93e787c bad string, 0x93e7e0c regex, 0x93e7144 platform sandbox, 0x93ea318 collection). Next: capture which hook returns nonzero
(breakpoint the indirect policy call under the combiner) and what operation/filter fails; also check whether Sandbox's platform profile
initialisation succeeded at boot. After that the UAT PPL panic (r116) needs the firmware to write handoff+8.

## r118: Metal device creation FIXED -- the shell lacked com.apple.security.iokit-user-client-class (Claude, 2026-12-10)
Kernel log (bp at the log function 0x8060ac4, arg buffer) printed: "System Policy: ksh deny(1) iokit-open AGXDeviceUserClient / IOSurfaceRootUserClient.
This must be in your com.apple.security.iokit-user-client-class entitlement". Fix: shell/sign_ents.py re-signs krnl11-sh (lld ad-hoc -> ad-hoc with
an embedded XML entitlements blob, special slot 5, linker-signed flag dropped, page hashes recomputed); shell/entitlements.plist lists the AGX/IOSurface/
IOAccel client classes; shell/build.sh runs it before build_tc.py. New shell cdhash 3c59a2ec... (was 25d384f3). Boot on the new pack tags (872be52):
shell at ic 3,970,469,207. gputest from that snapshot: device 0x112012400, queue, cmdbuf, "gt: commit", "gt: wait", status 0x4 (Completed), error 0x0,
"gt: done" at ic 8.57e9; no panic through 1.6e10 (the r116 microPPL panic is gone with the pack fix; the later AGXSecureGart unmap timeout from the speed
thread's notes did not appear in this run). Note: the 50,320-byte shell cap only applies to ksh_into_overlay (saved overlay); fresh author_volumes takes the
signed 50,896-byte binary.

## r119: render encoder stall = two unmodelled AGX hardware handshakes (agx_hw.js); next wall is MTLCompilerService
- `gputest clear` stopped at `gt: encoder` because the GPU firmware busy-waited twice (it polls CNTPCT for a ~1 ms deadline,
  and the emulated timer left the loop running for billions of insns while the AP waited in AGXSecureGart::unmap):
  1. fw va 0xffffff8000022a64..0x22b18: write (state|0x10) to sgx-id +0x1000 (PA 0x204d01000), poll until low 5 bits == state.
     Bit 4 is a request flag the hardware clears when the transition is done. Model: the write stores value & ~0x10.
  2. fw va 0xffffff800000ed84..0xedc4: write 3 to sgx +0x16870 (PA 0x204016870), poll until bit 0 (busy) clears.
     Model: the write stores value & ~1.
  Both are plain hardware semantics in build/agx_hw.js (SgxId.wr, Sgx.wr), not firmware patches.
- Result (c3 shell snapshot, GFX_MBOX=1, 5e7 slices): no secure-unmap panic through ic 2.4e10, the AP stays in userland, the
  firmware returns to its idle WFI (0x30b50). The AP keeps posting 0x83000000000011 on endpoint 0x21 every ~1e8 insns; the firmware
  drains it and sends no reply (no panic either).
- New wall at ic 1.8154e10: `ksh[61] failed assertion errorCode == MTLCompilerErrorNoError at line 883 in
  findOrCreateBackgroundObjectProgramVariant_block_invoke`; ksh aborts and the shell prompt returns. The clear's background-object
  program is built through MTLCompilerService (spawned 3x per gputest, see BACKBOARDD.md); its reply carries an error.
  Next: find why the compiler service fails (its exit status / kernel Sandbox denies / missing AGX compiler plugin).

## r120: buttons-on + GFX_MBOX waitForAccelerator panic (analysis, not fixed)
- Repro: `BUTTONS=1 GFX_MBOX=1 OVERLAY=rootfs/volumes-kb.overlay EXTRA_TC=shell/out/krnl11.tc node runs/p/bpanic.cjs` (5e6 slices):
  panic AGXk agxk_fwc_arm_mapper.cpp:355 waitForAccelerator at ic 1.5001e9, idleSkip 7.78e9. BUTTONS=0 runs on to the shell (3.97e9).
- It is a guest-side deadlock, not a starved JS reply: at the panic no device has a reply in flight (iop/sio/pmp/smc/sep/gfx/gpio all
  pending()==false), the firmware is idle, and READY (i2a ep 0x20 word 0) was delivered in both boots.
- Difference in the ApplePMP traffic (pmp log): passing order = a2i 0x60000100002710, a2i 0x20e00000810001 (cmd 14), a2i 0x20a000006e0022
  (cmd 10, answered 0x20b...). Failing order = cmd 14 first, then 0x6000..., and the cmd 10 never arrives: the thread that powers the
  GPU through PMGR -> pmp (cmd 10) is blocked, the accelerator handle is never set, the 20 s wait expires after an idle skip.
  The model answers neither 0x6000... nor cmd 14 in either boot, so the model's replies are not the difference; the guest order is.
- Tried: making an idle AP stop at WFI and deliver pending pushLater replies at once (devices.js): no effect (nothing pending). Reverted.
- Not found yet: which lock/condition the cmd-10 thread sleeps on. Next step if this matters: stop the failing boot at ~1.49e9, list
  kernel threads' wait events (thread->wait_event) and find the one blocked in ApplePMGR/ApplePMP. The page (no GPU coproc) is unaffected,
  and GFX_MBOX=1 with the buttons model off is stable at the shell, so the buttons stay opt-in until this is resolved.

## r121: backboardd is started by launchd and aborts inside Metal (same wall as gputest clear)
- Earlier probes stopped at 8.8e9; launchd starts backboardd at ic 2.85e10 (c3 shell snapshot lineage, GPU on, 5e7 slices) and respawns it
  every ~4e9 (KeepAlive): 2.85e10, 3.25e10, 3.64e10, 4.04e10, 4.44e10 (tools/spawn_argv.cjs lists every posix_spawn with argv).
- It dies by pthread_kill(SIGABRT) at ic 2.99e10 (tools/proc_stub.cjs, stub 0x1c0b1e32c, needle backboardd), user bt: libsystem_c pthread_kill <-
  Metal 0x982e0 <- AGXMetalA13 0x2c582c/0x2c5d14/0x2c5944 <- Metal 0x7d4d0/0x4b2d4/0x4af28/0x4bb78 <- libdispatch. i.e. the same Metal compiler
  failure as gputest clear (r119). Fixing MTLCompilerService is therefore the critical path to SpringBoard. locationd, calaccessd and
  MTLCompilerService also respawn repeatedly (crash loops to be checked).
- IOMFB_FDR_Loader exit(1) is likely benign (display thread's static analysis: --launchd_boot, no dependency edge to backboardd).

## r122: PRFM was decoded as an 8-byte load (core bug); gputest clear now commits and returns
- The firmware 'GFX DATA ABORT pc=0xffffff80000156e8 EC 0x25 far=0 agx_background' was `prfm pstl1keep, [x9]` with x9 = 0. Prefetch is
  a hint and never faults. The core tested size==3 && opc==3 for PRFM, but PRFM is size 11, opc 10 (0xf98.../0xf88... unscaled, register form):
  it ran as a sign-extending 8-byte load into Rt (a register clobber and a spurious fault). Fixed in wasm/src/lib.rs (h_ldst), fast.rs (decode),
  jit.rs (register form falls back to the interpreter) and build/emu.js. All userland and kernel prefetches were clobbering registers before.
  Shell now lands at ic 4,040,469,207 (timing changed).
- `gputest clear` (c4 snapshot, GFX_MBOX=1, 5e6 slices): encoder created at 1.109e10, commit, wait, `status 0x5 error 0x153d05740 gt: done` at 1.3055e10,
  no firmware abort, no panic. Status 5 = MTLCommandBufferStatusError with a non-null NSError (plain gputest without clear still returns status 4,
  error 0). No pixels yet: the firmware path runs, but nothing yet executes the render on the GPU side (offline raster model is not wired to the firmware).
  Next: read the NSError (code/domain), and what the firmware reports for the submitted command (its a2i/i2a traffic and any fault/timeout event).

## r123: why gputest clear ends "Discarded (IOAF code 5)", and the GPU interrupt the firmware waits for (opt-in model)
- gputest now prints the NSError: status 5, MTLCommandBufferErrorDomain code 1, "Discarded (victim of GPU error/recovery) (IOAF code 5)". The AP
  sends three doorbells at commit on ep 0x21 (a2i 0x83000000000010, ...09, ...08), the firmware answers none within the driver's watchdog, the
  driver resets the GPU and discards the buffer.
- What the firmware does after the first doorbell (fw va in brackets): it runs its GPU power-up (request via sgx-id+0x1000 state|0x10, writes
  low byte of sgx-id+0x1401c = 1 [0x21d60], ~250 register accesses), then sleeps in WFI waiting for a GPU interrupt. It unmasks its local
  interrupts 0 and 4 (gfx-asc MASK_CLR +0xa80 bits 0 and 4). Interrupt 0 = GPU status interrupt: the handler [0x20e70/0x28840] reads the 64-bit
  status at sgx+0x10a08; bit 35 (0x800000000) is "power-up complete" (injecting each of bits 2,3,4,5,10,11,17,35 showed only bit 35 moves the
  firmware on; its handler then clears sgx-id+0x1401c and writes 0x800000000 to sgx+0x10a10, a clear register). Interrupt 4 delivered blindly makes
  the firmware crash (RTKit crashlog message on ep 1), so it is a different source.
- Opt-in model (build/agx_hw.js, GFX_IRQ=1 or pack agxHw.irqModel): status bit 35 follows sgx-id+0x1401c bit 0, firmware interrupt 0 is a level
  source (auto-masked on the event read), IRQ line merged with the mailbox line. With it the firmware finishes the whole GPU init and answers the AP
  on ep 0x20 (0x42000000000000), but it then keeps cycling power down/up (sgx-id+0x1000 0x10 / 0x11, 0x1401c) about once per 6e6 AP insns and never
  starts the job, so gputest clear hangs instead of failing. Off by default so main keeps the 'Discarded' failure (backboardd is not wedged).
- Next: why the firmware powers the GPU down again after init (what it reads at sgx+0x10ea0/0x10ec8/0x11300/0x15200/0x17030 before deciding) and which
  sgx register starts a data-master job (S3 in build/AGX-HW.md). Tools: runs/p/{fwtrace,census,mmiolog,hwirq,fwpost}.cjs (working copy).
- r123 addendum: the cycling is the firmware's own doing. Its handler for status bit 35 (fw va 0x13f80..0x14058) reads some GPU counters, power-cycles the
  GPU (sgx-id+0x1000 0x10 then 0x11 via 0x28064 / 0xfb6c) and the power-up routine ends by writing sgx-id+0x1401c low byte = 1 [0x21d6c], which my first
  model took as a new request, so the interrupt re-fired forever. The model now raises the interrupt once per boot (GFX_IRQ_MAX, default 1; pending
  state in SgxId regs 0x1fff0/0x1fff8). Result: firmware idles after the three doorbells, replies 0x42000000000000 twice on ep 0x20, and the command
  buffer still ends status 5 'Discarded (IOAF code 5)' at ic 1.358e10: the job itself is not started. Next: find how the firmware picks up the command (ring
  in shared memory, channel index 0x10/0x09/0x08 from the doorbells), which sgx register starts a data-master job, and the completion interrupt.
  Probe: tools/gfx_bt1000.cjs (fw backtrace at each power-state write).
- r123 addendum 2 (what happens right after the first doorbell, GFX_IRQ=1 GFX_IRQ_MAX=1): the firmware posts a request to the AP: entry type 4, arg
  0xffffffff00000000 into a ring (x21 = fw va 0xffffffa000023680, PA 0x80cff3680, 56-byte entries, head at channel+0x10), sets obj+0x20 = 1 and bumps obj+0x10
  (obj = fw va 0xffffffa0000d0000 = PA 0x80cfb4000), sends two 0x42000000000000 messages on ep 0x20, then busy-waits (loop fw va 0x13c14) for the AP to set obj+0x30
  (the AP's ack; the fw clears it afterwards at 0x13c84). The AP clears obj+0x20 about 1e5 insns later but never sets +0x30: that moment is the kext tearing the
  accelerator down (stop/recovery path, frames 0x9355188 <- 0x9307eb4 <- 0x9307298 <- 0x92e7164, pc 0xfffffff007b07e90 zeroing the freed object).
  So with the interrupt model the firmware reports an error-class request at power-up and the driver resets the GPU at once; without it the same 'Discarded'
  appears 2e9 insns later through the watchdog. Likely cause: a status the firmware checks after its power kick ('GPU is not powered on after power kick!')
  reads wrong in the model. Candidates: sgx 0x10848/0x10908/0x10ea0/0x10ec8/0x11300/0x15200/0x17030, sgx-id 0x14024..0x1402c/0x14050/0x4200.
  Probes: runs/p/fwloop.cjs (fw regs/objects in the wait loop), watch20.cjs (AP pc that clears obj+0x20), dumpobj.cjs; copy to tools/gfx_* when needed.

## r124 — correction: the type-4 request is a normal power-state report; the firmware never gets a job (2026-12-11)
- With `GFX_IRQ=1 GFX_IRQ_MAX=1` from `pre_commit.snap` (probes tools/gfx_mmiouniq.cjs, gfx_fwfirst.cjs, gfx_q2.cjs, gfx_rering.cjs, gfx_a2ibt.cjs):
  AP doorbell 0x10 (ic 11,644,738,505) -> firmware power-up (about 7,000 distinct instructions: sgx init writes 0x10ec0..0x1b330, 0x18030/0x18038 handshake,
  0x10a10 ack) -> ring entry type 4 (a power-state report, fw fn 0x13880-0x13c14, not an error) -> 2 x 0x42 to the AP -> AP sends doorbells 0x09, 0x08
  and acks (obj+0x20 cleared, ack seen) -> firmware leaves its wait loop (0x13c14, polling fn 0x25e78) and idles in WFI at 0x30b50. The earlier note
  "the AP never writes the ack" in r123 addendum 2 was wrong: the ack arrives (about 1.2e7 AP insns after the request); my sampling missed it.
- No job-start register is ever written (all sgx writes are init-style; the full register log is in runs/mmiouniq.out). Re-sending doorbells 0x08/0x09/0x10/0x11
  into the idle firmware costs about 2,100 steps and writes nothing. The fw queue it polls (struct at VA 0xffffffa0000d0000: hdr +0x80, entries +0xc0)
  stays empty. The AP did write a job structure to shared memory at commit (render state around PA 0x80d0e4000, floats 1024.0), so the open question is how
  the firmware is told about it (which ring or doorbell number carries a job).
- The firmware programs the physical timer CNTP (TVAL 0x5dc0 = 1 ms, CTL=1, handler at fw 0x30e08 disables it); our core never fires CNTP (only CNTV exists).
  Tried: alias CNTP to CNTV for the coprocessor context. Result: FIQ storm (the FIQ dispatcher at fw 0x30eb4 -> 0x36ce4 returns without touching the timer,
  so the tick never clears) and the boot stalls. Reverted. Also tried a slower tick rate; counter tpi/tpd is not per context, so changing it broke the AP's timers.
  Next: read the FIQ dispatcher (fw 0x30eb4, 0x36ce4..0x36d80) to see what source it expects, or find the job doorbell from the AP side
  (kext frames 0x92f50a0 <- 0x92f5458 <- 0x92f6788 send 0x10; 0x93128cc / 0x9312760 send 0x09 / 0x08).
- r124 addendum (firmware side of doorbells): the fw mailbox handler fn 0x29d70 decodes type=(msg>>48)&0x3f; type 3 (our 0x83.. doorbells) sets bit (n & 3) in a pending word
  (ldsetal at fw 0x29dfc, n&3==3 is ignored) and wakes the scheduler (0x34608). So 0x10/0x08 -> bit0, 0x09/0x11 -> bit1, 0x0a/0x12 -> bit2; 0x13 is ignored. Injecting each into the
  idle firmware changes nothing, so the woken worker finds its queues empty. The fw does obtain the host init data (the "Unable to grab init data from host" path at 0x25e5c is not taken);
  the init-data copy at fw 0x25d40.. runs before the commit window, so the queue ring addresses must be read from the AP side or from an earlier trace (tools/gfx_fwinit pattern: break at pc 0xffffff8000025d50, x8+424).
- r124 addendum 2: firmware globals: fw va 0xb2660 holds S (0xffffffa003318000); InitData pointer = *(S+424) = 0xffffffa003322280 (tools/gfx_initd.cjs dumps it at idle).
  InitData holds the sgx register init tables (+0x60..+0x1c0), mapping descriptors (+0x1d0.. PA/VA/size triples: sgx-id 0x204d00000, 0x20e100000, 0x204000000, 0x200000000 ...) and +0x390 = 0x5dc0 (the 1 ms tick).
  AP-written descriptors at commit (candidate job submission): PA 0x80cf919c0 {1, 0x0300028c, 0xffffffa0, 2, 1, 1} and PA 0x80d0059c0 {0, 3, 0xffffffa0, 2, 0, 1}; render state PA 0x80d0e4000. Next: walk InitData's runtime pointers to the pipe channel structs and compare their rptr/wptr with these.

## r125 — the firmware DOES receive and consume the job; the stall is after that (2026-12-11)
- Channel table: fw global S = *(fw va 0xb2660) = 0xffffffa003318000 (tools/gfx_sdump.cjs). S+0x00..0xb8 are 12 (state ptr, ring ptr) pairs = 4 pipes x {vtx, frag, comp};
  S+0xc0.. are the device/fw channels (S+0xd0/0xd8 = the power-state request ring, VA 0xffffffa000023500/23680). A state word 0 = rptr, +0x10 = wptr.
  After the commit the pair at S+0x60 (vtx) and S+0x70 (frag) have wptr=1 AND rptr=1: the firmware has already read both entries. They point at the TA and 3D command
  structs (VA 0xffffffa003000000 and 0xffffffa0030028c0; +0 pointers to stamp/barrier objects 0xffffffa000008000 / 0xffffffa00000a860, +0x40 = {2, 0xffffffff}, +0x48 = {0x3d, 0xffffffff}).
  So r124's "queue is empty / no job reaches the firmware" was wrong: the 'empty' queue I looked at (obj VA 0xffffffa0000d0000) is a different object. The job reaches the firmware via the doorbells 0x09/0x08 (bit1/bit0) during its wait loop.
- Unmapped fw MMIO (cp.mmioLog / m.coproc.onMmio, tools/gfx_unm2.cjs): while consuming the commands the firmware writes PA 0x23bc34000 = 1 (twice), reads 0x23b2ec000 (0), and writes a register sequence at 0x204d71000
  (+0x70=5, +0x60=0xc0800080, +0x80=0xea0155, +0x84=0x1000071, +0x78=0x180a151f, +0x2c=0x3c00, +0x30=0, each preceded by a read returning 0). These are InitData mapping entries (+0x278, +0x290, +0x2c0), outside every modelled block,
  so reads return 0 and writes vanish. Candidates for the job start / completion path. No other sgx write follows, and no completion is posted to the AP (event channel untouched), so the next step is to model these three pages
  (what do 0x23bc34000, 0x23b2ec000, 0x204d71000 do on silicon? check the AP's ADT for nodes at these PAs) and see whether the firmware then starts and finishes the job.

## r126 — AP side of the job path, and the fw's timer tick (2026-12-11, thread "Find GPU job doorbell from kernel side")
- AP side (verified on a cold boot of this build, pre-commit snapshot from tools/gfx_precommit.cjs): the three AP->fw doorbells are all sent by one kext function (kernelcache 0xfffffff0097fbff0:
  `ringDoorbell(value, flag)` -> [this+0xb0]->vtbl+0xe8, mailbox value 0x83<<48|n, ep 0x21). 0x10 = power-up kick (frames 0x92f50a0 <- 0x92f5458 <- 0x92f6788); 0x09 and 0x08 are the TA and 3D submissions
  (callers 0x93128cc <- 0x93125f4 <- 0x930264c, and 0x9312760 <- 0x93125f4 <- 0x935ee0c; both under 0x92e59f0). Before each, the AP writes a job struct in shared memory (TA at fw VA 0xffffffa003000000 = PA 0x87b9f4000,
  3D at 0xffffffa0030028c0 = PA 0x87b9f68c0, work descriptors at 0xffffffa00000a8c0, {cmdbuf VA, job VA}) and a ring entry (20 bytes, flag 1) in the per-pipe ring pages. Matches r125: the fw does read both.
  The object at fw VA 0xffffffa0000d0000 (hdr +0x80, 20-byte entries +0xc0, consumer fn 0x25e78) is NOT the job queue: it stays empty by design (r124's "empty queue" was this object).
- fw VA map helpers: tools/gfx_vamap.cjs (list the fw's mapped VA runs, REV=<pa> reverse lookup), tools/gfx_findptr.cjs (who points at a PA through fw VAs), tools/gfx_dumppa.cjs, tools/gfx_dbdiff2.cjs
  (shared-memory diff at each AP doorbell), tools/gfx_pollpa.cjs, tools/gfx_fwmem.cjs + .py (single-step the fw, list its loads/stores with decoded effective addresses), tools/gfx_inject.cjs (inject a doorbell into the idle fw),
  tools/gfx_injbits.cjs (inject each GPU status bit, sgx+0x10a08, into the idle fw after it consumed the job), tools/gfx_afterstart.cjs, tools/gfx_tick.cjs, tools/gfx_irqreg.cjs.
- Injecting each of the 64 status bits (with the job consumed): only bits 2,3,4,5,10,11,17,33 are acknowledged (the fw writes 1 to +0x10a10 and a few zero clears at +0x10a40..0x10ad0, no shared-memory change, also not with
  timer ticks and 3e7 more AP instructions); bit 35 = power-up (r123); every other bit is never cleared by the fw (the interrupt storms). So job completion is not a plain status-bit interrupt.
- The firmware's irq ids (registrations via fw fn 0x3c980, firmware alone): timer = 0x70000 (type 7, num 0; handler fw 0x30e08), mailbox events 0x4000n (type 4), hw 0x10065..0x10068 (type 1, sources 101..104, unmasked via
  +0xa8c bits 5..8). The ASC local event register +0x81c returns (type<<16)|num; dispatcher fw 0x36ce4 (FIQ path with +0xc0c nonzero panics, so the FIQ is not the timer path).
- Found: while idle the fw has CNTP_CTL=1, TVAL=24000 (1 ms) armed permanently, i.e. its scheduler tick. Our core never fires CNTP (r124 tried aliasing it to CNTV as a FIQ: storm). Now modelled the way the fw expects it:
  event type 7 through +0x81c as an ordinary IRQ, one tick per 24000 ticks of guest time, and the fw's clock keeps running while it sits in WFI (build/coproc.js g.timer, build/agx_hw.js AscLocal). Opt-in:
  GFX_TIMER=1 (or pack gfxCoproc.timer). Verified: ticks arrive (465 in 2e9 AP insns), each tick costs ~400 fw insns and touches no shared memory, nothing crashes, default behaviour unchanged.
  NOT sufficient: with ticks the job still never starts/completes (status 5 'Discarded' at 13.36e9). So the missing piece is elsewhere: what the fw waits for after its 0x204d71xxx register sequence (r125).
- Open: (1) which register/event ends the job (look at what the fw polls after 0x204d71030=0: nothing is read, it just idles); (2) a completion needs stamp writes (cmd +0x00/+0x08 stamp objects, +0x40/+0x48 values {2,..}/{0x3d,..}) and an
  event/completion message to the AP. An offline executor (tiler + USC interpreter, build/agx_raster.js, agx_usc.js) still has no front end for these command structs.
- r126 addendum (completion path, what was ruled out, all on the pre-commit snapshot with GFX_IRQ=1 GFX_TIMER=1):
  * fw GPU status ISR: top half fw 0x28840 tests only status bit 35 (bits 34|35 in mode [0xb2d38]==2) and sets an event flag; the worker 0x20e70 reads bits 17,10,11,2,3,4,5 as utilization/power counters
    (accumulating sgx+0x10a08+0xc0/0x90/0xa0/0x30/0x40/0x50/0x60). None of them is job completion.
  * fw event-flag thread (fw 0x29ed0/0x2f500 loop, table at fw va 0x48088, 0x18-byte entries {mask, fn, arg}): flags 0x1/0x2/0x4 -> fn 0x2cedc (pipe doorbell 0x08/0x09/0x0a: calls 0x118f0 state check, 0x28894,
    0x87f8 = the code that consumes the command), 0x1000000/0x2000000 -> 0x2a708 (power-state request state machine), 0x4000000..0x20000000 -> 0x2a89c, 0x40000000 -> 0x2ac18, 0x80000000 -> 0x2d4e0, 0x8000000 -> 0x2d730.
  * hw irq sources 101..104 (type 1) are a second mailbox pair (handlers 0x37ca8/0x37cb4), source 4 is the fault/crashlog source (sends ep 1). Raising each of 0..4,101..104 after the job was consumed changes nothing.
  * Hand-writing stamps (0x3d into obj +0x30/+0x40 of both stamp objects) plus an extra 0x42 message to the AP does not complete the command buffer: the AP only acts on firmware ring entries.
  * Stamp objects (fw VA 0xffffffa000008000 TA, 0xffffffa00000a860 3D) after consumption: +0x30=2, +0x40=2, +0x50=0x500, +0x60/+0x68 = fw VAs of job structs.
  * AP side: the mailbox IRQ goes through the kernel IOInterruptController dispatcher (0xfffffff0092d9620) to the endpoint callback; the completion has to arrive as a firmware ring entry + 0x42 message.
  * The idle firmware reads no GPU register at all (census delta over 2e8 AP insns: only asc +0x81c/+0xc18). So the next event must be pushed to it; the only unmodelled hardware action in the job path is the kick
    (write 1 to PA 0x23bc34000, once per command) plus the 0x204d71xxx register sequence. A model of "GPU runs the command and signals" has to know which interrupt/flag the firmware expects: not found yet.
  New probes: tools/gfx_injirq.cjs (raise each hw irq source), gfx_i2abt.cjs (AP bt at mailbox pop).

## r127 — the firmware dispatches the job internally; nothing it does needs hardware, so the missing piece is the GPU command processor itself (2026-12-11)
- Unmodelled pages are NOT the job kick: PA 0x23bc34000 = 1 / read 0x23b2ec000 / the 0x204d71000 register sequence (+0x70=5, +0x60=0xc0800080, +0x80=0xea0155, +0x84=0x1000071, +0x78=0x180a151f, +0x2c=0x3c00)
  is the power-up block at fw 0xe538..0xe650 (config), repeated once per power-up (tools/gfx_kick.cjs). Nothing else outside the modelled blocks is touched, also with GFX_TIMER=1 (only a new gfx-asc 0xc18 timer write).
- Job path in the firmware (tools/gfx_fwbp.cjs = one-breakpoint stepping inside the live run, tools/gfx_fwafterjob.cjs = single-step trace from the job add to WFI, 8,918 steps):
  the two commands are added to the scheduler's pending masks (fw 0x1d8bc, struct 0x70928 +0x10/+0x18), the priority selector at fw 0x17914..0x17a9c picks them (prio 0: enable 1 & avail 1; prio 1: 2 & 3),
  they are moved into the 56-byte slot table (fw 0x1d418.. entries `base + idx*56`) and the stamp objects get the job pointers (+0x60/+0x68). After that all threads sleep: no register read, no MMIO write, no event to the AP.
  The 4 interrupt sources the firmware leaves unmasked (0, 4, 101-104): 101..104 run a stub handler (log only, 425 steps, no register access); irq 0 only reads sgx+0x10a08 and clears the 0x10a10/0x10a40..0x10ad0 banks.
  Setting the stamp words to 0x3d (barrier value from the commands, +0x48) plus irq 101..104 changes nothing.
- Reading: on silicon the GPU hardware command processor takes over from the stamp/slot structures in shared memory, runs the TA/3D, writes the completion stamps and interrupts the firmware. That unit is not modelled. The fastest honest next step is a minimal
  CP model: poll the slot table / stamp objects, "run" the job, write the completion stamp value the barrier expects and raise the (still unidentified) completion interrupt. Needs: layout of the 56-byte slot table (fw 0x1d418, base = adr at 0x1d454) and
  which fw code consumes a completion (read the thread that logs "DAG: Non Sequential Stamp Updates", fw 0x1d650, and its callers). Rendering real pixels additionally needs the S4-S6 pipeline from build/AGX-HW.md.

## r128 — command-processor stub with a runJob hook (build/agx_cp.js, GFX_CP=1) (2026-12-11)
- `attachCp(m, g, {runJob(job){...}, stampOffs, ringStride, log})`, wired from coproc.js when `GFX_CP=1` (or pack gfxCoproc.cp); `opts.runJob` of attachGfxCoproc is passed through. Per AP slice it polls the 12 pipe channels
  (S = *(fw va 0xb2660); pair i at S+16*i = state ptr, ring ptr; state +0 = firmware rptr, +0x10 = wptr), builds a job for every ring entry the firmware consumed
  `{pipe, kind: 'vtx'|'frag'|'comp', index, entryVA, cmdVA, rd(va,n), wr(va,v,n), wptr}` (fw virtual addresses 0xffffffa0_xxxxxxxx; rd/wr translate through the firmware's page tables),
  calls runJob(job) (return true if it executed), then `complete()` writes the value at cmd+0x48 into the stamp object at *(cmd+0) offsets +0x30/+0x40 (GFX_CP_OFFS overrides) and kicks the firmware.
- Result on gputest clear (pre_commit.snap, GFX_CP=1 GFX_TIMER=1 GFX_IRQ=1 GFX_IRQ_MAX=1): both jobs detected (vtx + frag), stamps written, firmware stays in WFI, command buffer still ends status 5 at ic 1.3578e10. So the
  stamp write is NOT the completion the firmware waits for; the completion path (what the real GPU writes/raises) is still unknown. The hook interface is stable: pixel work can plug in via runJob regardless; the completion half needs the next RE step
  (read what the thread that owns the slot table at fw 0x1d418 polls; tools/gfx_fwbp.cjs breakpoints inside the live run).

## r129 (pixel side): job decode groundwork
- UAT walk verified on pre_commit.snap: TTBAT at PA 0x913000000 (qword per context, ttbr|1); 3 levels of 16 KB tables (L0 bits 36-46, L1 25-35, L2 14-24), PTE addr bits 14-49. User ctx ttbr 0x868760000 maps GPU VA 0x1500298000 -> PA 0x87ba50000 (render target, still zero at doorbell). Context-1 ttbr 0x912004000 is not the user ctx.
- gputest clear is a 64x64 texture, clear color (0,0.5,1,1). The 3D job struct (fw va 0xffffffa003070000) holds RT VA at +0x38, 0x40/0x40 at +0xb0, qword 0xffff8002 at +0x80. UNVERIFIED that +0x80 is the clear color; no 0x3f000000 float exists in the shared fw region at doorbell time (scanned 0xffffffa003000000-0xffffffa003400000).
- With the r128 hook, vtx job cmdVA=0xffffffa003000000 (inner +0x18 -> 0xffffffa0030000a0), frag cmdVA=0xffffffa0030028c0 (inner +0x18 -> 0xffffffa003002960, +0x60 -> job 0xffffffa003070009).
- (My agx_job.js scaffold was dropped: main already has the real agx_job.js/agx_draw.js from r138-r140.) Tools: gfx_jobdump, gfx_uat, gfx_gpuva, gfx_pa, gfx_scanf, gfx_runjob.
## r129 — how a GPU completion reaches the firmware's scheduler (static), status-bank model + probe (2026-12-12)
- Configuration: no boot. Static disassembly of armfw_g12p.bin (776,480 B, from the user's attached armfw_g12p.im4p via tools/place_assets.py) and the
  kernelcache (sha256 2bf684f4…f246, exact). The rootfs DMG (018-61920-016.dmg) and the SEP im4p were not available, so nothing here was run in a boot.
- Hypothesis (one): job completion is a GPU interrupt-status event with a non-zero sub-status mask. r126's injection (tools/gfx_injbits.cjs) set the main
  status bit only, so the scheduler had no finished slot to act on.
- Facts (fw VAs, each read from the disassembly):
  * Interrupt 0 of the firmware (ASC event (1<<16)|0, irq id 0x10000) is registered at fw 0x2857c (irq controller object 0x54660, vtbl+0x38) with handler
    **fw 0x28808**, not 0x28840. 0x28808 sets bit 31 of event word 0xb2770, wakes, masks irq 0x10000, then falls into the bit-34/35 power check (0x28840).
    r126's "top half tests only status bit 35" missed the first part.
  * Event word 0xb2770 is served by the loop at fw 0x2d45c (table fw 0x48178, 8 entries): bit 31 -> 0x2d4e0, bits 26/27 -> 0x2d730 (post-recovery),
    28..30 -> 0x2dd6c, bits 0 and 3 -> 0x2ddb4 -> 0xb934 -> scheduler. The doorbell path (0x2cedc -> 0x87f8) sets bit 0 (fw 0xa69c); many places set bit 3.
  * fw 0x2d4e0 calls 0x20e70: status = sgx+0x10a08 & mask(0xb3358) (the same mask goes to sgx+0x10a00 at fw 0x28b00: 0xa_0002_0c3c, 0xe_… in mode 2);
    for status bits 17/10/11/2/3/4/5 it ORs the 32-bit sub-status registers sgx+0x10ac8/0x10a98/0x10aa8/0x10a38/0x10a48/0x10a58/0x10a68 into the
    pending block at 0xb2798 (+8..+0x20). Unless bit 35 (34|35 in mode 2) is set, it writes every value back to its acknowledge register (main +0x10a10,
    each sub at its status +8), re-enables irq 0x10000 and, if pending & 0x20c04 (bits 2/10/11/17), runs the scheduler fw 0x174b0 (skipped while
    [0x68360] != 0); pending & 0x38 (bits 3/4/5) -> 0xb934. So r126's "bits 17,10,11,2..5 are utilization/power counters" is wrong: they are the event
    banks that feed the scheduler.
  * The scheduler turns a sub-status into a slot index (fw 0x177dc..0x17808: mask & enabled, rbit/clz). It also posts software events into the same block
    itself (bit 10 +0xc at 0x1a490/0x1a72c/0x1a7a0, bit 2 +0x14 at 0x1a53c).
  * fw 0x174b0 interprets a micro-sequence: op = word & 0x3f (1..0x29), jump table at fw 0x454e4 (16-bit, base 0x17cc8). Op 0x17 -> 0x1acdc = stamp
    retire (calls 0x1b008 kind 0); ops 7/8/9 read an 8/32/64-bit GPU register at [0x68010] + (word >> 12) into one of two scratch slots (bit 11);
    op 0xe stores a 64-bit value; op 0x18 takes a timestamp. Retire 0x1b008 writes the stamp via 0x1df3c and counts at fw 0xb3390 (32-bit).
  * AP message type 4 (0x84<<48) sets bit 31 of the other event word 0xb2740 (fw 0x29d94); the kext sends it from the AGXSecureGart unmap path
    (kernel 0xfffffff00933608c, string "AGXSecureGart::unmap Timed out waiting for FW…"). Not the completion path.
- Change: build/agx_hw.js models the status banks as hardware registers (opt-in with GFX_IRQ=1 as before): `hw.postStatus(bit, subMask)` sets the main
  bit and the sub-status, writes to +0x10a10 and to each sub-status+8 are write-1-to-clear, bit 35 is unchanged. Default behaviour with nothing posted is
  identical. Test: tools/agx_status_test.cjs (11 checks, all pass, no Apple files needed).
- Not verified (needs the rootfs and runs/pre_commit.snap): which bit/mask a finished TA or 3D job raises. Next: `node tools/gfx_injsub.cjs
  runs/pre_commit.snap <ic after the job is consumed>`; it posts bits 2/10/11/17/3/4/5 × masks 1/2/4/8 and reports the retire counter (fw 0xb3390), the
  r126 stamp objects, fw MMIO writes, fw->AP messages and new UART. A case that moves the retire counter and ends the command buffer without 'Discarded'
  identifies the completion event; agx_cp.js complete() should then call hw.postStatus with it instead of writing stamps by hand (r128).
- r129 addendum (live check without the rootfs, GFX_MBOX=1 GFX_IRQ=1 GFX_TIMER=1, wasm core, no SEP im4p, no rootfs image): the kernel boots, RTBuddy(GFX)
  resumes and the firmware idles in WFI (fw 0x30b50) from ic ~1.55e9; the kernel then sits at "Still waiting for root device" and AGXAccelerator never
  starts (one uninterrupted run to 2.5e9 instead hit the 20 s waitForAccelerator panic). In that state the firmware still has its interrupt 0 masked
  (gfx-asc mask word 0 = 0xffffffff; it unmasks only in the power-up after the first command doorbell, r123), so hw.postStatus(17, 1) wakes nothing
  (0 GPU steps, no MMIO). So no part of the completion path can be exercised live without the rootfs; tools/gfx_injsub.cjs on pre_commit.snap stays the test.

r129 addendum 2 (local run kit). `tools/local_gpu_run.sh <IPSW>` runs Appendix A end to end on a machine that has the IPSW
(place assets, Wasm build, SEP img4, ksh/kb overlays, keybag, trust cache, boot to krnl11#, `gputest clear` to gt: commit,
then `tools/gfx_injsub.cjs`) and writes runs/local/REPORT.txt (text only, home path redacted). gfx_injsub.cjs now takes
`+N` (N instructions past the snapshot) and runs a baseline case with nothing posted before the bit x mask cases.
Verified here: script syntax; environment, venv and missing-asset stages; gfx_injsub `+5e7` baseline + bit 17 mask 1 on
runs/k1e9.snap (no rootfs, so no GPU activity, as in addendum 1). Not verified here: every stage from asset placement on,
because this host has no rootfs DMG or SEP image.

## r130: the GPU completion probe on the website; the site's shell gets gputest; probe fix
- Bug (found while porting): tools/gfx_injsub.cjs read GPU-side virtual addresses through the coprocessor's va2pa
  export from the AP context. That disturbed the AP: from the first case on, the AP trapped at 0xfffffff008800490
  (insn 0). Reads now happen inside m.runCoproc. Rows printed by the r129 version are not evidence.
- build/gpu_probe.js: the probe as one async routine, used by tools/gfx_injsub.cjs (Node) and by the page's backdoor
  command `gpuprobe [+delta] [aprun]` (embedded by build_site.mjs). From the krnl11# shell it types `gputest clear`,
  runs to "gt: commit", +delta (3e8), snapshots (structuredClone both ways: restore() reuses the objects it is given),
  then a baseline and bits 2,10,11,17,3,4,5 x masks 1,2,4,8, 2e8 instructions each. agx_hw.js gained
  hw.setIrqModel(on): the page has no GFX_IRQ env, so the probe switches the irq model (and the ASC timer) on for
  its own cases only and off again at the end. `gpureport` saves the text as fakedevice-gpu-report.txt.
- The page's volumes patch (build/volumes.fdop, 2026-12-09) carried the pre-gputest shell (50320 B, cdhash ae99d7e8).
  tools/fdop_swap_ksh.py puts the current shell (51040 B, cdhash 5a4bb087) into it without the IPSW image: both copies
  (System 0x40be, Data 0x40cc; 13 blocks allocated = 53248 B) become literal blocks, and both inode dstreams (in
  nodes 0x48b2 and 0x1c6c3, edited in place by the authoring tools, so the patch holds only their changed bytes) get
  size 51040 with the node checksum updated from the stored one by the changed words alone (Fletcher-64 sums are
  linear per word; self-tested on 8 patch blocks whose checksum verifies). fdop_ksh_cdhash.py: both copies OK.
- Verified here: verify_site.mjs 20/20 on the page (incl. `gpuprobe` listed and stopping with its reason without an
  IPSW boot); the probe on runs/k1e9.snap (baseline + 2 cases, AP stays ready). NOT verified here: an IPSW boot in the
  page with the new patch (APFS accepting the edited nodes, krnl11# with gputest), since this host has no IPSW.
  Note: verify_site.mjs's kernelcache-only boot section already fails on main (the page no longer boots a bare
  kernelcache from the Boot button in the headless stub: icount stays 0); unchanged by r130.

## r131: first browser run of the GPU probe (user's machine) and probe v2 (Claude, 2026-12-12)
- Configuration (from the report header): live site after r130, Firefox 162 on Windows, fast (Wasm) engine, IPSW disk + GPU firmware + SEP
  from the user's own IPSW, real ASC mailbox, irq model and ASC timer on for the probe cases only. Shell reached; `gputest clear` printed
  gt: dev / queue / cmdbuf / texture / rpd / ca / tex set / clr done / encoder / commit at ic 11,317,652,717, then "gt: wait" within +3e8
  (probe base ic 11,623,422,488, AP ready). Probe wall time 444 s. 29 cases of 2e8 AP instructions.
- Result: in every case the retire counter (fw 0xb3390) stayed 0, both stamp objects stayed +0x30/+0x40 = 2/2, the posted status was
  acknowledged (status left 0) and the AP stayed ready. So none of bits 2,10,11,17,3,4,5 x sub-status masks 1,2,4,8 completes the
  gputest job by itself (hypothesis of r129, for these masks: not supported).
- fw MMIO writes: baseline 344, 27 cases 285, bit 4 mask 2 286, bit 4 mask 4 691; the first six writes are the same in every case.
  Only bit 4 mask 4 printed AP UART text (tail: an 8-byte-per-line memory dump whose bytes spell "com.apple.ResourceFork"); the head was
  cut by the v1 log (last 200 chars). bits 3/4/5 go to fw 0xb934 (r129), a state machine on mode w0 = 0..3 (power path, not the scheduler).
  Not understood yet: why the first baseline wrote 344 and later cases 285 (repeatability), and what the AP printed.
- Probe bug found: v1's "fw->AP msgs" counted the stand-in mailbox block, which the real mailbox (coproc.js wireMailbox) shadows in the
  firmware's address map, so the 0s in that column carry no information.
- v2 (build/gpu_probe.js, coproc.js st.pushed/nPushed): counts both directions on the real mailbox (messages during gputest, after the
  commit, per case, with values), prints the scheduler state (pending block fw 0xb2798 +0..+0x20, skip flag 0x68360, status mask 0xb3358,
  retire) at the base and after each case, gives up to 3000 chars of new UART, summarises MMIO writes per address against the first baseline,
  and runs the baseline again at the end. Default cases: bit 4 x 1,2,4,8 and bits 2,10,11,17 x 0x10,0x20,0x40,0x80 (masks above 8 are
  untested). Checked: runs on runs/k1e9.snap (no rootfs, so no GPU activity), verify_site 20/20, agx_status_test all passed.
- r131 addendum (panic in run 1): the user's page showed "Kernel panic: panic(cpu 0 caller 0xfffffff0081c5ea0): [data.kalloc.4096]: element
  modified after free (off:0, val:0xf3235bdc2ffde37b, sz:4096, ptr:0xffffffe4cd38b000, …)". Reading (not yet proven): it came from the
  bit 4 mask 4 case, the only case with any AP UART output (its 8-byte-per-line dump fits the zone panic's element dump), right after the
  firmware's extra writes on the fw 0xb934 power path. Before the probe the UART showed only gputest output and "gt: wait". So an injected
  event made the firmware write into a 4 KB kernel buffer the AP had already freed. The probe restores the base before each case and at the
  end, so the running system had not panicked; the page's panic banner is sticky and kept the text. Changes: gpu_probe.js labels a case whose
  UART shows "panic(" (PANIC line, panic text kept in the case's UART excerpt) and ends that case early; the page clears a panic that first
  appeared during gpuprobe and says so in the backdoor. Checked with an injected fake panic line on runs/k1e9.snap. Run 2 will show which
  case panics, with the firmware's mailbox traffic in that case.

## r133: TEMPORARY GPU shortcut, jobs finished by the emulator, NOT GPU-drawn (Claude, 2026-12-13)
- Why: probe runs 1-2 (r131/r132) found no hardware signal that makes the firmware retire a GPU job. The owner chose (2026-12-12)
  a temporary, labelled shortcut so backboardd/SpringBoard can get past their GPU waits while the real command processor is missing.
  Nothing produced by this path is GPU-drawn. With the switch off the emulator behaves exactly as before (real-GPU path intact).
- Decoded completion path (static, this kernelcache + armfw_g12p):
  - Kernel: AGXFirmware::drainFirmwareEventRing (0xfffffff009324fe4) reads a firmware-to-AP ring: state at [this+1144] (+0 AP read,
    +16 fw write, wrap 0xff), 56-byte entries at [this+1176], +0 = type 0..9 (jump table 0xfffffff009325444). Type 1 (Flag) calls
    0xfffffff009312b88 with a 128-bit mask at entry+4/+12; each set bit signals event slot N (0xfffffff0092ddc20), then 0x92de36c
    compares each stamp with its expected value.
  - Firmware: completion F at 0xffffff800000c698 walks a context list (head +0, tail +8, force +16). A context is done when
    [ctx+12]==[ctx+8], forced, or a counter at +20/+24/+28 reaches +16. Done: unlink (next +148, back +156), clear +144, then for
    three groups (mask/records at +36/+40, +72/+76, +108/+112, up to 4 records {+0 stamp ptr, +16 value, +20 slot}) write value to
    the stamp, set the slot bit, clear record and mask; post a type 1 entry (0xcb40) and send 0x42000000000000 on ep 0x20.
    Contexts are queued by the insert function 0xffffff800000cc88 (list x0, ctx x1; sets +144 = 1). F's callers (0x8100, 0xdd70,
    0x162d4) are the per-pipe "job done" paths that the missing GPU would trigger.
- Shortcut (build/agx_shortcut.js; coproc.js hook; page checkbox "GPU shortcut", on by default; GFX_SHORTCUT=1 in node):
  a debug breakpoint on the firmware's insert function records each queued context. Once the firmware sits in WFI and the AP has run
  3e6 instructions since the last insert, the emulator does F's work itself for every queued context (stamps, unlink, one type 1
  event, mailbox 0x42 on ep 0x20) and logs "gpu shortcut: finished N GPU job(s) without running them (NOT GPU-drawn)".
  No kernel code or kernel data structure is patched; the writes are the ones the firmware itself makes on completion. Not done:
  the firmware's own per-pipe counters/ring bookkeeping (F's callers), so later jobs may stall; the run report will show it.
  Backdoor `gpushortcut` saves fakedevice-shortcut-report.txt (counters, history, serial tail).
- Checked here: tools/agx_shortcut_test.cjs 8/8 (stamps, cleared records/masks, unlink, event mask 0x8/0x100/0/0x2, write index,
  mailbox 0x42 ep 0x20, counters, idempotent); verify_site.mjs 20 passed; breakpoint step-over on the real firmware from
  runs/k1e9.snap (12 hits, firmware stays running, wfi). NOT checked here: a real job reaching the insert function. This host has
  no rootfs, so k1e9.snap panics with "waitForAccelerator timed out" with the switch on or off (same as the SC=0 run).
- Still missing for a visible screen: nothing draws pixels (no command processor), and the display's swap registers are not mapped
  to the page screen.

## r134: back to the real GPU path; `gpucapture` saves what gputest sends the GPU (Claude, 2026-12-13)
- Owner (2026-12-13): SpringBoard must be drawn by the GPU, not the r133 shortcut. The shortcut stays as a page switch; the owner was
  told to untick it. Plan: (1) capture the TA/3D job of `gputest clear` from a real IPSW boot, (2) write the command-stream front end
  that turns it into build/agx_raster.js / agx_usc.js calls (S4-S6 of AGX-HW.md), (3) draw the clear colour, (4) the completion the
  hardware would raise, (5) display swap registers -> page screen.
- build/gpu_capture.js (page backdoor `gpucapture`, saves fakedevice-gpu-capture.txt; read back with tools/gpu_capture_read.py):
  from krnl11# types `gputest clear`, runs to "gt: commit", watches the 12 pipe channels until the TA and 3D ring entries are consumed,
  then dumps read-only: coprocessor TTBR0/TTBR1/TCR/SCTLR/MAIR, S and every channel's state and ring, each consumed command struct,
  the r126 job structures and stamp objects, two levels of pointers into the shared region (0xffffffa0...; the firmware's own code
  and data are not followed), and GPU user-context addresses found there, translated through every candidate page-table root
  (16 KB granule, 39/40/48-bit; the firmware's TTBR1 tree is excluded as a root) and dumped 16 KB per page, up to 3 roots, 6 MB cap.
  Nothing is written to guest memory.
- Checked here (runs/k1e9.snap + 2.5e9, no rootfs, so S = 0 and the shared region is unmapped): the page-table walker matches the
  core's own walk of the firmware tables (TTBR1 0x912004000, TCR 0x40198080 = 39-bit, 16 KB) at 4/4 addresses; without the TTBR1-tree
  exclusion an L3 table of the firmware posed as a root (43/50 false hits), now excluded; block dump/readback round-trips;
  verify_site 20/20. NOT checked: a capture with a real job (needs the owner's IPSW run).

## r135: first gpucapture (owner's browser run) and capture v2 (Claude, 2026-12-13)
- Configuration: live site at r134 (9b1d123), Firefox 162 / Windows, Wasm engine, IPSW disk + GPU firmware + SEP from the owner's
  IPSW, GPU shortcut ticked (left on). gputest clear: commit at ic 16,771,292,576; then "status 0x5 ... Discarded (victim of GPU
  error/recovery) (IOAF code 5)", "gt: done". Capture time 297 s, 60 blocks, 140 KB.
- Ring entry layout (24 bytes, seen in every channel): +0 u32 kind (0 TA, 1 3D), +4 u64 command VA, +12 u32 sequence, +16 u32 (0..3),
  +20 u32 valid 1. Pipe 0 rings held TA 0xffffffa003000000 / 3D 0xffffffa0030028c0 (seq 2,3 / 2,4: earlier work); gputest's job
  went to pipe 2: TA 0xffffffa003005180 (consumed at ic 16,771,295,100) and 3D 0xffffffa003360000 (already consumed when "gt: commit"
  reached the UART). The 3D command was not dumped: v1 took the channel baseline at "gt: commit" instead of before typing.
- The TA command is sparse: +0/+8 stamp objects (0xffffffa00000d0c0, 0xffffffa00000d120), +0x18 -> cmd+0xa0, +0x28 = 4, +0x40/+0x48
  barrier 0x3d, +0x98 -> 0xffffffa003328080. Stamp object +0x60/+0x68 -> job structures 0xffffffa003250040 and 0xffffffa003010c00.
  Job pages 0xffffffa003010000 (0x600-byte records) and 0xffffffa003070000 (0x900-byte records) hold the real state: GPU virtual
  addresses 0x15_000f0000, 0x15_00358000, 0x15_006382a0, ... (kernel-allocated GPU buffers), floats (0x3f800000 = 1.0).
- GPU addresses could not be translated: none of the structures holds the user context's page-table root. v2 (this change):
  baseline before typing; dumps the command of every filled ring entry; switches the GPU shortcut off during the capture and back on
  after; searches DRAM 0x800000000-0x940000000 for words pointing at the firmware's root table (the GPU context table holds
  {TTBR0, TTBR1} per context, the firmware's own entry carrying TTBR1 0x912004000) and offers the words around each hit as roots.
  Checked on runs/k1e9.snap (+2.5e9): search 2 s, 7 hits (no GPU user contexts exist there), walker self-check 4/4, verify_site 20/20.

## r136: second gpucapture (capture v2) and capture v3 (Claude, 2026-12-13)
- Configuration: live site at r135 (51f1fd4), same browser and IPSW files; shortcut switched off by the capture. gputest clear: commit at
  ic 18,115,186,836, "gt: wait". Capture 215 s, 66 blocks, 220 KB.
- This time the 3D command was dumped: pipe 2 frag 0xffffffa003360000, stamps 0xffffffa0000f8000/f8060, stamp +0x60/+0x68 ->
  0xffffffa003198080 and 0xffffffa003071200 (0x900-byte 3D record). The record names GPU buffers 0x15_00298000, 0x15_000c8000,
  0x15_001d0000, 0x15_00160000, 0x15_00000500, the values 64/64 (+0x2b0, gputest's 64x64 texture) and 1024.0 floats.
- Context-table search: 12 DRAM words point at the firmware root 0x912004000; the last, 0x913000008 (in the firmware carveout, next to
  its page tables, offset 8 = TTBR1 of context 0 in a {TTBR0, TTBR1} table), was not dumped because v2 dumped only the first 8 hits.
- v3: carveout hits first, up to 16 dumped; two rounds of GPU-side pointer chasing through the chosen root(s) (control streams ->
  shaders, descriptors, render target); size cap 12 MB. Checked: k1e9 run unchanged, verify_site 20/20.

## r137: third gpucapture (capture v3) and capture v4 (Claude, 2026-12-13)
- Configuration: live site at r136 (b58983d), Firefox 162 / Windows, Wasm engine, owner's IPSW disk + GPU firmware + SEP; shortcut
  switched off by the capture. gputest clear: commit at ic 12,357,580,804; pipe 2 frag cmd 0xffffffa0030028c0 consumed at ic
  12,358,491,439, vtx cmd 0xffffffa003000000 at ic 12,358,504,119; "gt: wait". Capture 706 s, 78 blocks, 454 KB.
- GPU context table confirmed at PA 0x913000000, 16-byte {TTBR0, TTBR1} entries, ASID in bits 63:48: ctx0 {0x80cf30001,
  0x912004001}, ctx1 {0x000100086b238001, 0x0001000912004001}. ctx1's root 0x86b238000 (same 16 KB, 3-level format as the firmware's)
  resolves 49 of the 67 GPU addresses found in the firmware's records; 11 GPU pages saved.
- 3D record 0xffffffa003070000: +0x1b0 = 0x11_00000000 (also TA record 0xffffffa003010000 +0xc8): the shader heap (USC base). It
  decodes cleanly with build/agx_isa.js (new tools/gpu_capture_shaders.cjs): allocations of {u64 size, code at +0x40}:
  +0x000 vertex shader (st_var x5), +0x180 small store stub, +0x200 background program `mov r0,u6; mov r1,u7; st_tile u8norm` with
  a preamble at +0x280 converting u2..u5 (the clear colour as 32-bit floats) to halves in u6/u7, +0x2c0 load program (smpf texture
  -> st_tile), +0x380 end-of-tile program (imgwblk ts0, u8norm), +0x400 and +0x1540 larger compute programs. The instruction AGX2.xml
  does not know (`<unknown 8 1>`, bytes 88 00) ends every program: the stop instruction.
- Of the other saved pages, 8 are all zero (render target 64x64 BGRA8 = one 16 KB page, tiler/TVB buffers: written by the GPU, which
  never ran) and 0x15_00000000 / 0x15_00068000 hold packed structures. The GPU addresses inside them are not plain u64 pointers
  (e.g. 0x0000000150008c00, 0x9000000150008800), so the v3 chase found 0 pages. The clear colour (0, 0.5, 1, 1) is in none of the
  saved pages: its uniform buffer is in a page not saved.
- v4 (this change): walks the whole page table of every context in the context table and saves every mapped non-zero page (device
  pages never read); traces every register read/write the firmware makes on the GPU blocks and mailbox, from before gputest to 4e8
  instructions after the job is taken (`MMIO` lines, polling folded). Checked on runs/k1e9.snap (+2.5e9, no user context there): the
  walk run on the firmware's own tree matches the core's translation (3 addresses), 264 device pages skipped unread; register hooks
  count 66 accesses over 1e9 instructions of firmware start-up; verify_site 20/20; agx_shortcut_test and agx_isa_test pass.
  NOT checked: a capture with a real job (needs the owner's run).

## r138 (2026-12-13): capture 4 read; gputest's clear job run offline through the shader runner: every pixel = the clear colour

Config: the owner's capture 4 (gpucapture v4, live site, gputest clear, shortcut off by the capture). Read locally, not committed.
- Job path: frag command 0xffffffa0030028c0 +0 -> stamp 0xffffffa00000a860, stamp +0x68 -> 3D record 0xffffffa003070000
  (vtx: 0xffffffa003000000 -> stamp 0xffffffa000008000 -> TA record 0xffffffa003010000). ctx1 TTBR0 root 0x86a1e0000 this boot;
  206 mapped pages, 8 non-zero, all saved.
- 3D record: +0x1b0 USC base 0x11_00000000; +0x88 = 0x00050044 -> background pipeline at USC+0x50040; +0x3c4 = 0x00050084 ->
  end-of-tile pipeline at USC+0x50080; +0x640 = 0x00050004 -> load pipeline USC+0x50000; +0xb0/+0xb4 = 64/64;
  +0x4c and +0x3e0 = 0x00040004 (read as 4x4 tiles of 16 px: unverified).
- USC control words (8 bytes, G13 cmdbuf.xml start/size/address bits, G12 tags): 0x03 uniform (start half 8..15, size halves 20..25,
  address (v>>26)<<2), 0x17 texture, 0x13 sampler, 0x1f shader (offset in bits 32..63, bit 0 a flag), then 0x01 preshader (offset in
  bits 48..63) or 0x00 none. Background: uniforms halves 4..11 from 0x15_000a8038 = floats (0, 0.5, 1, 1) = gputest's clear colour,
  shader +0x240, preshader +0x280. End of tile: texture descriptor 0x15_000a8048, uniform halves 4..7 = 0, shader +0x3c0.
- G12 texture descriptor (G13 'Texture' does not fit: width 15874): word0 width-1 at bits 23..36, height-1 at bits 37..50
  (64x64), word1 bits 0..35 = address >> 4 -> 0x15_00088000 (render target, one 16 KB page, all zero before the job), word2 ->
  0x15_0008c000 (a page of 0x80 bytes 0xff: compression metadata? unverified). Format bits (low 0x512) not decoded.
- Correction to r137: the end-of-program word is 0x0108 (bytes 08 01), not 88 00; Mesa's G13 stop is 0x0088. All 7 heap
  allocations end in it. build/agx_usc.js now treats it as stop.
- Fix in build/agx_usc.js: the execution mask was "r0l == 0" on every instruction, so the preshader's `fadd r0l, u4, -0` (r0l is a
  plain register in a program without control flow) switched the lane off and its uniform stores never ran. The mask is now kept
  separately and recomputed from r0l only after if/else/while/pop_exec. Also `uniform_store` (AGX2.xml alias of mov) runs as mov,
  and `imgwblk` calls a block-store hook once per group.
- New build/agx_job.js (runFragmentJob): record -> pipelines -> uniforms -> preshader once -> background program per pixel
  (16-lane groups per tile row, st_tile into a tile buffer) -> end-of-tile program per tile (imgwblk writes the tile block into the
  render target, Morton order inside 64x64, byte order BGRA8 from gputest's source since the G12 format bits are not decoded).
  New tools/agx_job_run.cjs runs it on a capture file.
- Result on capture 4: preshader x1, 256 background groups, 16 end-of-tile runs, 16 block stores, 4096 pixels; render target
  0x15_00088000 = ff 80 00 ff (B G R A) for all 4096 pixels = (R 0, G 0.5, B 1, A 1). The pixels come from the captured job's own
  shader programs on the emulated shader core; none of the colour is hard-coded. PASS.
- Not modelled yet: how the firmware starts the hardware on a job (no job registers among the traced GPU blocks; unclaimed MMIO was not
  traced) and how completion is signalled, so this runs offline only. Checks: agx_usc_test (3 new cases), agx_raster_test,
  agx_isa_test 555/555, agx_shortcut_test, agx_status_test pass.
- In the emulator (same change): new build/agx_draw.js, attached by build/coproc.js when opts.gpuDraw (page switch "GPU drawing",
  on by default) or GFX_DRAW=1. On each m.run slice it polls the 4 frag channels (S pairs 1, 4, 7, 10; state +0 = consumed index,
  ring entries 24 bytes, command VA at +4/+8 as agx_cp.js); for each entry the firmware takes it follows command +0 -> stamp +0x68 ->
  3D record, picks the first context in the table at PA 0x913000000 whose TTBR0 tree maps the record's USC base, and runs
  runFragmentJob with GPU memory read and written through that tree. Firmware VAs are walked in JS from the firmware's TTBR1/SCTLR,
  not with krnl_debug_va2pa: smoke run on runs/k1e9.snap showed the debug walk on the not-yet-mapped fw global (early start-up)
  leaves the coprocessor in "trap" (running false); with the JS walk the firmware stays up (wfi) after +1e9, same run time as without
  (14.4 s), and the JS walk equals the core's for 0xffffff80000b2660 -> 0x9100b2660 once it is mapped. Completion still comes from the
  shortcut. Jobs over 2^20 pixels are skipped and logged. Backdoor command `gpudraw` saves fakedevice-draw-report.txt (jobs drawn, the
  last render target's pixel values read back from guest memory, serial log).
- The page now serves agx_isa.js, agx_usc.js, agx_job.js, agx_draw.js through its require shim and Mesa's AGX2.xml through its fs shim
  (build_site.mjs __pageFiles). Checked: the page core decodes `mov r1, u7`-style G12 words and loads agx_draw.js in a vm.
- tools/agx_draw_test.cjs: a made-up machine (firmware tables, pipe ring, command/stamp/record, GPU context and page tables, a
  background + end-of-tile program built with agx_isa.encode, no captured bytes): the entry is drawn once after the "firmware" takes
  it, all 4096 pixels = bf 80 40 ff for (0.25, 0.5, 0.75, 1), in guest memory at the render target. verify_site 20/20.
  NOT checked: a live gputest clear with GPU drawing on (needs the owner's IPSW boot on the site).

## r139: `gputest tri` and `gpucapture tri` (capture tooling for the first triangle)

Configuration: web page (docs/index.html), fast engine, IPSW boot, GPU shortcut and GPU drawing boxes as the user sets them.

Hypothesis: a capture of one compiled-from-source draw call holds everything the emulated GPU needs to draw a triangle (vertex
shader, tiler input, fragment shader with varyings), the way capture 4 held everything for the clear.

- shell/gpu.h: `gputest tri` compiles a Metal library from source on the device (MTLCompilerService), builds a pipeline (vertex `v`,
  fragment `f`, colour attachment BGRA8), and draws 3 vertices (MTLPrimitiveTypeTriangle) over the same 64x64 clear as `gputest clear`.
  Vertices (-.5,-.5) red, (.5,-.5) green, (0,.5) blue, so interpolation is visible. Errors now print code and description (perr).
- shell/out rebuilt: krnl11-sh 51040 bytes (same size, fits its blocks), cdhash d5830a82143d4894dae177521ca2f0a0f809a1f4.
  krnl11.tc rebuilt with 2 entries (new shell + launchd cache f58dffb1c9fb34458172993315c4589c8f097207; build.sh alone made a
  1-entry tc because runs/launchd-cache.cdhash is not in this checkout, so the tc was rebuilt with build_tc.py --cdhash).
- build/volumes.fdop: shell swapped in with tools/fdop_swap_ksh.py; both copies' patch cdhash match the build (fdop_ksh_cdhash OK).
- Page: `gpucapture tri` types `gputest tri` (commit wait raised to 8e10 since compiling comes before commit); plain `gpucapture`
  unchanged. The capture header gets a `command:` line.
- build/gpu_capture.js: a "gt: commit" from an earlier gputest run no longer stops it typing the command (only a commit after the
  latest prompt counts), and the prompt coming back ends the wait (gputest exited early, e.g. compile failure).

Checks: build_site OK, verify_site 20/20, agx_usc/agx_draw/agx_raster/agx_shortcut/agx_status tests pass.
NOT checked: the new shell running on a booted phone (needs the user's IPSW boot), whether MTLCompilerService compiles tri_src,
and what `gputest tri` sends the GPU. That is the user's capture 5.

## r140: vertex (TA) jobs and triangles drawn by the emulated GPU (from capture 5)

Configuration: web page (docs/index.html), fast engine, IPSW boot, "GPU drawing" box on; offline runs of the user's capture 5
(`gpucapture tri`, not committed: guest memory) with tools/agx_job_run.cjs.

Hypothesis: the TA record's VDM control stream, its PPP blocks and the vertex / fragment pipelines hold everything needed to shade
`gputest tri`'s three vertices and draw the triangle in the 3D job, with the job's own compiled shaders.

Found in capture 5 (byte checks, details in build/agx_ta.js header):
- Record +0x04 is the GPU context index (context table at PA 0x913000000): ctx1 = another app's full-screen 900x1792 frame on
  pipe 0, ctx2 = gputest tri on pipe 2. TA record +0x40 tiler buffer = 3D record +0x38, which pairs the two jobs.
- TA record +0x88 = VDM stream (state 0x4000000e with the vertex pipeline, PPP updates, draw 0x61c00600 = triangle list, 3
  vertices, 1 instance, end), +0xc8 = USC base. PPP blocks hold the fragment pipeline and the viewport (32, 32, 32, -32, 0, 1).
- Pipeline shader words: tag 0x2f (vertex) as well as 0x1f, low 6 offset bits are flags; terminator tag 0x01 carries the
  preshader in a 16-bit field inside the shader's 64 KB window (cap 5 clear: +0x28440 / +0x28480).
- Vertex shader: vertex id r5l, instance r6; st_var writes slot 0..3 clip position, 4..7 colour. Run on 3 lanes it gives exactly
  the Metal source's vertices and colours.

Changes:
- build/agx_ta.js (new): parseVdm + runVertexJob (vertex shader per 32-lane batch, viewport, triangles to the 3D job).
- build/agx_usc.js: st_var through a vary hook. build/agx_job.js: parsePipeline fixes above; setupTriangle (edge functions,
  top-left rule, perspective-correct planes) and per-tile triangle rasterisation running the fragment shader (iter/iterproj on
  cf0..), between background and end-of-tile.
- build/agx_draw.js: polls vertex channels too, runs TA jobs, keeps their triangles by context+tiler buffer, hands them to the
  matching 3D job; pages chosen by the record's context. build_site loads agx_ta.js.
- tools/agx_job_run.cjs: picks frag/TA jobs and pages per context. tools/agx_ta_test.cjs: our own VDM stream, vertex and fragment
  programs (agx_isa.encode) on a made-up machine; checks coverage 512 px and interpolated colours.

Checks: capture 5 offline: TA 1 draw, 3 vertices, 1 triangle; 3D 64x64, fragment 62 groups / 512 pixels, red/green/blue corners
over the clear. Capture 4 --expect 0,0.5,1,1 PASS. build_site OK, verify_site 20/20, agx_isa/usc/draw/ta/raster/shortcut/status pass.
NOT checked: the live in-browser run (needs the user's boot: `gputest tri` then `gpudraw`), varying binding decode (cf k = slot
3+k is inferred), cull mode (both windings drawn), clipping, indexed draws, primitives other than triangle lists.

## r141: backboardd's first frame (boot Apple logo) drawn by the emulated GPU from its own shaders (2026-12-21)

Configuration: Node, Wasm core, cold boot, kb overlay, SLICE=6e6, GFX_MBOX=1 GFX_DRAW=1 GFX_SHORTCUT=1 (tools/frame_run.cjs), assets rebuilt from
the IPSW in a fresh container (Appendix A, ~10 min).
- With DISP_PIPE=1 + DISP_VSYNC=1 (start 4.5e9) no GPU job at all is submitted through 8e10 insns. Without them backboardd submits its first
  full-screen frame (TA + 3D, context 1, pipe 0) at ic 1.4889e10 and the next at 1.95e10. One of those two opt-in display models stops it rendering.
- Long-run OOM at ~3e10: devices.js AIC write log dev.wl grew 2.7M entries per 1e9 insns; capped at 4096 (also affects the page).
- The frame (tools/gpu_jobsnap.cjs saves a snapshot just before the GPU takes each command; tools/gpu_jobreplay.cjs replays it in seconds;
  tools/gpu_jobshaders.cjs prints VDM draws, PPP blocks, pipeline words, descriptors and disassembly): 3 indexed draws of 6 u16 indices
  (two triangles each): a flat-colour quad, the 129x158 BGRA8 linear Apple logo blended premultiplied-over (ld_tile/st_tile f16), and a
  quad that maps the tile through a 128x1 R8 lookup table; background clear; end of tile imgwblk format i16 into a 900x1792 BGRA10_XR target.
- The firmware takes the 3D command off its ring before the TA command of the same frame. agx_draw now holds a 3D job until its TA job
  (same context and tiler buffer) has run (or 50 polls), then draws it.
- Decoded (details in build/agx_tex.js / agx_job.js / agx_ta.js headers): VDM Index List per cmdbuf.xml (index buffer, count, instances,
  start/base vertex; U8/U16/U32; restart; list/strip/fan); G12 pipeline words: shader tag low nibble 0xf (0x1f/0x2f/0x3f), optional
  property words (tag 0x03) after it, preshader tag 0x40 = code offset in bits 16..47; G12 texture/PBE descriptors = the G13 layouts with
  a 6-bit channels field (G13 value / 2); texture swizzle 3 bits x4 at 15, width at 27, height at 41, address at bit 66, linear stride
  field + 16; PBE swizzle 2 bits x4, width at 23, height at 37. Formats modelled: BGRA10_XR (0x19:5), RGBA16F (0x19:4), RGBA8 (0x14:0),
  R8, R8G8. 8-byte twiddled surfaces use 32x32 tiles (the target is allocated 928x1792x8 with its metadata right after).
  Compression metadata is not modelled: surfaces are written and read uncompressed by this model (self-consistent, not hardware-exact).
- Shader core: smpf/smpi through a sampler hook (G13 sampler word: nearest/linear, repeat/clamp, pixel coordinates), tile buffer
  formats i16/f16/i32 raw and explicit-coordinate st_tile, imgwblk i16 converting f16 to the target format.
- Result (replay of the snapshot, 35 s in Node): 6 triangles, 1,612,800 pixels written; the render target read back from guest memory
  is black with the white Apple logo centred (project file springboard-boot/first-gpu-frame-apple-logo.png). Nothing in the image is
  drawn by host code: every pixel comes from backboardd's compiled shaders on the emulated shader core.
- Not done: completion is still the r133 shortcut's (now after a real draw); display scanout of this surface; speed (35 s per frame).

## r142: GPU shortcut removed; one boot mode with the Apple logo; datamigrator SQXTUN fix (2026-12-21)
- Owner's call: nothing may be faked. build/agx_shortcut.js (r133, emulator-made job completions) and build/agx_cp.js (r128 command-processor
  stand-in) are deleted, with the page switch, the `gpushortcut` command, coproc's JS firmware-to-AP send and onBp hook. build/agx_draw.js
  still runs each job the firmware takes off its rings on the emulated shader core, but writes no completion stamp or event.
- One boot mode: FRAMEBUFFER_N104.display = 1 (graphics, as iBoot hands over) and every boot starts with Apple's logo. Node reads
  rootfs/applelogo@1792~iphone.im4p (BOOT_LOGO overrides); the page keeps the logo from the first IPSW in localStorage and shows it at load.
- Graphics mode shifts boot timing: 5e6/6e6 run slices now panic at ~1.48e9 (AGXArmFirmwareMapper::waitForAccelerator: after the 4/4
  mailbox handshake the AP idles and skips to the deadline); 7e6 panics with RTBuddy(GFX) "No response received in 20s"; 8e6 boots. Page,
  frame_run and long_run use 8e6. The GPU start is timing-fragile; root cause not found.
- Result without the shortcut (cold boot, kb overlay, 8e6, vsync from 4.5e9): logo on screen the whole time, NO GPU job reaches the rings
  through 2.2e10 (with the shortcut, backboardd's first frame came at 1.49e10). So backboardd needs a real completion from the firmware for
  earlier work before it renders. Next: GPU hardware completion the real firmware reacts to.
- AdvSIMD SQXTN/UQXTN/SQXTUN added (Wasm + JS cores, simdx cases): com.apple.datamigrator crashed on SQXTUN at every launch; with it fixed
  (and the old shortcut) backboardd drew the data-migration progress bar under the logo (project file springboard-boot/progress-bar-frame-with-old-shortcut.png).
- r142 later: without the shortcut (cold boot, kb overlay, 8e6, DISP_VSYNC=0) backboardd still submits: first frame ~1.5e10, 145 TA jobs by
  2.4e10 (it keeps queueing with no completion). 3D jobs of the data-migration progress-bar frames failed with `jmp_incomplete`: their
  background pipeline (texture blit at +0x28240) ends with tag-0x01 word 0x5474736501080001, whose 16-bit field 0x5474 is not a program
  (not 64-byte aligned; the blit takes its uniforms straight from the uniform words). parsePipeline now ignores unaligned values. Replayed
  offline (tools/gpu_jobreplay.cjs runs/fr/pj.3, cmd/record pairs): the frame draws, Apple logo + progress bar (project file
  springboard-boot/progress-bar-frame-no-shortcut.png). gpu_jobsnap/gpu_jobreplay/gpu_jobshaders take `cmd/record` (FROM=<ic> for jobsnap).
- r142 later: graphics-mode boots showed noise on the screen from ~6.5e10 (and one run panicked in pmap_mark_page_as_ppl_page "page is not
  free", not repeatable). Cause: boot_args memSize was the whole DRAM size while physBase sits anchorGap (8 MiB) below DRAM's base, so the
  kernel managed RAM up to 0x9007fffff, over the framebuffer at 0x9_0000_0000, and handed the logo pages out as ordinary memory (first
  reuse seen at 6.514e10 by polling the framebuffer). Not a kernel free: ml_static_mfree (0xfffffff007bd88a4) never touches it. Fix:
  boot.js memSize = dramBase + DRAM size - physBase. Cold boot (kb overlay, 8e6, drawing off) to 7.5e10: logo intact, no panic.

## r143: what SpringBoard waits for after launch: lsd's first-boot database (2026-12-21)
- New offline tools. tools/proc_threads.cjs <snap> <nameRegex|pids> walks allproc in a snapshot and prints every thread of each matching
  process (syscall in x16, arguments, user frame chain read through that process's own page table). tools/dsc_symbolize.py <dump> rewrites
  the frames as image!symbol (needs rootfs/dsc/dsc from apfs_cat.py; the symbol index takes 30 s once, then about 5 s).
- At 4e10 (cold boot, kb overlay, 8e6, drawing off) SpringBoard's main thread is in +[SpringBoard initializeSystemServicesBefore...] ->
  CCSModuleRepository -> LSApplicationProxy, waiting on a lock held by its own FrontBoard queue, which waits for lsd's database. The
  migration plugin (LSApplicationWorkspace legacyApplicationProxiesListWithType:) waits for the same reply.
- lsd is not stuck: at 2e10 and 4e10 it is inside -[LSDatabaseBuilder createAndSeedLocalDatabase:], registering the system bundles and
  their localized names. It got 14 % of the CPU in a 2e9 window at 4e10. The CPU never idles there; the rest goes to other first-boot work:
  CommCenter (carrier bundles) 23 %, identityservicesd and lockdownd (RSA key generation) 7.5 % each, PowerUIAgent (Core ML model
  compile) 7.6 %, analyticsd 7.3 %. No retry or crash loop among the profiled ones.
- The launchers that looked stuck (kps shows 'xpcproxy') sit at dyld's first instruction or mid-launch: runnable, low priority, not blocked.
- r143 GPU drawing speed: build/agx_jit.js turns each decoded shader instruction into a JS function for the whole 32-lane group (no BigInt,
  operands resolved once); agx_job.js / agx_tex.js do texture samples, tile buffer access, varyings and block stores per group. The
  interpreter stays the reference (AGX_JIT=0; tools/agx_jit_test.cjs compares both). backboardd's 900x1792 progress-bar frame, offline:
  13.9 s -> 1.8 s, same render target bytes as the reference path.
- Layout fix found on the way: tiles smaller than the full tile interleave x and y only while both sides have bits left (Mesa ail). The old
  plain Morton order read a 128x1 R8 lookup table (used by backboardd's shader at +0x36d80) from past its end.

### r143, continued: three reasons GPU jobs went undrawn after 5e10

- A job record at the end of the mapped area was refused because the reader asks for more than a record's length. It now reads zeros past the mapping.
- iOS frees an idle job queue and makes the next one at the same address. The ring entry's word at +0x14 is 1 for a queue's first entry; `jobsOf` now restarts its
  count there. The old count drew up to 1,280 leftover jobs or missed new ones (boot h: 3,310 jobs counted, 1,517 drawn at 1.5e11).
- The words after a pipeline's shader word are 2-byte aligned: a u16, optional fragment properties (0x58, 4 bytes), then preshader (0x38, u32 code offset at +4) or
  no preshader (08 01). Everything after that is leftover memory, which was sometimes taken for a preshader address. Test: tools/agx_pipeline_test.cjs.
- A second GPU client (context 2) appears at 1.5089e11: 1x1 warm-up renders. All five draw now.
- `installd` walks the built-in apps, then CoreServices, Frameworks (151) and PrivateFrameworks (1,286) for more apps: framework 141 at 1.3e11, 706 at 1.5e11.
  `lsd` keeps its database locked until that ends, and SpringBoard's main thread waits for the lock (`tools/proc_threads.cjs` with `STR=1`).
- Boot h died at 1.93e11: `rust_oom` in `page_slow`. iOS fills all RAM it manages with cached files, and wasm32 has 4 GiB for everything. `boot_args.memSize` now gives the
  kernel 3 GiB (`MANAGED_RAM` in build/boot.js); `memSizeActual` and the device tree still say 4 GiB. Needs a cold boot.

### r145: SEP keystore answers the lock state (first boot stopped at the photo library's migration)

- With 3 GiB the clean boot (c) passed the app database at 1.9e11. SpringBoard then waits in `BKSSystemApplicationClient checkInAndWaitForDataMigration`; `com.apple.datamigrator`
  runs 62 migrators one after another.
- `MobileSlideShow.migrator` never ended: assetsd sat in `+[PLFirstUnlockProtection waitUntilFirstUnlock]`, which waits for `MKBDeviceUnlockedSinceBoot()` = bit 2 of the
  keystore's lock state (AppleSEPKeyStore selector 7 -> sks cmd 4). The model called cmd 4 "poll events" and always answered 0.
- The model's phone has no passcode, so the state is now 6 (no passcode | unlocked since boot). cmd 25 (selector 17) returns the device state dictionary (ss, sls = 3, ...) and
  cmd 35 (selector 31, "operation failed (sel: 31)") an empty configuration. MKB_INIT in a cold boot is unchanged by this.

## r146 (2026-12-22): resumed boots lost the disk; the open-file limit was the kernel's fallback

- Symptom: a boot resumed at 210e9 logged APFS checksum failures on the data volume from 250e9 (oid 0xc363, 0xc371;
  paddr 0x1ea954, 0x1ea95d). Those blocks still held the original image's bytes: machine snapshots stored the NVMe
  registers and queues but not the copy-on-write disk, so every write made before the save was gone after a resume.
  Not an iOS, image or controller fault. The snapshot now carries the disk writes and the GPT blocks (NVMe `disk`);
  snapshots without them are refused (`ALLOW_NO_DISK=1` restores one for looking only). Findings from boots resumed
  after /private/var was mounted (including the c boot past 210e9) are suspect for this reason.
  Test: `tools/disk_snapshot_test.cjs`; `tools/snaptest.cjs 3.6e9 3.7e9` MATCH.
- `vnode: table is full, 1024 desired`: the kernel reads `kern.maxvnodes` from the device tree's /defaults
  (0xfffffff007c3d8d4) and falls back to 1024. Apple's n104ap tree says 5700; carried, with `kern.maxkfsevents` 1024.
  Other /defaults values of that tree still not carried: max_task_pmem 2098, entitled_max_task_pmem 2348, secluded_mem_mb
  150, vm_compressor 0x20, io_throttle_*, thread_group_extra_bytes, cpx-encryption-mode, content-protect, data-journaling.

## r147 (2026-12-22): guest clock 4x slower per instruction (tickDiv 16 -> 64)

- With the SEP lock state (r145) many more daemons run after boot. At 2.2e11 the CPU was 100 % busy, 12 xpcproxy launches from the first minutes had still not finished,
  lsd got 27 % of the CPU and its app database (done at 1.9e11 in boot c) was not ready; PassbookDataMigrator waited for it. mediaserverd took 23 %: it does a
  heavy but healthy startup, and was replaced about every 1e10 instructions, which was only 26 guest seconds.
- At 384M instructions per guest second the phone was far slower than the hardware iOS's deadlines are made for. `pack.timing.tickDiv` is now 64 (1.5G per guest
  second, still below one A13 performance core). Sleeping still costs nothing (WFI idle skip).
- Same boot, state of 2.3e11 continued with the new ratio (both CPUs' clocks converted without a jump): by 2.4e11 all 12 launches were done and the Passbook
  migrator had ended. A cold boot with 64 reaches the shell and its first frame at 1.7e10. The page uses the same pack.
- Milestones in instructions from before r147 move.

## r148 (2026-12-22): the CPU core compared with QEMU; 254 instruction forms added, 54 corrected

- `searchd` died on UMULL (by element). Instead of waiting for the next one: tools/isa_diff takes every data-processing instruction form in the code sections of iOS's
  shared cache (1,916), runs each with 5 register states on QEMU and on the Wasm core and compares all registers and flags. Result before: 254 forms undefined, 54 wrong.
- Wrong, and used everywhere: FMSUB / FNMSUB (scalar) computed n*m - a and its negation swapped; BSL and BIT were exchanged; SQADD / UQADD and half-precision three-same words
  were decoded as DUP / UMOV; REV16 (vector), REV32 (X register), FMOV .4h, FMAX / FMIN with a NaN, FRECPE / FRSQRTE tables, -0 results of FRINTN / FRINTX,
  FCVTZ to 64-bit saturation, double FMA rounded twice.
- Missing: halving, rounding and saturating integer groups, by-element long multiplies, SQRDMLAH, SHLL, CLZ/CLS, RBIT, SRI/SLI/USHR scalar, SHA512, SHA3, FCMLA, half-precision
  vectors, FMLAL, across-lane max/min, CRC32, FJCVTZS and more. All in wasm/src/neon.rs, which runs before the older decoder.
- After: 8 of 1,916 forms differ: bf16 (not in an A13), an invalid SMULH word, and signalling-NaN results of FMAXNM / FMINNM. Speed unchanged within noise (65 vs 69 MIPS, both under load).
- The old test case `frecpe d0, d1` expected the exact reciprocal; the hardware value is the table estimate 0x3fcff00000000000. Case and JS core corrected.
- Snapshots made with the earlier core only restore with it (KRNL_WASM=<old wasm>). Boots before r148 ran with these errors.

## r149 (2026-12-22): top byte ignore; DART page-table base at its real register; PMUL and FRINTI

- A boot stalled at 3.0e11: `remindd` (Swift) loaded through 0x6000000141012cf0 and faulted forever at one PC. iOS sets TCR_EL1.TBI0 + TBID0 (tcr 0x800226519a519), so bits 63:56 of a
  user data address are a tag; the core treated them as address bits, the kernel found the page mapped and returned. Both cores now follow TBI0/TBI1 and TBID0/TBID1; FAR keeps the tag.
  AUTDx / XPACD keep the tag, and LDRAA strips its base, not the value it loads. Test: tools/tbi_test.cjs.
- The first boot with the r148 core stopped at 4.96e9: "Kernel doesn't like this keybag" -> reboot -> xART panic. Old and new core ran in lockstep to 3.88e9 (first difference: the
  scheduler's priority shift table, right only with the new core). Cause: iOS's DART driver now writes the page-table base to +0x200 + 0x10*SID (t8020 layout, all four DARTs); the old core
  miscomputed the offset and wrote +0, and the SEP model read +0. The model reads +0x200 now.
- tools/isa_diff also takes the kernel's code (SOURCE=kernel_forms): 1,735 forms, found PMUL (8-bit) and FRINTI of a negative zero wrong; both fixed.
- tools/proc_threads.cjs starts from the running thread, so it also works when one process hogs the CPU.

## r150 (2026-12-22): the SEP's credential manager endpoint (scrd)

- The data migration stood still from 2.5e11 on: CoreLocationMigrator waited for locationd, that for identityservicesd (IDSCopyLocalDeviceUniqueID), that for coreauthd
  (SecKeyGeneratePair, LAContext), and coreauthd in ACMContextCreate for the kernel's AppleCredentialManager, which waited for a SEP endpoint "scrd" the model never announced.
- The model announces it with id 10 (the kernel asserts that id for replies); xarm moved to 13. Message layout, the command list and the reply formats are in the comments of
  `acm` / `scrd` in build/devices.js. Contexts, credentials and data are kept; access rules that are a constant TRUE / FALSE are answered; any other rule, policy checks and
  unknown commands return -3, so nothing is ever reported as authenticated.
- Inferred, not read from a real device: requirement type 4 with no members and state 2 / 1 as the answer to a constant rule, and the state numbers.
- Test: tools/scrd_test.cjs. Same boot continued from 3.3e11 (the endpoint announced late): four rule checks pass and coreauthd no longer waits. The location
  step itself is NOT over: identityservicesd then retries -[TKClientToken withError:invoke:] forever (see the next entry). The commit message of r150 is wrong about that.
- Needs a cold boot: endpoints are announced at about 1.5e9.

## r151 (2026-12-22): secure keys keep the caller's data, sign and agree; keychain class keys are wrapped

- After r150 the location step still waited: identityservicesd made a secure key again and again. `setoken` (CryptoTokenKit's SEP token) died at every start with
  "-[_NSInlineData objectForKeyedSubscript:]": it stores a key's access rules in the refkey field "ed" (external data) and the model put its own sealed scalar there. "ed" now comes
  back as sent; the sealed scalar is under "krnl". Keys made before this do not open.
- cmd 34 operations other than create had a reply without content. Now: `osgn` (ECDSA P-256, DER), `ock` (ECDH), `odel`. A key's own rules are applied; attestation (`oa`) and
  anything unknown is refused with an error. Names and meanings come from libaks' request table inside setoken.
- cmds 8 (wrap), 9 and 69 (unwrap) under a class key also had an empty reply, so the keychain could not store anything in any boot so far. They now use authenticated
  wrapping under a key derived from the model's device key. Formats: codecs 0x…90709f8 and 0x…9070c80, senders 0x…906a3ac, 0x…906a53c, 0x…906eb64.
- Tests: tools/sks_test.cjs (signatures and shared secrets checked with OpenSSL). In the boot: one key is made instead of one after another, its signature is accepted, and an item is
  wrapped and read back.
- Boots from before this have an empty keychain; start from power-on.

- Result in the boot continued from 3.3e11: the location step is over at 3.4e11 (its process has exited), Photos and others follow, SpringBoard.migrator runs at 3.5e11.

## r152 (2026-12-22): BGR10_XR, linear render targets

- SpringBoard.migrator lets backboardd draw a launch image for each app, into 828x1792 IOSurfaces the CPU reads. Three GPU jobs an image failed: "format channels 0x13 type 5 not
  modelled". Channels 0x13 is half of G13's R10G10B10A2 (as for the other G12 formats), type 5 is XR: BGR10_XR, 32 bits, value = (n - 384) / 510.
- These targets are linear. The PBE descriptor holds the row length at word 1 bits 44..61, as the texture descriptor does at 46..63; the earlier width * 4 was wrong (3312, real 3328).
- A target without alpha names memory channel 0 for alpha as well (swizzle 2 1 0 0): the colour stays, alpha is dropped. Before, alpha would have replaced blue.
- The page and the frame files take only twiddled screen-sized targets as the screen; a launch image has the screen's size but is not the screen (build/gpu_present.js).
- Checked: tools/agx_jit_test.cjs has the format, linear block writes and that swizzle; the first two images of the boot show an empty list with a navigation bar.

## r153 (2026-12-22): the first boot runs about twice as fast: caches that outlive a process switch, and a new page JIT, now on by default
The boot ran at 32-55 MIPS, about 2.5 hours to 3e11 instructions. Two causes, both measured on snapshots of the boot:
- Every write to TTBR0 (each process switch) emptied the TLB, the host-page caches and, through them, the decoded blocks. They are now tagged with an epoch per address space
  and half (sys.rs, "Regime"): a switch back finds everything again, TLBI by address or ASID drops only what it names, and blocks are keyed by host address, so all processes share them.
- 95 % of the instructions come from 400-700 code pages at a time. The page JIT (wasm/src/jit.rs) is rewritten for that: pages hot enough (16,384 block entries) are compiled in batches,
  one module per run slice; the host puts the functions into the core's function table, and pages call each other by tail call; accesses off one base register share one address lookup;
  vector, hash, pointer-authentication, atomic, exclusive and carry instructions run in compiled code. What is left goes through the interpreter one word at a time. Code of retired pages is freed.
- Also: NZCV is worked out only when read, system registers sit in a flat table, a write to a code page drops only that page's blocks.
- Results, same state (registers, RAM, UART) at the end: 12e9 to 16e9: 51 MIPS interpreted, 87 compiled in an early version; now 105-110 over the first 2e9 after a restore and 120-140 once warm.
  Host noise is +-25 %, so compare runs made one after another.
- TRAP: a compiled module must not import the core's function table. V8 keeps a copy of an imported table for every module (32 bytes a slot), so a boot ran out of heap at 7.7e10
  with 6 GB of them. One small module (the hub in wasm_machine.cjs, pageJit) imports it and makes the tail calls for all pages.
- On by default, in the page too. KJIT=0 (Node) turns it off. Without tail calls in the engine, pages return to the run loop between each other.
- The layout of Machine, CpuCtx and the statics changed: whole-memory snapshots of older cores only restore on their own .wasm. New snapshots hold architectural state plus RAM by physical
  address, so any later core build can restore them (port_core.sh / port_snap.cjs are only for older ones).
- Fixed: pointers above 2 GB came back negative from the core, so a run with more than 2 GB of core memory died in readBlock ("Start offset -2009968200").
- Tests: build/jit_diff.mjs (random programs, JIT against interpreter), build/lockstep_jit.cjs <limit> (the boot, from power-on), tools/boot_bench.cjs <snap> <insns> (speed and state hash).

## r154 (2026-12-22): TPIDR_EL0 is a register, not the clock

- S3_3_C13_C0_2 is TPIDR_EL0; both cores answered it with the timebase (labelled CNTPCT, which is S3_3_C14_C0_1). The kernel only writes it. Programs do read it: from a snapshot at 1.0e11 the
  old and the r153 core stay equal for 1.5e9 instructions, and with this fix the path differs within 5e8. Seen by the speed thread.
- Old whole-memory snapshots were moved to the portable format by building the r152 core with r153's save function (same static layout, port_core.sh) and saving again. Checked: registers and
  exception count equal at 5e7, 5e8 and 1.5e9 instructions after the move, r149 against r153.

## r155 (2026-12-22): a clock chip, the chip's name, buttons on

- mediaserverd crashed at every start, about once per 5e9 instructions: CoreVideo's pixel format table compares MobileGestalt's HardwarePlatform with a constant and does not expect null.
  That answer is the root property platform-name, which iBoot fills in ("t8030"); our tree had none. Compared our tree with Apple's (DeviceTree.n104ap.im4p of the IPSW) and added what
  programs read: platform-name, target-type, manufacturer, device_type, secure-root-prefix; /chosen board-id, firmware-version and three made-up network addresses; /buttons home-button-type = 2
  (no home button) and opposed-power-vol-buttons.
- The new entries moved the timing and three of eight cold boots panicked at 3.8e9 ("GFX not started?", waitForAccelerator): the old slice-size fragility (r120, r142). Two causes:
  1. The AP switched the GPU's core on and went idle in the same slice, so its clock jumped 20 s ahead before the firmware had run. The slice now ends at power-on, as it did for a mailbox message.
  2. The kernel waits for IORTC up to 30 s, twice, before BSD starts; IOSurface needs BSD, the GPU driver needs IOSurface, and the firmware mapper gives the GPU driver 20 s. We had no clock.
- New: SPMI bus 0 and the power chip's clock (makeSpmi in build/devices.js, node mirrored from Apple's tree). The first program now runs at 2.5 s of guest time, not 60, and iOS knows the date:
  the visitor's in the page, 2021-09-13 in Node so that boots repeat (RTC_NOW).
- Cold boots to 5e9 with slices of 5e6, 6e6, 7e6 and 8e6, buttons on and off: 8 of 8 without a panic (before: 5 of 8). Test: tools/spmi_test.cjs.
- The buttons model is on by default in Node too. Snapshots from before this have another device list and need the code they were made with.

## r156 (2026-12-22): firmware regions moved out of the kernel's RAM (panic "page is not free"); the page loads the current pack

- A cold boot of r154 panicked at 37,173,230,252: "pmap_mark_page_as_ppl_page_internal: page is not free, pa=0x8103ac000". From its snapshot at 2e10 the panic comes at the same instruction with the page JIT,
  with the interpreter, with every TLBI and TTBR0 write flushing everything, and with the core from before r153: not the CPU core.
- Cause: the device tree put the firmware regions of the SIO at 0x810000000 and the SEP at 0x820000000, 8 MB each, inside the RAM the kernel manages (0x800800000 to 0x8C0000000).
  RTBuddy maps the SIO's for good, read-only, and the kernel also hands its pages out as free memory. Programs and files on those pages do no harm; a page table there is refused, as the
  page still has a mapping. Which page a table gets depends on timing, so some boots passed.
- Now 0x8F0000000 and 0x8F8000000, above the managed RAM.
- TRAP: the address is in the pack twice. `iopRegions` fills region-base; RTBuddy maps what `iBootAddedProps` says in segment-ranges (raw hex). Changing iopRegions alone changed nothing (tried; also the
  reason r21's move of the ANS region had no effect). buildBootArgs now reads both and refuses a pack with a region inside the kernel's RAM.
- Needs a cold boot: older snapshots keep the old mapping and can still panic.
- Not the cause: store-exclusives always succeed in both cores (no exclusive monitor). With a monitor added the panic stays. Not kept.
- How to find such a thing: read pv_head_table for the page (x21 + 1480 at the panic), follow the entry to the PTE that maps it, then look at the whole range that table maps.
- The page loads translator-pack-iphone11.json in place of the pack inside boot.js, and that file was old: no r146 maxvnodes and no r147 clock rate (tickDiv 16, now 64), so boots on the site
  ran with a guest clock 4 times too fast for the instruction rate. build_site.mjs now writes both JSON files from boot.js.

## r157 (2026-12-22): the first boot's migration ends, SpringBoard starts, and the GPU runs compute jobs

- A scouting boot (old device tree) finished the data migration at about 4.4e11 instructions. SpringBoard then runs `applicationDidFinishLaunching` and sets the default wallpaper, a HEIC image. With
  the old tree it crashed there on the missing platform-name (r155 has it); one instruction was patched in the scout only, to see what follows. Pictures come from boots without that patch.
- "TA job: no GPU context" at 4.516e11, then a GPU firmware data abort: a job was refused because the first page of its shader heap was not mapped. iOS frees such pages. The record names the context; a valid entry is now
  enough. The firmware abort was a consequence.
- Compute jobs (build/agx_cs.js, new). The wallpaper's tiles are decoded on the CPU and converted from YCbCr to BGRA by a compute kernel, the first compute job of the whole boot. Pipe rings 2, 5, 8, 11; record type 3;
  the control stream is Mesa's CDM without a change. Start = +0x10180, slot = +0x100f0, done = status bit 17 (+0x10ac8): found by comparing the registers before and after, and by posting bit 11 and bit 17 on copies.
- Surfaces: two-plane 4:2:0 textures, RGBA32 and R32 uint images, R16F; bit 5 of a descriptor is a flag, only bit 4 says tiled; image writes; per-thread scratch memory.
- Wrap modes were read backwards: 0 is clamp to edge, 1 repeat. It showed as a wrong line on two edges of each converted tile, and launch images made before r157 may have it too.
- Checked: the 128x256-thread kernel writes 65,536 texels (a 512x512 tile), the scaling kernel 91,876 (206x446), and the result is the iOS 14 wallpaper. Test: tools/agx_cs_test.cjs.
- Not modelled, and reported as failed when met: threadgroup memory, indirect launches, tiled uncompressed images over 32x32, integer textures as input. Where the hardware puts chroma samples is not known.

## r159 (2026-12-22): the GPU firmware sees iOS's page table changes

- After the wallpaper SpringBoard hung closing a Metal queue: the kernel driver polls the queue's done index, and that never moved. Its index block was at firmware address 0xffffffa000698000, a page iOS had just mapped
  again somewhere else; the firmware still used the old translation. On hardware the AP's TLBI ...OS reaches the GPU's processor. Here each CPU context has its own TLB, so the firmware's is now emptied whenever the AP has
  run (build/coproc.js). Before r153 the cache was dropped so often that this hardly showed. The firmware data abort at 0xffffffa000698138 (r157) was on the same page.
- Integer textures can be read by whole texel (`smpi` with 32-bit coordinates). A replay from 4.54e11: 77 compute jobs, none stuck.
## r158 (2026-12-22): unchanged screen tiles keep their pixels: a progress-bar frame costs 0.2 s instead of 0.84 s

- With the faster core, about half the time of a cold boot went into drawing the progress bar: bursts of some 36 frames, 26M instructions apart, about 500 frames by 1.8e11.
  Each frame ran the clear/load, triangle and end-of-tile programs for all 1.48M pixels, though only the bar changes.
- A tile (32x32) follows from its programs, uniforms, textures, samplers and triangles, and from the tile's old pixels where the frame starts by loading them. agx_job.js hashes these; the
  same key as the last time gives the bytes that were stored then. Everything is still drawn by the job's own programs the first time, and after any change.
- Not reused: a tile whose programs load or store GPU memory, or sample the target outside the tile. The tile's counters are added as if it had run, because the GPU's timing uses them.
- The page's read-back (gpu_present.js) uses a table per format: 38 ms instead of 156 ms a frame, same bytes.
- Checked: tools/frame_check.cjs from 1.40e11 to 1.418e11, with and without (GFX_TILECACHE=0): 24 frames and the final state (registers, RAM) are identical; 32,706 of 34,944 tiles reused.
## r160 (2026-12-22): long pipelines, and 8-bit tiles stored in the target's own format

- After its wallpapers (4.702e11) SpringBoard's process starts a new kind of drawing. Two vertex jobs were refused with "has no shader word": their pipelines are 20 words long (17 uniform
  ranges before the shader) and parsePipeline stopped at 16, a limit of ours. It is 64 now; an unknown word still ends the job with an error.
- A one-channel 396x396 target failed with "GPU VA not mapped": `imgwblk` with u8norm tile data always stored four BGRA bytes per pixel, a leftover of r138, when descriptors were not decoded.
  The target's descriptor now decides, as for the 16-bit formats. The made-up descriptors in agx_draw_test and agx_ta_test lacked the colour order (0xc6 on real BGRA targets) and have it now;
  agx_draw_test also runs with a one-channel target (fails on the old code: 4 bytes per pixel, 12,288 bytes past the image).
## r161 (2026-12-22): the modem's driver starts (PCI Express host, SPMI bus 1)

- After its wallpapers SpringBoard's status bar asks CommCenter whether the phone takes a SIM, and waits for the answer. CommCenter never got that far: iOS has a fixed table from phone model to modem
  (libTelephonyUtilDynamic), so an iPhone 11 always has one, and CommCenter waits up to 60 s for the IOService "AppleBaseband" and then restarts itself, for ever. Our device tree had no modem at all.
- Added from Apple's device tree (DeviceTree.n104ap): `baseband`, `sacm`, `apcie` with only the modem's port 3, `dart-apcie3`, `spmi1` with `baseband-spmi`. Properties iBoot fills from the phone's own data are zeroes.
- New models in build/devices.js: the PCI Express host (clocks and port state; names from Linux pcie-apple.c), its port's DART at power-on, and the configuration space of one root port. SPMI bus 1 is a second instance of
  the bus 0 model. The modem itself is not modelled: no link comes up, its power chip never acknowledges, and what is behind the port reads as all ones. That is a phone whose modem does not answer.
- Not read from a real A13: the root port's device id (the M1's is used) and its capability offsets (DesignWare's defaults, which AppleT8030PCIe's checks accept).
- `nodeRegs`: child addresses from 0x600000000 up map one to one (arm-io's second range).
- Checked from power-on: AppleBasebandI19 registers itself at 3.85e9, and the boot goes on past launchd. Test: tools/pcie_test.cjs. Whether CommCenter is then satisfied is only seen after the data migration (4.4e11).
## r162 (2026-12-22): the small GPU jobs of the data migration that could not be drawn

- Every boot refused some jobs at about 2.5e11 and 3.03e11, and left six of them stuck: RG16F (channels 0x11 type 4) and R16 unorm (0x4 type 0) render targets of 1x1, `imgwblk` with u16norm, an integer texture read
  through a sampler, a tiled 98x12 image without compression, and sampler wrap mode 3.
- The two formats follow from G13's channel list (halved, as all others). u16norm tile data is value * 65535. An integer texel is given back as it is, and only with a nearest sampler; a linear one is still an error.
  The 98x12 image fits in one tile of 128x16, so there is only one order it can have (Mesa's layout.c); images of several tiles are still refused. Wrap 3 is Mesa's "clamp to border", with the colour in sampler
  bits 55..56 and the image's swizzle applied, which gives Metal's clampToZero.
- Test: tools/agx_cs_test.cjs.
## r163 (2026-12-22): the GPU work of the home screen icons: sine, ASTC, tile memory in kernels

- A scout boot (old saves, CommCenter's answers skipped, only for looking ahead) got SpringBoard past its status bar: it then builds the home screen (SBHIconManager _precacheDataForRootIcons) and draws icons with CoreImage.
- `sinr` / `sinc`: applegpu's sin_pt_1 / sin_pt_2, same opcodes; used by the Lanczos kernels that scale icons. The three jobs that scale the Clock's dial from 182 to 120 pixels, run offline, give the dial.
- A linear PBE's row length has 17 bits; the bit above is a flag (the same image as a texture says 768 bytes a row).
- ASTC 4x4 (channels 0x30, G13's 0x60 / 2), LDR profile, in build/astc.js, from the Khronos specification. SpringBoard's 2048x2048 wallpaper atlas decodes without an invalid block, and 4,071 random valid blocks are equal to
  texture2ddecoder's result (all partition counts, one and two planes). In its 16 KB tiles the lowest address bit is y, not x as in Mesa's G13 layout: read from the picture itself, by testing for every address bit whether the
  picture continues to the right or downwards. Open: whether A13 orders its other tiled formats this way too. So far the GPU both wrote and read those here.
- Kernels can use tile memory: st_tile with a position, then one `imgwblk` with a position and a size. That form has bits 67:68 = 2, where every end-of-tile program has 1 (changed in agx/AGX2.xml).
- R32F and RG16 unorm images; tiled images without compression of any size, in Mesa's layout.
- Tests: tools/agx_cs_test.cjs, tools/agx_jit_test.cjs.
## r164 (2026-12-22): the power coprocessor confirms the modem's power sampling

- With a modem driver present, ApplePPM starts to sample the modem's power (AppleFermiumBTM) through the PMP: message type 6, sub-type 0 on the application endpoint. Our PMP model did not answer, so ApplePPM slept with its
  lock held from before 5e10 on, and a CommCenter thread hung in its first power budget request (CPMSModule). The model now confirms (type 6, sub-type 1). It never sends a sample (sub-type 2): the modem is silent.
- Needs a boot from power-on: the command goes out once, early.
- Scout boot, past the icons: SpringBoard reaches the end of applicationDidFinishLaunching at 4.92e11, goes into setup mode (SBSetupManager, SBDashBoardSetupViewController), and asks CommCenter for the SIM's language.
  So the first screen of an erased phone will be the setup lock screen, not the home screen.
## r165 (2026-12-22): threadgroup memory, mip levels, and a misread conversion

- First job refused in the clean first boot: a compute job at 2.46e11 (2304 threads in groups of 128) that blurs a 144x108 picture and fills its six smaller mip levels. It needed four things:
- Threadgroup memory: `lload` / `lstore`, address = base (bytes) + index * unit; bits 40..46 are the unit in components (not named in agx/AGX2.xml; read from this kernel, which reads the same pixels in two ways).
- `barrier` in a threadgroup: every SIMD group runs up to it before any goes on.
- Mip levels: texture word 0 bits 55..58 (first) and 59..62 (last), PBE word 1 bits 36..39 (level) and 40..43 (levels - 1). Places in memory as Mesa's ail_initialize_gpu_tiled. Until now every level was read and written
  at level 0. A picture with several levels is sampled with the instruction's level, or an automatic one taken from the step to the next pixel to the side only (our lanes are a row of pixels; hardware uses 2x2 quads).
- Conversion mode 5 with rounding to nearest even is s16_to_f on A13, where Mesa and applegpu call mode 5 f_to_s16. Every texture coordinate of the kernel was 0 before.
- Check: the real job on a test picture against a separately written 7x7 box filter: 20,648 values, largest difference 0.71 of 1/255. Tests: tools/agx_cs_test.cjs.

## Timed cold boot (2026-12-22, r160)

- Power-on to 3e11 instructions in 2,556 s (42.6 min), 117 MIPS on average, alone on a 4-core 2.1 GHz Xeon (tools/frame_run.cjs, GFX_COST=400). It was about 2.5 hours at 32-55 MIPS before r153. No panic.
- The GFX DATA ABORT a boot of r158 hit at 76,100,864,518 (same instruction with GFX_TILECACHE=0) is the stale firmware translation that r159 fixes; r153's longer-lived caches exposed it.
- 584 frames; 8 3D jobs failed.
## r166 (2026-12-22): RGBA32F images

- A compute job at 3.09e11 (20 launches on 2x2 images) needed RGBA32F. RG32F, RG32 uint and RGBA16 unorm added by the same rule (G13 channel code / 2), not seen yet.
- The same job has conversion mode 4 with rounding to nearest even on thread numbers whose result is a texture coordinate: a second program that reads it as u16_to_f (r165).
- Shader programs may now be 16 KB (vertex and fragment programs were cut at 4 KB, preshaders at 1 KB).

## r167 (2026-12-22): what SpringBoard's own first pictures need from the GPU

- Found in a look-ahead boot at 5.01e11 (setup lock screen, status bar). USC words: size 0 means 64 registers, and tag 0x33 is a uniform load whose start is 256 higher.
- Programs are loaded up to their end word: CoreAnimation's general fragment shader is 138 KB (21,239 instructions). The old fixed window cut it off, which looked like an unknown instruction.
- `dfdx` / `dfdy`: programs that use them, or that sample a picture with several mip levels, run in 2x2 quads with helper lanes whose stores and tile writes are dropped. Level of detail now comes from both screen directions.
- Varyings follow the coefficient binding table of the job (components, shading, source, slot, first coefficient register) instead of the order they stand in.
- Tests: tools/agx_cs_test.cjs, tools/agx_ta_test.cjs.
## r168 (2026-12-22): FCCMP compared with zero

- Symptom: SpringBoard's text came out in the narrowest cut of the system font (axis wdth = 30). The font object in memory held wdth = 100, so the fault was in FontParser's outline interpolation
  (ComputeTupleScalar), which tests ranges with `fcmp` + `fccmp a, b, #8, pl`.
- Cause: bit 3 of the instruction means "compare with 0.0" in FCMP, but is the N flag of the immediate in FCCMP. Both cores read it as FCMP does, so every FCCMP with #8 to #15 compared with 0.
  4,527 of the 23,379 FCCMP in iOS's libraries have that bit: layout and geometry code everywhere.
- Why it stayed hidden: tools/isa_diff/compare.cjs did not compare the condition flags. It does now, and all FCCMP forms match QEMU. Left over: FMAXNM / FMINNM with a signaling NaN, and the sign of one NaN result in FMLS.
- `mrs` / `msr nzcv` were missing in both cores (read 0). Test for both: tools/fccmp_test.cjs.
- A boot that ran on an older core keeps what it computed with it (cached pictures, layouts), so the boot that counts starts again from power-on.
- The tiler's region clip (state words 0x0c00: tiles 0..n, enable bit 31) was read but not applied. CoreAnimation redraws only the changed part of the screen and leaves the clipping to the GPU, so the wallpaper
  spilled past the changed area on the "Hello" screen. Test in tools/agx_ta_test.cjs.
- The varying table's entries may stand in any order, and 1/w is an ordinary entry (r167 took the first word for a header word): backboardd's jobs at 5.15e10 have it last and were refused, which stops the vertex queue for good.
- Signed integer compares (`if_icmp`, `icsel`, ...) extend 16-bit registers by their sign; ours needed an sx flag on the operand, which these forms do not have. CoreAnimation's general shader tests 0xffff < 0, took the
  wrong branch and gave NaN as the color of empty pixels: a dark patch behind the "swipe up / press home to open" label. Test in tools/agx_usc_test.cjs.
- With these fixes the look-ahead boot shows iOS's setup lock screen as it should be: "Hola" / "Hallo" ... in the middle, label, info button and status bar. (Its device tree is the one from before r155, which had no
  home-button-type, so that boot says "Press home to open" and has the status bar of a phone with a home button.)
## r169 (2026-12-22): touch screen

- New models: the SPI controller of the touch screen (spi1, "spi-1,samsung"; registers as in Linux drivers/spi/spi-apple.c), its two channels of the SIO DMA engine (as in Asahi's apple-sio.c), the always-on GPIO
  block (aop-gpio, pin 34 = touch interrupt) and the touch controller itself. Device tree nodes aop-gpio and spi1/multi-touch come from Apple's tree; a boot from power-on is needed.
- iOS has two drivers. The one for Apple's own part first loads a firmware that the kernel checks against Apple's signature for the device, so it cannot run here. The other one (AppleGenericMultitouchHIDSPI) is for screens
  without Apple's certificate chip, which an emulated screen is; Apple's boot-args `agm-genuine=0 agm-trusted=0` say so. It knows C1FC0,2 / C1FC1,1 / C1FC1,2 / C1FC2,3 only, so hid-merge-personality is C1FC2,3 instead of C1FC2,2.
- Clock table entry 0x71 (SPI1) = 120 MHz, kind 2 (nclk); without it the driver stops with "start nclk == 0".
- Positions: report 0x75, read by MultitouchSupport (MTParse_V4BinaryFrameHeader): 32-byte header, 30 bytes per finger, 1/100 mm, y up, visible area from the driver's own report 0xd9. Measured at
  IOHIDEventCreateDigitizerFingerEventWithQuality in backboardd: within 0.0002 of the wanted position, after iOS's own 1.3 mm upward correction.
- The generic driver's service leaves the reset pin asserted for good after its start and still expects answers, so the model restarts on a change of the pin and runs at either level.
- iOS drops touches ("preventing dispatch", touch mode 254) until its user interface switches them on.
- A gesture made on a page that runs slower than a phone is replayed at the guest's pace, so a swipe stays a swipe.
- Saves hold devices by position: new devices are added last. Test: tools/touch_test.cjs.

## Pack without Apple's data; license notices (2026-12-22)

- The translator pack no longer carries Apple's trust cache or device-tree nodes. `fromIpsw` in the pack lists what to take and what we change; build/ipsw_fill.js reads the rest from the IPSW
  (DeviceTree.n104ap.im4p, 018-61920-016.dmg.trustcache). Node: build/devicetree-n104ap.bin + rootfs/trustcache-18H17.bin (tools/place_assets.py). Page: from the dropped IPSW.
- The finished device tree is byte-identical to the one before (157,988 B) and so is the trust cache (52,142 B), so saves made before still fit. mkmirror.py, which wrote Apple's bytes into the pack, is gone.
- LICENSE and THIRD-PARTY-NOTICES.md now list the Mesa-based parts of agx_isa.js / agx_tex.js, the LZFSE decoder and the Rust library; both files are published with the site and linked in its footer.

## r170 (2026-12-22): faster interpreter for code that is not compiled

- wasm/src/pages.rs replaces the basic-block tables of fast.rs: one 8-byte record per word, 1024 per page, decoded on first use, so a branch inside a page is an addition and there are no block or record tables to miss.
  2048 pages stay decoded (16 MB).
- wasm/src/vec.rs runs the vector words the boot uses most (SHA-256, integer/float moves and conversions, UMAXV/UMINV, REV32) without the general decoder; jit.rs compiles FMOV between register files itself.
- Compiled pages are installed after at most 200,000 more instructions instead of at the end of the 8e6 run slice (JIT_WAIT).
- Same host, one after another, old core -> new core: from 8e9 43 -> 75 MIPS, from 3e11 44 -> 57 MIPS. State hashes identical at 3e9, 8e9 and 4e10, GPU frames identical at 2.15e10.
- The machine's memory layout changed (Jump, decoded pages). Portable snapshots restore on it; whole-memory snapshots need their own .wasm.
- Test for the paths a word can take: tools/paths_test.cjs.

## r171 (2026-12-22): pages compile on a worker, and compiled code without calls around memory accesses

- build/wasm_machine.cjs sends page modules to a worker, which calls every function once and sends the module back: V8's compile time (about 1 ms a page) no longer stops the emulator. The host answers `host_jit` with 2 and
  calls krnl_jit_ready between run slices. Node: worker_threads, KJIT_WORKER=0 = off. Without workers the page compiles as before.
- A memory access of a compiled page that misses the cache (about 1 in 1000) now leaves the page and the interpreter runs to the next branch. Before, every access had a call to the interpreter next to it, so V8 kept
  the registers around all of them on the stack. Accesses that share a lookup need no check of their own any more.
- pages.rs: the loop's handlers call nothing; everything else goes through one place at the end.
- Same host: from 8e9 about 53 -> 78 MIPS, from 3e11 57 -> 65. State hashes identical to the core before r170 at 3e9, 8e9, 4e10, 3e11; frames identical at 2.15e10; lockstep to 1.2e9.
- TRAP: the worker's calls must not trap. An out-of-bounds trap there crashes Chromium 159's renderer (Node does not mind), so its memory reaches as far as such a call looks (krnl_jit_span). Test changes of the JIT host in a browser.

## r172 (2026-12-22): the display's vsync interrupt was a storm

- makeDispVsync kept the AIC line (317) high until the next run slice even after the handler had cleared the status register, and then raised it again: 57 million interrupts for 2,741 vsyncs by 2.67e10, one every ~380
  instructions, so most of a boot with DISP_VSYNC=1 (the default of tools/frame_run.cjs) was interrupt handling. The line is a level: clearing the last status bit now lowers it. One interrupt per vsync since.
- First GPU frame of a boot from power-on: 1.7e10 instructions (with the storm: none by 2.67e10). Instruction counts of milestones in earlier vsync boots do not compare with new ones.
- Found with a profile of the running boot: more than half the host time was device accesses. AIC counts per interrupt are in m.dev.aic.ev.

## Timings of r170-r172 (2026-12-22)

Old = bad6d9f, new = r172, taking turns on the same 2.8 GHz host (about half as fast as the host of the 42.6 min boot), two runs each, same state hashes:

| stretch | old MIPS | new MIPS |
|---|---|---|
| power-on to 3e9 | 63, 64 | 56, 64 |
| 1.2e9 from 8e9 | 46, 48 | 66, 64 |
| 1.2e9 from 2e10 | 47, 48 | 72, 80 |
| 1.2e9 from 4e10 | 47, 52 | 70, 68 |

- Nothing gained before 3e9. The 43 -> 75 / 53 -> 78 in r170 and r171 are single runs; this table is the better figure.
- Power-on to the tenth GPU frame, DISP_VSYNC=1: old 940 s (5.0e10 instructions), new under 343 s (under 2e10), mostly r172.
- Power-on to 3e11 with r172: 4,171 s (69.5 min), 72 MIPS, 543 frames, no panic. Not comparable with the 42.6 min: another host, and that boot had the interrupt storm.
