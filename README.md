<div align="center">

# Krnl11\*

**A fake iPhone 11 that runs the *real* iOS kernel.**

The genuine iOS 14.8 `kernelcache` Mach-O — not converted, not recompiled —
executed instruction by instruction by a hand-written ARM64 interpreter,
with a fake boot chain (BootROM → LLB → iBoot) and emulated hardware
underneath it.

![iOS](https://img.shields.io/badge/iOS-14.8%20(18H17)-000000?style=flat-square)
![Device](https://img.shields.io/badge/device-iPhone%2011%20%C2%B7%20t8030%20(A13)-1f6feb?style=flat-square)
![Boot status](https://img.shields.io/badge/boot-launchd%20runs%20%C2%B7%20stops%20at%20MKB__INIT-yellow?style=flat-square)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey?style=flat-square)

[**▶ Live website**](https://a-user-of-python.github.io/fakedevice/) ·
[**Project state → HANDOFF-V5.md**](HANDOFF-V5.md)

</div>

---

## What is this?

Krnl11\* (formerly *FakeDevice* — *krnl* is the IM4P tag stamped on the
kernelcache; *11* is the iPhone 11 it performs) is a "fake device": an
ARM64 interpreter plus a model of the iPhone 11's hardware that boots
Apple's own XNU kernel exactly as shipped. Nothing about the kernel is
patched, translated ahead of time, or faked — every fix lands in the
*environment* (boot data, device tree, MMIO models, instruction
semantics), so what you see is the kernel's real behavior.

The kernel binary itself is **not** in this repository — it is Apple's.
See [`kernelcache/PROVENANCE.md`](kernelcache/PROVENANCE.md) for exactly
which kernel is used and how it was obtained.

## Where the boot stands

*Artifact-backed state as of 2026-12-09. Frontier numbers (fNNN, rNN)
refer to entries in the durable log [`build/STAGE5-LOG.md`](build/STAGE5-LOG.md).*

| | |
|---|---|
| **Kernel boot** | **Done.** The kernel finishes its own initialization and hands over to launchd |
| **Storage** | **Done.** NVMe queues served from the real 14.8 root filesystem image inside a synthesized GPT, so the kernel finds `disk0s1` as on a device |
| **Root filesystem** | **Mounts, all 7 volumes.** System (`AzulSecuritySky18H17.N104N841OS`) plus the 6 data volumes authored into a copy-on-write overlay (`tools/author_volumes.py`) |
| **Writes persist** | **Proven.** A boot's writes land in the overlay and a second boot adopts them (f559–f561) |
| **launchd** | **Runs.** pid 1 execs the real `/sbin/launchd`, the dyld shared cache loads, MSUEarlyBootTask runs, FIPSPOST_USER passes |
| **Keybag + effaceable** | **Working.** Effaceable storage holds BAG1 / Dkey / EMF! lockers; `systembag.kb` opens in the SEP model; MKB_INIT completes (r47–r53) |
| **launchd boot** | **Continues the system boot.** CASP fixed in both cores (launchd's SIGSEGV, r54–r55), BRK delivered to EL1 (r56), SEP tag 25 answered (r57); "Early boot complete. Continuing system boot." and launchd spawns the system daemons |
| **Shell** | **Works.** `krnl11#` prompt on the console at ~3.3e9 instructions; real iOS tools run (`/bin/df`, `/usr/bin/vm_stat`, …). Open: `ps` shows no rows, `mount` hangs (r60). Usage: [`shell/USAGE.md`](shell/USAGE.md) |
| **Display** | The boot chain hands the kernel a real 828×1792 framebuffer in `boot_args.Video`, as iBoot does. The unmodified kernel's video console draws into it, and the site shows it live in **Screen**. Choose *Screen* as the console target to watch the verbose boot drawn on the display ([example](docs/screen-verbose.png)) |
| **SpringBoard** | The SpringBoard process launches (pid ~58 in `ps -A`) but cannot draw yet. The display controller is being modelled: the real display nodes (`disp0`, `dart-disp0`, `mipi-dsim`/`lcd`, `/product`) are mirrored, and Apple's display driver (AppleCLCD / IOMobileFramebuffer) now gets through boot checks, tunables and power-on programming (about 3,200 register accesses). It currently stops at panel timing (`videoClock is 0`: an h_total of 1118 that matches no known panel). After that come the panel link, vsync interrupts, and the GPU (AGX) that SpringBoard's rendering needs |
| **zsh** | Not ported yet. Building it needs an iOS libSystem sysroot (an SDK the user supplies locally, never committed) or a freestanding libc for our syscall layer. Until then the shell is the small `/usr/libexec/ksh` |

**Why the SEP is the wall:** MobileKeyBag needs the Secure Enclave
Processor. The emulator models the SEP's behavior: it has to answer the
mailbox and RTKit conversation, and keep key state that is real state
(a keybag created in one boot must open in the next). Nothing is
planted or patched in the kernel to get around it.

The complete, current state and the work plan live in
[**HANDOFF-V5.md**](HANDOFF-V5.md). Earlier handoffs are kept for history
(`HANDOFF.md`, `HANDOFF-V2.md` … `HANDOFF-V4.md`).

### What the emulated hardware covers

| Block | Model (`build/devices.js`) |
|---|---|
| AIC | Interrupt controller: masks, pending, IPIs, timers |
| PMGR | Power-state registers that read back what the kernel writes |
| RTKit IOPs (ANS2, SIO, PMP, SMC, SEP) | Mailbox handshake: HELLO, EPMAP, power state, ping, plus per-app endpoints |
| SEP (sepOS model) | Boots the firmware image from the Preboot volume; endpoint discovery; keystore (sks, EP 8) codecs with the SHA-256 header checksum; negotiate and refkey create answered (P-256 keypairs under the model's own device key) |
| SMC | SRAM window, key reads answered "not found" |
| NVMe (ANS2) | Admin and I/O queues, PRP lists, MDTS 1 MiB, read-only image + COW overlay, synthesized GPT. 7 namespaces typed from the device tree (root, firmware, syscfg, control bits, NVRAM, effaceable, …); namespaces 2–7 writable and persisted in the overlay |
| AES | Command FIFO parser, FLAG completion interrupt, FIFO status (the IOAESAccelerator self-test passes) |
| Everything else in the ADT | Logged register windows with pack-defined reset values |

These models drive the headless Node harness and the website. The website also has a debug dashboard: CPU, MMU/TLB, trace ring, JIT hot blocks, NVMe, volumes and SEP state.

## How it works

**Everything is separate.** The apps ship as a shell + an emulator core.
No kernel and no machine definition are baked in — the machine arrives
as two files:

1. **Translator pack** — [`build/translator-pack-iphone11.json`](build/translator-pack-iphone11.json)
   (schema in [`build/PACK.md`](build/PACK.md)): a JSON data file
   defining the machine — memory map, load bases, UART, CPU topology,
   device tree, `boot_args` layout. The web core and the native Swift
   core consume the same pack, so they cannot drift (`packcheck`
   proves they agree).
2. **Kernelcache** — the iOS 14.8 (18H17) kernel for iPhone 11,
   Apple's binary, never hosted here.

**First run is autonomous.** On first open, the app fetches both files
itself — no file hunting:

- the translator pack is downloaded from this repo and validated;
- the kernel is **extracted from Apple's own IPSW on Apple's CDN**: the
  app resolves the iOS 14.8 IPSW via the ipsw.me API, range-requests
  only the ~16 MB kernelcache entry (not the ~6 GB IPSW), inflates it,
  unwraps the IM4P, LZFSE-decompresses it, and files it **only after**
  its size (46,748,272 bytes), Mach-O magic, and SHA-256 match the
  known 14.8 build.

Manual import of a kernelcache and a pack is always available as the
fallback (and is how other iOS versions will be tried later).

**A backdoor console** (web page and app) gives open access to the fake
phone: inspect and patch memory and registers, set breakpoints,
single-step, and type into its serial port.

**A JIT** (block compiler to JS) runs the same kernel byte-identically,
checked by differential and lockstep harnesses (`test_jit.cjs`,
`lockstep.cjs`). **A Rust/Wasm core** (`wasm/`, loaded by
`build/wasm_machine.cjs`, `CORE=wasm`) is the fast path: a fresh boot
to MKB_INIT takes about 90 seconds.

## Deliverables

| Form | Status |
|---|---|
| **Website** — the emulator in a browser tab | [Live](https://a-user-of-python.github.io/fakedevice/) |
| **iPad app** — native Swift core, no JavaScript | v1.2 released. The v1.3 kernel-boot gate is met; the release waits on the usable shell (HANDOFF-V3 Parts A–C) |
| macOS app | Dropped — website + iPad only |

The native Swift core was in sync with the reference core through
frontier 34. Syncing the later frontiers (storage, overlay writes, the
SEP device model) is Part C1 of HANDOFF-V3.

## Roadmap

Stages in the order the boot depends on them. Each one unblocks the next.

| Stage | Goal | State |
|---|---|---|
| 0 | Foundation: interpreter, boot chain, translator pack | ✅ Done |
| 1 | Kernel boot to launchd | ✅ Done |
| 2 | Storage + root filesystem: NVMe, all 7 APFS volumes mount, writes persist | ✅ Done |
| 3 | launchd starts: shared cache, mount phases, MSUEarlyBootTask, FIPS POST | ✅ Done |
| 4 | SEP keystore: firmware boots, sks codecs, negotiate, refkey (P-256) | ✅ Done (r41a–r43) |
| 5 | **System keybag**: effaceable lockers, `systembag.kb`, the SEP's load-bag / special-bag ops | ✅ Done (r45–r53); class keys / user bags still to model |
| 6 | launchd init completes: LaunchDaemons load, system daemons start | 🔄 Daemons spawning (r55–r58) |
| 7 | **Shell**: `krnl11#` prompt on the console, the acceptance transcript, real tools | ✅ Prompt + real tools (r60); `ps`/`mount` follow-ups |
| 8 | Bootable UI: display, GPU, touch models → backboardd → SpringBoard | 🔄 **Next frontier** |
| 9 | An app running on it | ⬜ |
| 10 | Productize: website + iPad app releases, Krnl11\* rename everywhere | ⬜ |

After 14.8 boots end to end, the same machine steps up through newer
iPhone 11 kernels.

## Layout

- `build/` — the web implementation and reference core, with its test
  harnesses:
  - `emu.js` — the emulator core: ARM64 interpreter (integer +
    AdvSIMD/FP), the kernel's own page tables walked for translation,
    exception delivery, paged sparse RAM, t8030 UART + MMIO models.
  - `boot.js` — the fake boot chain (`stageBootROM` → `stageLLB` →
    `stageIBoot`), Mach-O loader, `boot_args` and ADT builders.
  - `devices.js` — device models (AIC, PMGR, ANS2 storage, SEP, and others).
  - `translator-pack-iphone11.json` + `PACK.md` — the machine
    definition as data (see above).
  - `STAGE5-LOG.md` — the durable boot log: every frontier, hypothesis,
    and verdict.
  - `snap.cjs`, `run.cjs` — the headless Node harness: boot or resume
    from a snapshot, stream the UART to `runs/<tag>-uart.log`, and save a
    snapshot every 500M instructions.
  - Tests: `test_emu`, `test_simd` (30 checks), `test_single`,
    `keytest`, `adtcheck` (ADT parse-back), `packcheck` (19 checks),
    `test_jit` (JIT vs interpreter), `lockstep`.
- `tools/` — investigation tools. Python: `ipsw_entry.py` (range-download
  one IPSW entry), `udif_extract.py` (APFS partition out of a DMG),
  `apfs.py` / `apfs_cat.py` (container reader, file extractor),
  `author_volumes.py` (authors the 6 data volumes into the overlay;
  `--krnl11-sh` also places the shell), `sys_insert.py` (adds a file to
  the System volume's tree),
  `dis.py` / `xref.py` / `strref.py` (kernelcache disassembly,
  cross-references, string references). Node: `bp_regs`, `bp_mem`,
  `bp_args` (breakpoint probes), `snap_before` (snapshot just before a
  UART line appears), `probe_nvme`, `probe_undef`, `probe_fault_page`,
  `trace_fn`, `trace_thread`.
- `shell/` — **krnl11-sh**, the device shell: source, build script,
  trust-cache tool, launchd job, host tests. See `shell/README.md`.
- `wasm/` — the Rust/Wasm emulator core.
- `docs/` — the website (`index.html`) and its translator pack copy.
- `kernelcache/` — `PROVENANCE.md` only. `kernelcache.raw` is
  git-ignored and never committed. `rootfs/` (the root image and
  overlay) and `runs/` (logs and snapshots) are git-ignored too.
- `native/` — the iPad app: a SwiftUI shell hosting **FakeDeviceCore**,
  the native Swift emulator core (the same sources compile into the app
  and into the SwiftPM package whose `fakedevice-check` harness
  acceptance-tests them headlessly). See `native/README.md`.
- `HANDOFF-V5.md` — the current handoff: proven state, the work plan,
  and the hard rules.

## Building and running

The website core is generated from `build/`. After any change to
`emu.js`, `simdx.js` or `boot.js`, run:

```sh
cd build
node build_site.mjs
```

Tests:

```sh
cd build
node test_emu.mjs
node test_simd.mjs
node keytest.mjs
node adtcheck.mjs
node packcheck.mjs
node test_jit.cjs
```

To run the headless boot you need, locally and never committed,
`kernelcache/kernelcache.raw` (see `kernelcache/PROVENANCE.md`) and
`rootfs/rootfs-18H17.img` (the Apple_APFS partition of the 18H17 root
filesystem DMG, from `tools/ipsw_entry.py` + `tools/udif_extract.py`).
Then:

```sh
mkdir -p runs && cd runs
JIT=1 node --max-old-space-size=12000 ../build/run.cjs b1 3000000000
```

Or the fast core with the shell placed (see `shell/README.md`):

```sh
CORE=wasm node tools/ksh_boot.cjs
```

The JIT runs at roughly 3–6 M instructions/s. The root mount happens
at about 0.9 G instructions.

The repo also ships a [CodeGraph](https://github.com/colbymchenry/codegraph)
MCP config (`.mcp.json`, version pinned, telemetry off) for code
navigation in agent sessions. Its index stays local (`.codegraph/`).

## Rules the project runs by

- **The kernel is never patched or faked.** Fixes land in the
  environment only; results are the kernel's real behavior. Any
  boot-time policy patch would have to be logged and approved; none
  has been used.
- **No milestone is declared from an instruction count alone** — a
  quiet kernel is a hypothesis, not a boot. Milestones are claimed only
  when the boot's own logs and artifacts prove them.
- **Apple's binaries are never hosted here.** The kernel, root
  filesystem, and SEP firmware travel Apple → device directly.

## License

All rights reserved — published for viewing only. See `LICENSE`. The
iOS kernelcache used with this project is the property of Apple Inc.
and is not included here.
