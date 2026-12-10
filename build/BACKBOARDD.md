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
