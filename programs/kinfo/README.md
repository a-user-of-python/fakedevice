# kinfo — a first program for the Krnl11* kernel

A small freestanding program for the emulated iPhone (iOS 14.8, 18H17), written to the exact
conventions of `shell/` in the fakedevice repo: no libc, no dyld, raw syscalls only
(`svc #0x80`, x16 = number, carry = error), ad-hoc linker-signed, admitted by CDHash in a
trust-cache module. Its load-command set is identical to the working `krnl11-sh` binary's.

## What it does

Prints what the kernel itself reports — nothing is hardcoded:

```
kinfo 1.0 - Krnl11* device report
sysname:   Darwin
nodename:  <the device's hostname>
release:   20.6.0
version:   Darwin Kernel Version 20.6.0: ...
machine:   iPhone12,1
pid:       <its own pid>
uid/gid:   0/0
time:      YYYY-MM-DD HH:MM:SS UTC   (from the kernel clock, gettimeofday)
epoch:     <seconds>
```

`kinfo -h` prints usage (exit 0); an unknown argument prints usage to stderr (exit 2);
a failed `uname` exits 1.

## Files

| File | What |
|---|---|
| `kinfo.c` | the program |
| `ksys.h` | its syscall layer, following `shell/sys.h` conventions (Darwin arm64 + Linux x86-64 host variant) |
| `build.sh` | mirrors `shell/build.sh`: clang + ld64.lld, `-e _main -adhoc_codesign`, `libSystem.tbd` stub |
| `build_tc.py`, `libSystem.tbd`, `start.S` | copied unchanged from the repo's `shell/` |
| `out/kinfo` | the iPhone binary (arm64, 33,552 B) |
| `out/kinfo.tc` | trust-cache module carrying its CDHash |
| `out/kinfo-host` | Linux host build of the same source |

CDHash of `out/kinfo`: `dd83fe2175b968ae9045a0dd1a6cbadcc1ba5d5d` — reproducible: two clean
builds produced the identical hash.

## Build

```bash
./build.sh        # needs clang + ld64.lld
./out/kinfo-host  # try it on the host first; same logic, Linux syscalls
```

## Place it on the device (same flow as the shell)

The kernel refuses exec from the Data volume (EPERM), and `krnl11-sh` runs from its
System-volume copy — so place `kinfo` the same way, on the System volume at a PATH location,
e.g. `/usr/libexec/kinfo` (PATH already includes `/usr/libexec`), using the repo's
`tools/sys_insert.py` route. Its CDHash must ride in the boot trust cache next to the shell's:
regenerate one combined module with both binaries —

```bash
python3 build_tc.py out/krnl11+kinfo.tc /path/to/krnl11-sh out/kinfo
```

— and inject that module the way `shell/README.md` describes for `krnl11.tc`
(`opts.extraTrustCache` / `EXTRA_TC`). Then at the prompt:

```
krnl11# kinfo
```

## Verification status

Host build runs and prints real values; arm64 binary verified as a thin Mach-O arm64
executable with LC_CODE_SIGNATURE and a SHA-256 CodeDirectory; CDHash reproducible.
**Not yet run on the device from here:** this machine no longer holds the rootfs image
(deleted 2026-12-08), so the on-device run belongs in the repo's `tools/ksh_boot.cjs`
environment, where the shell already boots to `krnl11# ` (STAGE5-LOG r60).
