<div align="center">

# Krnl11\*

**A fake iPhone 11 that runs the *real* iOS kernel.**

The genuine iOS 14.8 `kernelcache` Mach-O — not converted, not recompiled —
executed instruction by instruction by a hand-written ARM64 interpreter,
with a fake boot chain (BootROM → LLB → iBoot) and emulated hardware
underneath it.

![iOS](https://img.shields.io/badge/iOS-14.8%20(18H17)-000000?style=flat-square)
![Device](https://img.shields.io/badge/device-iPhone%2011%20%C2%B7%20t8030%20(A13)-1f6feb?style=flat-square)
![Boot status](https://img.shields.io/badge/boot-kernel%20init%20done%20%C2%B7%20storage%20next-brightgreen?style=flat-square)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey?style=flat-square)

[**▶ Live website**](https://a-user-of-python.github.io/fakedevice/) ·
[**Full project state → HANDOFF.md**](HANDOFF.md)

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

*Honest numbers, from the reference core — last full gate-suite pass green.*

| | |
|---|---|
| **Instructions executed** | 800,000,000+ |
| **Exceptions delivered** | 0 |
| **Serial console** | **Alive** — 2,633 bytes of real boot log (AUC, ACM, AppleARMBootPerf, CoreAnalyticsHub) |
| **Boot frontiers closed** | 48 |
| **Current frontier** | **49 — storage.** The kernel finishes init, then waits for a storage service that never publishes |
| **Full boot (the v1.3 gate)** | Not yet — and not claimed until it's real |

**Why storage is the wall:** on the iPhone 11, storage is not a plain
NVMe controller — it's a separate processor (ANS2) running under RTKit,
which the boot chain leaves already running on real hardware. There is
no firmware file for it anywhere in the IPSW (proven four ways — see
`HANDOFF.md`). So the emulator has to *be* that processor: present the
storage coprocessor as running, answer the RTKit handshake, and serve
NVMe queues backed by the real 14.8 root filesystem image. That's
frontier 49, and it's next.

The complete, frontier-by-frontier state of the project lives in
[**HANDOFF.md**](HANDOFF.md).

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

## Deliverables

| Form | Status |
|---|---|
| **Website** — the emulator in a browser tab | [Live](https://a-user-of-python.github.io/fakedevice/) |
| **iPad app** — native Swift core, no JavaScript | v1.2 released; **v1.3 ships only when the full kernel boot lands** |
| macOS app | Dropped — website + iPad only |

The native Swift core is in sync with the reference core through
frontier 34; the remaining sync is itemized in
[`SYNC-DELTA.md`](SYNC-DELTA.md) and lands with v1.3.

## Roadmap

| Stage | Goal | State |
|---|---|---|
| 0 | Foundation — interpreter, boot chain, pack | ✅ Done |
| 1 | Full kernel boot | 🔄 Frontier 49 of the grind |
| 2 | Storage + root filesystem mounts | ⬜ |
| 3 | SEP (Secure Enclave) | ⬜ Prepped |
| 4 | Userspace | ⬜ |
| 5 | Bootable UI — SpringBoard | ⬜ The milestone |
| 6 | An app running on it | ⬜ |
| 7 | Productize — v1.3, Krnl11\* rename everywhere | ⬜ |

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
  - `translator-pack-iphone11.json` + `PACK.md` — the machine
    definition as data (see above).
  - Tests: `test_emu`, `test_simd` (30 checks), `test_single`,
    `keytest`, `adtcheck` (ADT parse-back), `packcheck` (19 checks).
- `kernelcache/` — `PROVENANCE.md` only. `kernelcache.raw` is
  git-ignored and never committed.
- `native/` — the iPad app: a SwiftUI shell hosting **FakeDeviceCore**,
  the native Swift emulator core (the same sources compile into the app
  and into the SwiftPM package whose `fakedevice-check` harness
  acceptance-tests them headlessly). See `native/README.md`.
- `HANDOFF.md` — the complete current state of the project and the
  frontier-49 work spec.
- `SYNC-DELTA.md` — the itemized JS → Swift sync checklist.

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
```

## Rules the project runs by

- **The kernel is never patched or faked.** Fixes land in the
  environment only; results are the kernel's real behavior.
- **No milestone is declared from an instruction count alone** — a
  quiet kernel is a hypothesis, not a boot.
- **Apple's binaries are never hosted here.** The kernel and root
  filesystem travel Apple → device directly.

## License

All rights reserved — published for viewing only. See `LICENSE`. The
iOS kernelcache used with this project is the property of Apple Inc.
and is not included here.
