# GFX firmware handshake notes (2026-12-10, speed thread)

## r118: the microPPL magic never landed because the firmware's boot tags pointed at the wrong pages
- The firmware (runs/agx/armfw_g12p.bin) parses boot tags (byte-reversed fourcc, u32 len, value) shipped zero in its image;
  the loader (build/coproc.js patchBootTags) fills them from pack.gfxCoproc.bootTags.
- Its microPPL init (fw VA 0xffffff80000315fc..0x31600) maps the page named by tag PplB, writes `0x4b1d000000000002`
  at [page+8] (`str x8,[x21,#8]` at fw VA 0xffffff8000031600) and uses GptB/GptS for its GPU page tables.
- The pack still had GptB = carve+0x200000 and PplB = carve+0x204000 from r97/r98. r99 moved ttbat/handoff to
  0x913000000 / 0x913004000 (gfx-handoff-base) without updating the tags, so the magic went to PA 0x910204008 and the AP's
  PPL validator ([handoff+8], handoff PA 0x913004000) read 0.
- Fix: bootTags GptB = 0x913000000, PplB = 0x913004000 (pack JSON x2 and BUILTIN_PACK; packcheck identical). Firmware alone
  (tools/gfx_run.cjs, GFX_START=1 GFX_ONLY=500000) now writes the magic at PA 0x913004008. Env override for experiments:
  GFX_TAGS='GptB=0x...,PplB=0x...'.
- The firmware's WFI at fw pc 0xffffff8000030b50 is its idle thread (the `svc #0` at 0x...342d8 is the scheduler yield),
  not a crash. a2i/i2a quiet = no work, normal.
- Result on the real boot (kb overlay, GFX_MBOX=1): shell at ic 3,970,469,207 (was 4,045,469,234: firmware state changes
  timing, older snapshots no longer match). gputest: the "UAT PPL: Invalid microPPL magic" panic at ~1.0745e10 is GONE.
  New later panic at ic 1.2998e10: "AGXSecureGart::unmap Timed out waiting for FW to process secure unmap after 150000041 ns"
  (caller 0xfffffff009336168). gputest still prints "gt: dev ... device 0x0 gt: no dev" (the Sandbox NotPermitted on the AGX
  service open is the other thread's item).
- Next frontier: the AP's AGXSecureGart::unmap posts a request for the firmware and waits for it to be processed; find the
  mechanism (shared page flag or mailbox message) and what the firmware's handler for it needs.

## Browser page: the GPU firmware core now runs in the page (2026-12-10)
- Cause of the page-only "AGXSecureGart::unmap Timed out waiting for FW to process secure unmap" panic (caller 0xfffffff009336168,
  shell prompt first): devices.js attached the firmware core only through `require('./coproc.js')` and a local file, neither of
  which exist in the page, so nothing answered the kernel's secure-unmap request. (Node always ran the core, with GFX_MBOX=1.)
- Fix: the page pulls `Firmware/agx/armfw_g12p.im4p` out of the dropped IPSW (attachIpswMedia), passes it as
  `attachDevices(..., { gfxFirmware, gfxMbox: true })`; coproc.js unwraps the IM4P itself and no longer needs Node Buffer/process/path;
  build_site.mjs embeds coproc.js + agx_hw.js as `__pageModules`, served by the require shim in browser_shims.js. Page run slice is
  5e6 (the validated size). No firmware in the IPSW = old behaviour (panic), logged in Setup.
- Verified: headless Chromium (Playwright) with the real 18H17 IPSW via the file input and the Boot button. Control (HEAD~ page):
  panics with the exact message after the shell. New page: "gfx coproc: RUN" at AP ic 1.54e9, shell, no panic through ic 4.4e10.
  Not verified: that backboardd/Metal render anything (separate wall).
