<div align="center">

# Krnl11\*

**A fake iPhone 11 that runs the *real* iOS kernel.**

The genuine iOS 14.8 `kernelcache` Mach-O — not converted, not recompiled —
executed instruction by instruction by a hand-written ARM64 interpreter,
with a fake boot chain (BootROM → LLB → iBoot) and emulated hardware
underneath it.

![iOS](https://img.shields.io/badge/iOS-14.8%20(18H17)-000000?style=flat-square)
![Device](https://img.shields.io/badge/device-iPhone%2011%20%C2%B7%20t8030%20(A13)-1f6feb?style=flat-square)
![Boot status](https://img.shields.io/badge/boot-krnl11%23%20shell%20%C2%B7%20Metal%20device%20OK%20%C2%B7%20no%20SpringBoard%20frame%20yet-yellow?style=flat-square)
![License](https://img.shields.io/badge/license-see%20LICENSE-lightgrey?style=flat-square)

[**▶ Live website**](https://a-user-of-python.github.io/fakedevice/) ·
[**User manual → docs/MANUAL.md**](docs/MANUAL.md) ·
[**Project state → HANDOFF-V7.md**](HANDOFF-V7.md)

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

*State as of 2026-12-10, from the durable log [`build/STAGE5-LOG.md`](build/STAGE5-LOG.md)
(entries r1 … r118; "ic" = guest instructions executed). Anything not
listed here is not claimed.*

**In one line:** the real iOS 14.8 userland boots to the `krnl11#` shell,
the system daemons start, and a Metal client in the shell creates a GPU
device and completes a committed command buffer. **SpringBoard does not
render a frame yet, and no app runs.**

| | |
|---|---|
| **Kernel boot** | **Done.** The kernel finishes its own initialization and hands over to launchd |
| **Storage** | **Done.** NVMe queues served from the real 14.8 root filesystem image inside a synthesized GPT, so the kernel finds `disk0s1` as on a device |
| **Root filesystem** | **Mounts, all 7 volumes.** System (`AzulSecuritySky18H17.N104N841OS`) plus the 6 data volumes authored into a copy-on-write overlay (`tools/author_volumes.py`) |
| **Writes persist** | **Proven.** A boot's writes land in the overlay and a second boot adopts them (f559–f561) |
| **launchd** | **Runs.** pid 1 execs the real `/sbin/launchd`, the dyld shared cache loads, MSUEarlyBootTask runs, FIPSPOST_USER passes |
| **Keybag + effaceable + SEP** | **Working.** Effaceable lockers (BAG1 / Dkey / EMF!), `systembag.kb` opens in the SEP model, MKB_INIT completes (r47–r53). Class keys and user bags are still to model |
| **Daemons** | **Start.** After the shell prompt launchd keeps booting the stock daemon set (r117 saw xpcproxy exec runningboardd, configd, mediaserverd, backboardd; backboardd and configd respawn) |
| **Shell** | **Works.** `krnl11#` prompt on the console at ic 3,970,469,207 (with the GPU coprocessor on, `GFX_MBOX=1`) or 4,045,469,234 (older pack tags); real iOS tools run (`/bin/df`, `/usr/bin/vm_stat`, …). Open per the last notes (r60, not re-checked since): `ps` shows no rows, `mount` hangs. Usage: [`shell/USAGE.md`](shell/USAGE.md) |
| **GPU (AGX)** | **Device creation works; rendering from the booted system does not exist yet.** The GPU firmware runs in a coprocessor model; the UAT "Invalid microPPL magic" panic is fixed (firmware boot tags, [`build/GFX-HANDSHAKE.md`](build/GFX-HANDSHAKE.md)); the shell signed with an `iokit-user-client-class` entitlement opens the AGX service; `gputest` gets a Metal device, a queue, commits a command buffer and it completes with status 0x4 and error 0 (r118, `gputest` done at ic 8.57e9). An earlier run of the speed thread saw a later `AGXSecureGart::unmap` timeout panic; r118's run did not. Separately, an offline AGX pipeline (ISA decoder, shader interpreter, tiler/fragment, texture sampler) draws a first triangle from captured state ([`docs/agx-first-triangle.png`](docs/agx-first-triangle.png)); nothing the real kernel submitted has been rendered yet |
| **Display** | The boot chain hands the kernel a real 828×1792 framebuffer in `boot_args.Video`, and the kernel's video console draws into it; the site shows it in **Screen**. The display controller model (`disp0`, `dart-disp0`, `mipi-dsim`) got past the "videoClock is 0" stop (r73); how far the Apple display driver gets after that is not summarised here, see the log |
| **SpringBoard** | **Not there.** The SpringBoard binary is exec'd (r117, ic ~5.45e9) but there is no rendered frame, and no confirmation that it stays up. Needs the display path, touch, and a GPU that renders for it |
| **zsh** | Not ported yet. Needs an iOS libSystem sysroot (supplied locally, never committed) or a freestanding libc. Until then the shell is our own `krnl11-sh` (`/usr/libexec/ksh`) |
| **Apps** | None running |

**Why the SEP is the wall:** MobileKeyBag needs the Secure Enclave
Processor. The emulator models the SEP's behavior: it has to answer the
mailbox and RTKit conversation, and keep key state that is real state
(a keybag created in one boot must open in the next). Nothing is
planted or patched in the kernel to get around it.

The complete, current state and the step-by-step plan to SpringBoard live in
[**HANDOFF-V7.md**](HANDOFF-V7.md) (some of its status text predates the
r116–r118 log entries; where they differ, the log wins). Earlier handoffs
(`HANDOFF.md`, `HANDOFF-V2.md` … `HANDOFF-V6.md`) are kept for history.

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

Also modelled since: the GPU firmware coprocessor and mailbox (`build/coproc.js`, `GFX_MBOX=1`), AGX hardware blocks and an offline AGX renderer (`build/agx_*.js`), and the display controller/framebuffer.

These models drive the headless Node harness and the website, which also has a debug dashboard (CPU, MMU/TLB, trace ring, JIT hot blocks, NVMe, volumes, SEP state).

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

**Cores.** There are two interchangeable cores behind one machine model:
`build/emu.js` (JavaScript, the reference; optional JS block JIT with `JIT=1`)
and a **Rust/Wasm core** (`wasm/`, loaded by `build/wasm_machine.cjs`,
`CORE=wasm`), the fast one and the one that matters for the browser.
Differential and lockstep harnesses check them against each other
(`wasm_diff`, `test_jit.cjs`, `lockstep*.cjs`).

**Speed (Wasm core, 4-core cloud container, measured 2026-12-22, see
r153 in [`build/STAGE5-LOG.md`](build/STAGE5-LOG.md)):**

- Real first boot: about **85–95 MIPS** on average with drawing and disk,
  120–140 once the code it runs is compiled (32–55 before r153).
- The page JIT (`wasm/src/jit.rs`) compiles hot code pages to WebAssembly
  and gives the same results as the interpreter. It is on by default, on
  the website too.
- The JS core is much slower (a few MIPS).
- 400–800 MIPS on the boot is **not** reachable by tuning.
  A native x86-64 build of the same interpreter measured only 1.2–1.5×
  faster, and a native runner is out of scope: the emulator must run in a
  web browser.

**Flags** (environment variables read by `build/wasm_machine.cjs`
and `build/coproc.js`; none are set by default):

| Flag | Effect |
|---|---|
| `KJIT=0` | Turns the page JIT off: interpreter only, same results |
| `POLLSKIP=<chunk>` | Fast-forward MMIO poll loops by `<chunk>` virtual-time units (e.g. 1000000). About −12% wall on CPU-only boots, but it moves icount milestones, and **it panics the boot when combined with `GFX_MBOX=1`** |
| `GFX_MBOX=1` | Run the real GPU firmware mailbox (needed for the Metal device) |
| `CORE=wasm` | Use the Wasm core in the Node harness |

## Deliverables

| Form | Status |
|---|---|
| **Website** — the emulator in a browser tab | [Live](https://a-user-of-python.github.io/fakedevice/) |
| **iPad / macOS app** — native Swift core, no JavaScript (`native/`) | v1.2 released per the older notes; CI workflows exist for an unsigned IPA and macOS arm64/Intel builds (`.github/workflows/`). Current release state: unknown. The earlier "macOS dropped" note conflicts with those workflows |

The native Swift core was last known to be in sync with the reference core
through frontier 34 (per HANDOFF-V3); it has not been re-verified against
storage, the SEP model, the GPU coprocessor or the display work. The
browser site is the primary deliverable.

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
| 6 | launchd init completes: LaunchDaemons load, system daemons start | ✅ Daemons start (r55–r58, r117) |
| 7 | **Shell**: `krnl11#` prompt on the console, the acceptance transcript, real tools | ✅ Prompt + real tools (r60); `ps`/`mount` follow-ups |
| 8 | Bootable UI: display, GPU, touch models → backboardd → SpringBoard | 🔄 **Current frontier.** Metal device + committed command buffer work (r118); next: GPU work that renders, display path, then SpringBoard drawing a frame |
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
  entitlement signing, trust-cache tool, launchd job, host tests, and the
  built-in `gputest` Metal client. See `shell/README.md`.
- `wasm/` — the Rust/Wasm emulator core.
- `docs/` — the website (`index.html`) and its translator pack copy.
- `kernelcache/` — `PROVENANCE.md` only. `kernelcache.raw` is
  git-ignored and never committed. `rootfs/` (the root image and
  overlay) and `runs/` (logs and snapshots) are git-ignored too.
- `native/` — the iPad app: a SwiftUI shell hosting **FakeDeviceCore**,
  the native Swift emulator core (the same sources compile into the app
  and into the SwiftPM package whose `fakedevice-check` harness
  acceptance-tests them headlessly). See `native/README.md`.
- `HANDOFF-V7.md` — the current handoff: proven state, the step list to
  SpringBoard, and the hard rules. `build/GFX-HANDSHAKE.md` and
  `build/jitbench/` hold the GPU-firmware and speed notes.
- `muse/` — a second contributor's local run logs and probe scripts,
  kept for reference; not merged into the main tree (see `muse/README.md`).
- `gputest/` — stubs for the Metal test client built into the shell.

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

### Rebuilding the boot assets

None of Apple's binaries are in the repo, but they rebuild in about
10 minutes in a fresh container (verified 2026-12-10, all hashes match).
Network needed: `api.ipsw.me` and `updates.cdn-apple.com` (range reads only).

1. `kernelcache/kernelcache.raw`: `tools/ipsw_entry.py` pulls the
   `kernelcache.release.iphone12b` entry, then IM4P unwrap and LZFSE
   decompress (`pip install pyimg4 lzfse`). Expect 46,748,272 bytes and the
   SHA-256 in `kernelcache/PROVENANCE.md`.
2. `rootfs/rootfs-18H17.img`: the root filesystem DMG entry through
   `tools/ipsw_entry.py`, then the Apple_APFS partition with
   `tools/udif_extract.py`.
3. GPU firmware `runs/agx/armfw_g12p.bin` from the IPSW entry
   `Firmware/agx/armfw_g12p.im4p` (`mkdir -p runs/agx` first).
4. The device tree and the trust cache, which complete the translator pack
   (`build/ipsw_fill.js`): the entries
   `Firmware/all_flash/DeviceTree.n104ap.im4p` and
   `Firmware/018-61920-016.dmg.trustcache` through `tools/ipsw_entry.py`,
   then `python3 tools/place_assets.py <both files>`.
5. `rustup target add wasm32-unknown-unknown`, then
   `(cd wasm && cargo build --release --target wasm32-unknown-unknown)`.
6. `shell/build.sh`, then the overlays, keybag and trust cache in the exact
   order of **HANDOFF-V7 Appendix A** (SEP image first; the trust cache must
   have two entries).

### Running

Tests (from `build/`): `node test_emu.mjs`, `test_simd.mjs`, `keytest.mjs`,
`adtcheck.mjs`, `packcheck.mjs`, `test_jit.cjs`, plus the Wasm checks
`wasm_diff.mjs`, `test_wasm.mjs`, `test_wasm_progs.mjs`, `test_smc.mjs`.
After changing `emu.js`, `simdx.js` or `boot.js`, regenerate the site core
with `node build_site.mjs`.

Boot to the shell on the Wasm core with the shell placed (see
`shell/README.md`):

```sh
CORE=wasm node tools/ksh_boot.cjs
```

Other entry points: `tools/checkpoints.cjs` (boot and save snapshots at
milestones), `tools/speed.cjs [icount]` (MIPS per segment, with a UART hash
to compare builds), `tools/gfx_run.cjs` (GPU firmware alone), and the
headless JS-core harness `JIT=1 node build/run.cjs <tag> <icount>` (much
slower than the Wasm core).

The repo also ships a [CodeGraph](https://github.com/colbymchenry/codegraph)
MCP config (`.mcp.json`, version pinned, telemetry off) for code
navigation in agent sessions. Its index stays local (`.codegraph/`).

## Rules the project runs by

- **The kernel is never patched or faked.** Fixes land in the
  environment only; results are the kernel's real behavior. Any
  boot-time policy patch would have to be logged and approved; none
  has been used.
- **No GPU shortcut (owner, 2026-12-21).** The r133 shortcut that
  finished GPU jobs from the emulator (build/agx_shortcut.js) and the
  r128 command-processor stand-in (build/agx_cp.js) are removed. A GPU
  job counts as done only when the real firmware says so.
- **No milestone is declared from an instruction count alone** — a
  quiet kernel is a hypothesis, not a boot. Milestones are claimed only
  when the boot's own logs and artifacts prove them.
- **Apple's binaries are never hosted here.** The kernel, root
  filesystem, and SEP firmware travel Apple → device directly. The
  boot logo is read from the IPSW once and then kept in the visitor's
  own browser, so later visits show it at once and every boot starts
  with it (one mode: graphics, as iBoot hands over).

## License

See [`LICENSE`](LICENSE). The original work is all rights reserved and
published for viewing only; the third-party material that is not
all-rights-reserved (Mesa/Asahi MIT data and code, the zlib-licensed
puff.c port, Apple's BSD-licensed LZFSE decoder, the Rust standard library)
is listed in `LICENSE` section 2, with full texts in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). Apple's software
(kernelcache, root filesystem, firmware, device tree, trust cache) is not
included here: it is read from the IPSW the user downloads. It
remains the property of Apple Inc.
