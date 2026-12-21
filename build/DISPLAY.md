# Display path notes (2026-12-10, display thread)

Rebuild traps found while recreating assets in a fresh container (see README "Rebuilding the boot assets"):
- `rootfs/sep/sep-firmware.n104.RELEASE.im4p` (raw im4p, `tools/ipsw_entry.py Firmware/all_flash/sep-firmware.n104.RELEASE.im4p`)
  must exist next to the authored `sep-firmware.img4`, or `snap.cjs` boots without SEP firmware and panics in
  `AppleSEPFirmware::_setupMemoryRegion` at ic 2.05e9.
- The boot is sensitive to the run slice: `tools/checkpoints.cjs` now takes `SLICE=<insns>` (default 5e6). With the kb overlay,
  slice 5e6 reaches krnl11# at 3,970,469,207; 5e7 reaches it at 4,251,029,297; 4e6 panics in AGXArmFirmwareMapper::waitForAccelerator
  (1.4926e9); 1e7 and 2e7 panic in `RTBuddy(GFX)::_setManagedStateGated` ("GFX not started", the firmware RUN write lands right
  before the end of a slice and virtual idle time jumps past the 20 s timeout).
- dyld shared cache slide is 0 in these boots (stub addresses are the unslid ones: posix_spawn 0x1c0b1dee0, exit 0x1c0b1cf40).
  BACKBOARDD.md's 0x12484000 slide did not match; check with the lr values from tools/syscall_census.cjs first.

Findings:
- `com.apple.iomfb_fdr_loader` is `IOMFB_FDR_Loader --launchd_boot` (RunAtLoad, LaunchOnlyOnce, no dependency edges). It reads
  display calibration through libFDR (strings: "Failed to get IOMFB service", "ADCLLoadAll", "Parser data validation failed"), i.e.
  manufacturing FDR data this machine never has. Its exit(1) is very likely benign.
- com.apple.backboardd: RunAtLoad+KeepAlive as `mobile`, MachServices only. SpringBoard: LimitLoadFromHardware osenvironment=[diagnostics].
- In a shell-snapshot boot (kb overlay, 5e6 slices) the posix_spawn log to 7e9 shows only on-demand xpcproxy launches (cfprefsd,
  ReportCrash, aggregated, runningboardd, lsd, powerd, MTLCompilerService, coreduetd, passd, nanoregistryd, mobileassetd ...). Neither the
  FDR loader, backboardd, SpringBoard nor configd is spawned through 7e9 (so this boot does not even start the RunAtLoad loader).
- Running `/usr/libexec/backboardd` by hand from krnl11# (tools/disp_probe.cjs) stays alive through 2e9 insns, prints nothing and the
  framebuffer at PA 0x900000000 stays empty (it is also empty without it: with serial=3 the kernel console does not draw there).
- Tool: `tools/disp_probe.cjs <snap> <cmd> <budget> <outPrefix>` (types a shell command, reports framebuffer lit pixels every 5e8, SAVE=<snap>).

## Display scanout model (build/devices.js makeDisplay, tools/disp_test.cjs)
- `machine.dev.display`: `present(pa, stride, w, h, fmt)` copies a guest surface into the page framebuffer (PA 0x900000000), `testPattern()`,
  `clear()`. Inert unless called; boot unchanged (shell at 3,970,469,207, GFX_MBOX=1, 5e6 slices, re-verified).
- Opt-in register block (`DISP_SCANOUT=1` or `opts.displayScanout`) at PA 0x23ff00000 commits a surface by MMIO writes (offsets in the source).
- The real AppleMobileDispH12P swap registers are NOT mapped yet: disp0 is still a logged window, so no guest frame reaches this path yet.
  Next step once backboardd stays up: watch disp0 writes at a swap and map the layer address registers to `present`.
- Page: "Draw display test pattern" / "Clear screen" buttons under the screen (work before booting). Screenshots in project files ui-redesign/display-test/.
- `node tools/disp_test.cjs` checks the model without booting.

## Boot logo (build/ibootim.js, 2026-12-10)
- The real logo is Apple's own asset from the IPSW: `Firmware/all_flash/applelogo@1792~iphone.im4p` (11,571 B via tools/ipsw_entry.py), IM4P-unwrapped
  (pyimg4) to `runs/applelogo.ibootim` (11,525 B, iBootIm, lzss, gray+alpha, 162x198). Never committed.
- iBoot draws it into the framebuffer before the kernel runs; the emulator starts at the kernel, so this is the host-side iBoot role:
  Since 2026-12-21 there is one mode: every boot is graphics mode (boot_args.Video display=1, FRAMEBUFFER_N104.display) and starts with the
  logo. Node: snap.cjs reads rootfs/applelogo@1792~iphone.im4p (or BOOT_LOGO=<file>; IM4P or raw iBootIm). Page: the logo comes from the
  dropped IPSW once and is kept in localStorage (fakedevice.bootlogo), so it is on the phone screen as soon as the page opens. FB_GRAPHICS is gone.
- `tools/fb_png.cjs <snap|-> <ic> <out.png>` writes the framebuffer as PNG. Screenshot: project files ui-redesign/display-test/boot-logo.png.
- Page integration (reading the logo from the visitor's IPSW) is not done.

## Cold boot past the shell on main c5e1c1f (5e6 slices, kb overlay, GFX_MBOX=1; tools/long_run.cjs, 4e10 insns in ~25 min)
- backboardd is exec'd at ic 3.574e10, 4.762e10, 5.18e10 (tools/spawn_argv.cjs; dyld stub 0x1c0b1dee0 works with slide 0 here). SpringBoard is never spawned.
- Between 3.5e10 and 4.8e10 no backboardd exit()/pthread_kill/abort_with_payload is seen by tools/proc_stub.cjs (needle backboardd), so it is killed
  another way (signal from an EL0 fault, kernel kill, or the needle misses): next step is the kernel side (proc exit reason / EXC_BAD_ACCESS).
- disp0, dart-disp0, dapf-disp0 logged windows are byte-identical between the 3e10 and 4e10 snapshots (tools/disp_regs.cjs): nothing has touched
  the display after boot-time init, framebuffer has 128 lit pixels (the kernel text cursor). No swap registers to map yet.

## SpringBoard DOES launch (2026-12-11, cold boot, kb overlay, SLICE=6e6)
- launchd (asid 4) posix_spawns `/System/Library/CoreServices/SpringBoard.app/SpringBoard` directly (no xpcproxy, so label-based logs and
  the old 3.5e10+ windows missed it) at ic 3.2389e9; backboardd goes through xpcproxy at 3.333e9. SpringBoard's first instance (asid 24 in that boot)
  runs without exit, abort or odd exceptions through at least 1.6e10 (touches /var/mobile/Library/Caches/MappedImageCache, WallpaperColorBoxesCache at 5.35e9).
- The LimitLoadFromHardware osenvironment=[diagnostics] guess is wrong: launchd reads sysctl hw.<key>; the kernel fills hw.osenvironment only from
  /chosen osenvironment, which our ADT does not have, so SpringBoard is not excluded (verified by the spawn itself).
- Tools: `tools/proc_events.cjs <snap> <from> <end> <pathNeedle>` follows the spawned process (QUIET=1, ASID=<hex> to follow a known asid);
  `SYS=244 tools/bbd_kill.cjs` now prints argv. Probing early boot from a snapshot is slice-sensitive: a 2e9 snapshot restored with 2e5 slices
  diverged into a SEP ROM timeout panic; a cold boot snapshot at 3.0e9 (long_run every=3e9) restored fine.
- Remaining wall to a frame (from STAGE5-LOG r122, not re-verified here): gputest clear commits and returns status 5 and draws nothing, because no GPU
  model executes the submitted render yet (the offline AGX raster model is not wired to the firmware path), and disp0 swap registers are not mapped.

## What SpringBoard and backboardd wait on (traced 2026-12-11, cold boot kb overlay, SLICE=6e6; tools/proc_events.cjs with MSG=1)
- SpringBoard (asid 24 in that boot): runs from 3.24e9, reads prefs/cfprefsd, RunningBoard handshake at 5.44e9, looks up
  com.apple.backboard.system-app-server at 5.60e9 and sends its registration (idleInterval, bundlePath SpringBoard.app) at 5.70e9. After that it only blocks in
  mach_msg receive (one wake-up per ~7e8 insns at 3.0e10). It is waiting on backboardd, not failing.
- backboardd (asid 51; exec at 3.50e9, first runs 5.0e9): opens the HID event system, IOMobileFramebuffer, matches AGXAccelerator/IOAcceleratorES, and compiles
  Metal shaders through MTLCompilerService until ~1.2e10; loads ProgressUI apple-logo@2x at 1.56e10 and AccessibilityBundles at 1.9e10; silent (idle) 2.0e10-3.5e10.
- Inference (not yet verified): the display controller has no interrupt/vsync or swap-complete model (grep: nothing in build/devices.js; disp0 is a logged window), and the AGX
  path executes no render, so backboardd's render loop never gets a display tick or a completed frame and SpringBoard stays blocked on it.

## IOMFB vsync model (2026-12-11, display thread; opt-in DISP_VSYNC=1, DISP_VSYNC_START=<ic>, DISP_VSYNC_PERIOD=<insns, default 4e6>)
- Found by raising each disp0 AIC line (tools/disp_irq_probe.cjs) and logging the registers the kernel reads (tools/disp_mmio.cjs): the IOMFB ISR (kernel 0xfffffff0098b2d14)
  reads status at disp0#0 +0x45818, acks by writing the bits to +0x245818 (write alias, NOT +0x45818), bit 20 = vsync (stores a timestamp, calls two virtual methods),
  bit 19 = another event. build/devices.js makeDispVsync sets bit 20 every period and pulses AIC irq 317 (lowered after 3e5 insns).
- Starting it at power-on stalls IOMFB init (console stops at "updateFrequencies"); from ic 4.5e9 (after the shell) it is fine: ISR runs once per period and acks.
- Effect (cold boot, kb overlay, 6e6 slices, vsync from 4.5e9): backboardd is no longer silent after 2e10: at 2.4e10-2.6e10 it starts CAWindowServer / TouchDeliveryPolicy services and talks to RunningBoard
  at 3.6e10. Still NO display swap register writes through 3.7e10 (only the ISR reads, plus one DART TLB flush), framebuffer still 128 lit pixels. So vsync alone does not produce a frame.
- Not verified: what backboardd is waiting on now. Likely the GPU render of its first frame (see GPU thread); the swap registers can only be mapped once a real swap happens.

## IOMFB swap path without a GPU: `fbtest` (2026-12-11, display thread)
- `shell/fb.h` adds a krnl11-sh builtin `fbtest`: CoreFoundation + IOSurface + IOMobileFramebuffer via dlopen, fills a 828x1792 BGRA IOSurface (stride 832*4: IOMFB requires 64-byte aligned rows,
  828*4 fails `verify_surfaces`), then GetMainDisplay -> RequestPowerChange(1) -> SwapBegin -> SwapSetLayer -> SwapEnd. All return 0 (swap id 2). Needs the entitlement classes
  IOMobileFramebufferUserClient etc. (added to shell/entitlements.plist; without them GetMainDisplay returns 0xe00002e2).
- Rebuild/boot loop: `/tmp/rebuild_boot.sh` equivalent = shell/build.sh, author_volumes (kb), author_effaceable, author_launchd_cache, long_run to a 4.2e9 snapshot; run
  `DISP_VSYNC=1 DISP_VSYNC_START=4.3e9 node tools/disp_swap_probe.cjs <snap> fbtest 8e9` (logs display-window MMIO) or `tools/kbp_cmd.cjs <snap> fbtest <budget> <kernel pc>` (kernel breakpoint hits with backtrace).
- Result: with the vsync model on, the accepted swap produces NO display register writes (only the ISR traffic: status 0x45818/0x45820, acks 0x245818/0x245820, and block-status reads 0x86000-0x86c00 for bit 19),
  and no framebuffer change. The kernel calls the frame-notify function (0xfffffff009935504, swap ids 1 and 2) synchronously inside the submit path. Display programming therefore does not go through MMIO writes we see:
  most likely IOMFB builds an "AppleRegisterStream" in memory that the display hardware (or its M3 coprocessor, UPTSQManager) executes; a DART TLB flush (dart-disp0 w 0x34/0x20) appears much later (~1.2e10 insns after submit).
- Next: find the register-stream kick (the write that hands the stream to hardware) by watching kernel stores to the stream buffer / the swap function 0xfffffff009933ed8 ("Program swap failed") which was NOT reached (0 hits),
  i.e. the swap is queued but its programming step has not run; check what gates it (power-state change queue, UnifiedPipeline::queue_power_state_change, M3 mode change waiter).

## IOMFB power-on walls (2026-12-21, display thread)
- With `DISP_PIPE=1` (opt-in, build/devices.js) the disp0#0 window gets: pipe regs 0x50004+i*0x8000 (bit31) and 0x50080+i*0x8000 (828x1792), 0x48024 bit30 (mode query, method 0x98c69c8), 0x10000=0x307 (M3Hal "mcpu version", checked at 0xfffffff0098e6b30).
- Effects (verified in the boot UART): the device init method 0x98b13dc returns 1 (cec=1), the swap function no longer exits at 0x9936a90; the driver goes run mode 0->1->2, then 2->4 deferred, loads "APT M3 IMem 0x51bc / DMem 0x351c", programs RT bandwidth, clears M3 reset.
- Why swaps are still not programmed: the swap path needs IOMFB power state (device obj+0x1bdc >= 2, tested at 0x98b2f5c) and that is only set by 0x98ba600 (called at boot with 1). The 2->4 run-mode change waits for the display's APT M3 coprocessor (memory at PA 0x23bc2c000 region, irqs RdIrq 2 / WrIrq 0) to start; nothing models it yet.
- Probes: tools/kstep_cold.cjs <pc> 4.2e9 N (cold boot single-step), tools/kbp_cmd.cjs (hit counts on snapshot), /tmp-style kernel disassembly via capstone.
- Update (same day): with the M3 version seeded the 2->4 run-mode change no longer errors and the driver continues boot. fbtest's RequestPowerChange(fb,1) returns 0 but the kernel power setter 0x98ba600 (and its wrappers 0x98b6404, 0x98ba424 and their callers) is never entered after boot, so the device obj+0x1bdc stays 1 (set once at boot) and the swap gate 0x98b2f5c (+0x298 needs >=2) keeps returning 0 -> swap not programmed. Next: find which IOMFB user-client method RequestPowerChange maps to and why it does not reach 0x98b6404 (deferred/command gate?).
- Power gate details (2026-12-21): device obj (x0 of 0x98b2f5c, ffffffe4cca98000 in these boots): +0x1bdc current state (1), +0x1be4 pending state (-1 = none; written at 0x98b6550 inside 0x98b6404, applied by 0x98ba424 which is gated by byte +0x1c71 and calls 0x98ba600), +0x1c70 = shutdown flag (set by 0x98af8a0/988, makes 0x98bf748 return 0xe00002c7). Nobody writes +0x1c71 by movz-offset/[x,#0x1c70] forms; likely written with an stp/strh or in another kext path. Ideas: (1) memory write watch to find the +0x1c71 writer, (2) trace the kernel syscall made by IOMobileFramebufferRequestPowerChange (fbtest 'power' step), (3) check IOKit PM: IOMFB may need to be in a PM tree whose parent requests state 4.
- Run recipe: DISP_PIPE=1 for both cold boot and probes; rebuild overlay after each merge of main that rebuilds shell (AMFI "ksh has no CMS blob" means the overlay is stale): `bash` the steps in memory note fakedevice-backboardd-death / see commit history.
- Write watch result (2026-12-21, tools/kwatch_cold.cjs, kwatch_snap.cjs, kbp_arg.cjs, disp_rdbt.cjs): device obj+0x1c71 is a "timings enabled" byte: 0->1 at ~1.53e9 (boot power-on), cleared at ~3.94e9 inside UnifiedPipeline::enable_timings_gated(bool) (0x9930adc) because set_target_run_mode fails. UART: `UPTSQManager::request_normal_mode: switch to normal mode failed with 0xe00002d6` (timeout), `run mode change timed out`. So the wall is the display APT M3 coprocessor: after "clearing M3 reset" the driver asks it to switch to normal mode and polls disp0#0 regs 0x10030 / 0x10038 (reads return 0 forever) after writing 0x21003c=0x20001 / 0x210030=0x20001 (the +0x200000 write alias). Code: poll loop lr 0x98e6e98 (func ~0x98e6ae8 region), command writes from 0x98dcfc4/0x98dd008 (via 0x98dddb4, 0x98baca0 <- 0x98ba53c <- 0x9936a18 = the swap function). Next: disassemble 0x98e6e00-0x98e6ee0 to learn the status bits the poll expects, then model the M3 reply in devices.js (opt-in, with DISP_PIPE=1).
- Determinism note: snapshot-restore + different run slice sizes change when the M3 poll happens (timing-sensitive); use the same slice (1e6) for probes that must match.
- M3 handshake attempt (2026-12-21): opt-in model in devices.js (DISP_PIPE=1): writes to 0x210030/0x21003c (+0x200000 alias, bit0 = request) make 0x10030/0x1003c read 0x20001 (bit17 done) until a write with bit0=0. Verified in the mmio log that the driver now sees the ack and proceeds, BUT UPTSQManager::request_normal_mode (0x9880264, entered from 0x98bf734 <- 0x98baa7c <- 0x98ba53c <- 0x9936a18, i.e. at the first swap) still returns 0xe00002d6 immediately from its implementation object's vtable+0x10 method ([tsq+0x10] object, not the M3Hal_v1 vtable at file 0xa49db0, whose slot 2 is a constructor-like fn). Unknown implementation class yet.
- Probe quirk: kernel bp at some function entries never fires in kbp_cmd/kstep (0x9880264, 0x98bf734) although mid-function ones do (0x98802cc); use mid-function pcs and the return-address trick (bt of a later hit).
- Cross-thread finding (boot thread, 2026-12-21): with DISP_PIPE=1 backboardd submits NO GPU job through 8e10 insns; without DISP_PIPE the driver stays in its software-completion mode and backboardd submits full-screen 900x1792 TA+3D frames at 1.49e10/1.95e10. So the opt-in display models cost the render path. Recommendation: keep default (software-completion) mode and implement scanout from the swap record: the IOMFB swap in that mode never touches HW, but the layer's surface address sits in the driver's swap structures (frame-notify fn 0x9935504 / swap fn 0x99368fc); an emulated display controller can read the real rendered surface from there. This shows only real pipeline output.
- Scanout-from-swap findings (2026-12-21, tools/swap_find.cjs; default mode, no DISP_PIPE): fbtest's surface sits in guest RAM at PA 0x8491bbc00 (rows 0xd00 apart, found by scanning RAM for the row boundary bytes). Nothing in RAM references that PA (as u64, page, or 4K/16K PFN) and no display-DART PTE maps it, even 1.4e10 insns after the swap; the swap ring in the IOMFB object (16 entries x 0x34 at obj+0xe88, id first) holds only ids. So in software-completion mode the driver never hands the surface address to anything an emulated display controller could read; the IOSurface id -> surface lookup would have to be done in kernel structures (IOSurfaceRoot) from the swap request. Cheaper honest alternative: present backboardd's final render target (GPU read-back, build/agx_tex.js G12Surface + XR10 -> 8-bit) which is what the swap would carry.
- GPU render target presenter (2026-12-21): build/gpu_present.js (hook: 2 lines in build/coproc.js after the GPU-draw attach). Opt-in `GFX_PRESENT=1` with `GFX_DRAW=1 GFX_SHORTCUT=1` (no DISP_PIPE). After the guest completed a job (agx_shortcut signalled it) that agx_draw drew into a target >= 800x1700, the target is read back from guest memory (twiddled BGRA10_XR, 32x32 Morton tiles), converted to 8 bit and written to the page framebuffer (PA 0x900000000, left 828 columns of the 900-wide target). Labelled "GPU render target", not scanout. Verified: cold boot (kb overlay, SLICE 6e6) with the three switches: fb lit pixels 128 -> 13054 by 1.6e10; tools/fb_dump.cjs <snap> <png> shows backboardd's Apple-logo boot frame (white logo on black), saved at /mnt/project-files/display/gpu_rt_1.6e10.png. Limits: not tied to the swap record (software-mode swaps expose no surface address), newest screen-sized target wins; stale-job-record frames from the draw thread's known bug can repeat; page switch not wired yet (Node env only).
- Page switch (2026-12-21): docs/index.html has the checkbox "Show GPU render target on the phone screen (not scanout)" (id gpupresentbox, default on, passed as opts.gpuPresent next to gpuShortcut/gpuDraw); build_site.mjs now bundles build/gpu_present.js; the boot log line and the "gpudraw" report show "screen: GPU render target (... NOT display scanout), frames shown N, last WxH at icount". Verified only that the page loads headless with the checkbox and module present (no in-browser boot here: no assets/IPSW). Node-verified frame: see the 1.6e10 Apple-logo PNG above.
- (2026-12-21, after shortcut removal 50bbba2) The presenter is now automatic: attached whenever GPU drawing is (build/coproc.js gate is `g.draw` only; GFX_PRESENT=0 / opts.gpuPresent=false only for tests); no page checkbox, no separate mode. It presents from g.draw.onFrame. Without the shortcut no GPU job reaches the firmware rings through 2.2e10, so no frame appears until real GPU completions exist (other thread). Run slice is now 8e6.
- Screen size (2026-12-21, r144): `machine.dev['disp0#0']` now starts with layer 0 on (+0x50004 bit31) and its size +0x50080 = 828<<16|1792, the state iBoot leaves after drawing the logo. The IOMFB size query reads
  that layer. Before, it read 0 and the driver used the panel timing's active width, 900 (its own table for DisplayTarget5: 900x1792, register +0x4603c), so iOS drew 900 wide and the picture sat 36 pixels too far right.
  Now backboardd's surfaces are 828x1792 and the logo spans x 350..479. DISP_PIPE=1 had the two halves swapped (1792x828 surfaces). Needs a cold boot; first frame at ~1.62e10. The earlier
  "no GPU jobs with DISP_PIPE=1" note predates job completion and was not re-tested.
