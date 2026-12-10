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
