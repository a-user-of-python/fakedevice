<div align="center">

# Krnl11\*

**A fake iPhone 11 that runs the *real* iOS kernel.**

The genuine iOS 14.8 `kernelcache` Mach-O — not converted, not recompiled —
executed instruction by instruction by a hand-written ARM64 interpreter,
with a fake boot chain (BootROM → LLB → iBoot) and emulated hardware
underneath it.

![iOS](https://img.shields.io/badge/iOS-14.8%20(18H17)-000000?style=flat-square)
![Device](https://img.shields.io/badge/device-iPhone%2011%20%C2%B7%20t8030%20(A13)-1f6feb?style=flat-square)
![Boot status](https://img.shields.io/badge/boot-kernel%20to%20launchd%20%C2%B7%20SEP%20next-brightgreen?style=flat-square)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey?style=flat-square)

[**▶ Live website**](https://a-user-of-python.github.io/fakedevice/) ·
[**Project state → HANDOFF-V3.md**](HANDOFF-V3.md)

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

*Artifact-backed state, as of 2026-12-07. Frontier numbers (fNNN) refer
to entries in the durable log `build/STAGE5-LOG.md`.*

| | |
|---|---|
| **Kernel boot** | **Done.** The kernel finishes its own initialization and hands over to launchd (the v1.3 kernel-boot gate, 2026-12-01) |
| **Storage** | **Done.** The emulator stands in for the ANS2 storage processor; NVMe queues are served from the real 14.8 root filesystem image |
| **Root filesystem** | **Mounts.** All 7 APFS volumes mount; pid 1 execs the real `/sbin/launchd`; FIPSPOST passes (f447, f566) |
| **Writes persist** | **Proven.** A boot's writes land in a copy-on-write overlay and a second boot adopts them (f559, f560; mount/write mission closed f561) |
| **Current wall** | **SEP (Secure Enclave).** launchd stalls in MKB_INIT: there is no timeout and no fallback, so the SEP must answer for real (f567). The SEP session bring-up is HANDOFF-V3 Part A |
| **Full usable shell** | Not yet. A real freestanding shell and a Procursus toolset are staged and waiting on Part A |

**Why the SEP is the wall:** MobileKeyBag needs the Secure Enclave
Processor. The emulator models the SEP's behavior: it has to answer the
mailbox and RTKit conversation, and keep key state that is real state
(a keybag created in one boot must open in the next). Nothing is
planted or patched in the kernel to get around it.

The complete, current state and the work plan live in
[**HANDOFF-V3.md**](HANDOFF-V3.md). Earlier handoffs are kept for
history: [`HANDOFF-V2.md`](HANDOFF-V2.md) and [`HANDOFF.md`](HANDOFF.md).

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

**A JIT** (block compiler to JS) runs the same kernel byte-identically:
1.43× on the real boot, checked by differential and lockstep harnesses
(`test_jit.cjs`, `lockstep.cjs`).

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

| Stage | Goal | State |
|---|---|---|
| 0 | Foundation — interpreter, boot chain, pack | ✅ Done |
| 1 | Full kernel boot (to launchd) | ✅ Done |
| 2 | Storage + root filesystem mounts | ✅ Done (mount and write mission closed f561) |
| 3 | SEP (Secure Enclave) | 🔄 In progress — HANDOFF-V3 Part A |
| 4 | Userspace — usable shell | 🔄 Shell and toolset staged; waits on SEP |
| 5 | Bootable UI — SpringBoard | ⬜ The milestone |
| 6 | An app running on it | ⬜ |
| 7 | Productize — v1.3, Krnl11\* rename everywhere | ⬜ (website and repo rename pending) |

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
  - Tests: `test_emu`, `test_simd` (30 checks), `test_single`,
    `keytest`, `adtcheck` (ADT parse-back), `packcheck` (19 checks),
    `test_jit` (JIT vs interpreter), `lockstep`.
- `docs/` — the website (`index.html`) and its translator pack copy.
- `kernelcache/` — `PROVENANCE.md` only. `kernelcache.raw` is
  git-ignored and never committed.
- `native/` — the iPad app: a SwiftUI shell hosting **FakeDeviceCore**,
  the native Swift emulator core (the same sources compile into the app
  and into the SwiftPM package whose `fakedevice-check` harness
  acceptance-tests them headlessly). See `native/README.md`.
- `HANDOFF-V3.md` — the current handoff: proven state, the Part A–D
  work plan, and the hard rules.

## Building the web page

You need Node and a `kernelcache.raw` in `kernelcache/` (see
`kernelcache/PROVENANCE.md`):

```sh
cd build
node build_page4.mjs
```

Run the emulator tests with:

```sh
cd build
node test_emu.mjs
node test_simd.mjs
node keytest.mjs
node adtcheck.mjs
node packcheck.mjs
node test_jit.cjs
```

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
