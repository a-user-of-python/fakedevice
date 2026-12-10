# backboardd / userland spawn probe (2026-12-10)

Tools (all take a wasm snapshot; GFX_MBOX=1):
- `tools/bbd_boot.cjs`, `tools/bbd_cmd.cjs`: boot to an icount / type shell commands from a snapshot.
- `tools/bbd_spawnlog.cjs <snap> <maxic> <pcHex> [argIdx]`: logs each arrival at an EL0 syscall stub with the C string in x<argIdx>.
- `tools/bbd_exitbt.cjs <snap> <maxic> <pcHex>`: stops at a stub, prints user frames, stack strings and the main executable path.
- `tools/bbd_klog.cjs`: kernel log function breakpoint (args are os_log encoded; not useful as is).

Stub addresses (dyld shared cache 18H17, boot slide 0x12484000; unslid + slide): posix_spawn 0x1c0b1dee0, execve 0x1c0b1f674,
exit 0x1c0b1cf40, abort_with_payload 0x1c0b1ca9c, pthread_kill 0x1c0b1e32c, terminate_with_payload 0x1c0b1edf0. Extract the cache with
`tools/apfs_cat.py /System/Library/Caches/com.apple.dyld/dyld_shared_cache_arm64e rootfs/dsc/dsc` (20 s), map with `tools/dsc_addr.py`.
One breakpoint register only: run one stub per process (rotating, as rbp.cjs does, misses most events).

Findings (shell snapshot at 3.97e9, entitlement-signed shell, kb overlay):
- posix_spawn log to 8.77e9: 13 xpcproxy execs, daemons cfprefsd, ReportCrash (4.478e9, something crashed earlier), aggregated, coresymbolicationd,
  runningboardd, awdd, lsd, MobileGestaltHelper, powerd, coreduetd, MTLCompilerService x3 (from gputest), nsurlsessiond, dasd, ... 
  backboardd, SpringBoard and configd are NOT spawned in this run. The respawn seen by the other thread is not reproduced.
- Only exit() in 3.97e9-7.5e9: IOMFB_FDR_Loader exit(1) at 5.324e9 (display firmware data loader). No abort_with_payload / pthread_kill / terminate.

## IOMFB_FDR_Loader exit(1) at ic 5.324e9 (display firmware data loader)
- The display service exists: `ioreg -r -c AppleCLCD` in the live boot shows AppleCLCD (AppleMobileDispH12P) registered, matched, active. So the exit is
  not "no IOMobileFramebuffer service".
- Static analysis of /usr/bin/IOMFB_FDR_Loader (extract with tools/apfs_cat.py): the exit is the error helper at 0x100004880 (fprintf + exit(1)) called
  from main at 0x1000084d8 with the string "Could not open input file '%s'" (adr 0x10000e41f). The name comes from a global at 0x100014028.
- The open() / open_nocancel() log (tools/bbd_spawnlog.cjs, arg 0) up to the exit shows only CFPreferences paths and /etc/master.passwd, no display data
  file. So the loader was started in a mode whose input file is missing/empty (its modes: -F FDR, -i <file>, --fs reading /System/Library/Display/<dev>/N-*,
  --launchd_boot). Open question: which argv launchd gives it and which file it expects (likely a panel/FDR file we do not provide).
- Stderr is not captured (no write to fd 2 seen), so the path itself is unconfirmed.
- backboardd/SpringBoard/configd are not exec'd through 8.77e9. The other thread corrected their earlier "respawn" claim (stat/open only).

## Update: backboardd does start once the GPU wall is fixed (main 63249f2+)
- posix_spawn log from the 5.7e9 snapshot on current main: backboardd exec'd at ic 8.90e9, 1.296e10, 1.711e10 (about every 4.1e9 insns); SpringBoard never.
- Before 63249f2 the kernel spun in AGXFirmware::handleChannelErrorEvent (pc 0xfffffff009325b78) from ~8.3e9, which starved launchd (tools/bbd_sample.cjs).
- Caveat: in tools logs the ASID printed with a spawn is the caller (xpcproxy), not the new process. The exec'd backboardd runs under a new ASID (0x7c in the 8.9e9 run).
- That instance does NOT crash: no exit/abort/pthread_kill, no fatal exception, and it keeps showing sporadic activity (bbd_asid.cjs) through 9.85e9, mostly
  blocked. So the later spawns at 1.296e10/1.711e10 are either launchd restarts after a kill/timeout or the kernel killing it later; not yet determined.
- Next: identify what the live backboardd blocks on (mach_msg wait target / its pending services: com.apple.iohideventsystem, CARenderServer, backlightd) and
  what ends it before 1.296e10 (launchd check-in timeout? watchdog?). Tools: bbd_asid.cjs, bbd_exc.cjs (VBAR+0x400 hook; set FROM/ALL).
