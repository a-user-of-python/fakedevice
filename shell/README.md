# krnl11-sh — the device shell

A small, freestanding POSIX-style shell for the emulated iPhone (iOS 14.8, 18H17). It is our own code: no Apple
bytes, no libc. It runs on the device as root from launchd and talks to the kernel only through raw syscalls
(`svc #0x80`), so it needs nothing from the dyld shared cache beyond dyld accepting the binary.

## What it does

- Runs real binaries from `PATH` (`/usr/bin:/bin:/usr/sbin:/sbin:/usr/libexec:/private/var/krnl11/bin`) with
  fork + execve. Built-ins exist only where a shell must own the job: `cd pwd exit export unset type help`.
- `echo`, `cat` and `ls` have fallback built-ins that run **only when no binary exists** on `PATH`. `type <cmd>`
  always says which one will run (external binary, shell builtin, or fallback builtin).
- Pipelines `a | b | c`, lists `;` `&&` `||`, redirection `<` `>` `>>` `2>` `2>&1` `>&2`.
- Quoting `'…'` `"…"` `\x`, expansion `$VAR` and `$?`, assignment `NAME=value`.
- Real exit codes (`$?`; 128+N for signal N). The prompt shows the last failure: `[1] krnl11# `.
- `sh -c 'command line'` for scripted use.

## Files

| File | What |
|---|---|
| `sh.c`, `sys.h`, `start.S` | the shell; `sys.h` is the only per-OS part (Darwin arm64 target; Linux x86-64 for host tests) |
| `libSystem.tbd` | link stub so the binary carries `LC_LOAD_DYLIB libSystem.B.dylib` (dyld requires it); nothing is imported |
| `build.sh` | builds `out/krnl11-sh` (arm64, ad-hoc linker-signed), `out/krnl11.tc`, and the host build |
| `build_tc.py` | prints each binary's CDHash and writes a v1 trust-cache module of them |
| `com.krnl11.sh.plist` | the launchd job: stdio on `/dev/console`, RunAtLoad, KeepAlive, root |
| `test_host.sh` | host test suite over the same source |

## Build, test, place

```bash
shell/build.sh
```

```bash
shell/test_host.sh
```

```bash
python3 tools/author_volumes.py rootfs/rootfs-18H17.img rootfs/volumes-ksh.overlay --krnl11-sh shell/out/krnl11-sh
```

```bash
python3 tools/author_effaceable.py rootfs/volumes-ksh.overlay --bag1-key-out runs/bag1.key
```

```bash
node tools/author_launchd_cache.cjs rootfs/rootfs-18H17.img rootfs/volumes-ksh.overlay runs/launchd-cache.cdhash
```

```bash
(cd shell && python3 build_tc.py out/krnl11.tc out/krnl11-sh --cdhash=../runs/launchd-cache.cdhash)
```

```bash
CORE=wasm node tools/ksh_boot.cjs
```

Placement puts the shell at `/private/var/krnl11/bin/sh` on the Data volume and the job at
`/System/Library/LaunchDaemons/com.krnl11.sh.plist` on System (`tools/sys_insert.py`; the 18H17 System volume has
no snapshots, so the live tree is what mounts). Boot injects `out/krnl11.tc` as module 1 of the serialized static
trust cache, next to the untouched IPSW module (`opts.extraTrustCache` in `build/boot.js`; `EXTRA_TC` in
`build/snap.cjs`). `tools/ksh_boot.cjs` waits for the `krnl11# ` prompt and types the HANDOFF-V5 acceptance set.

## Status

Built and host-verified. launchd on a release iOS reads jobs only from its signed cache, so the job is added to
`/System/Library/xpc/launchd.plist` (re-signed; `tools/author_launchd_cache.cjs`, the page does the same in the
browser) and the cache's cdhash joins `out/krnl11.tc` (`build_tc.py --cdhash=`). The kernel refuses exec from the Data
volume (EPERM), so the job runs the System-volume copy `/usr/libexec/ksh`. **It works:** `krnl11# ` on the console and
real iOS tools run (STAGE5-LOG r60). Open: `/bin/ps` lists no rows, `/sbin/mount` hangs.
