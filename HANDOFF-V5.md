> **Historical.** Superseded by [HANDOFF-V7.md](HANDOFF-V7.md) (2026-12-10) and the log `build/STAGE5-LOG.md`. Status, speeds and next steps below are as of when this was written and may be wrong today.

# HANDOFF V5 — Krnl11*: reconcile the two lines → full userspace boot with a shell (Project 1) → the actual UI (Project 2)

**The master handoff, written 2026-12-08.** You are picking up a
long-running project cold. Read this whole file first, then the logs
named in §2, before touching any code.

**This is the only master handoff. There are not two.** This file
supersedes, in order:

- **HANDOFF-V4.md** (written by Claude on 2026-12-08, commit
  `1fa7694d`, "SEP conversation -> data protection -> shell"). That
  file was Claude's own session handoff for the repo line, written
  at its r27 state; his session then continued past it (r28–r40),
  so parts of it are already history. Everything in it that still
  binds is folded into this file: its mission (SEP conversation →
  data protection → shell) is §6.2–§6.3 here; its r19–r27 findings
  (the SEP message wire format, the SEPROM bootstrap opcode table,
  the fixed-endpoint and SEP-state tables, the memory-layout trap,
  the probe pitfalls, the session tool list) are carried in §5.3
  and §6.2; its WebAssembly proposal is preserved as the flagged
  decision at §7.1 step P8 — not adopted silently, not dropped.
  Where his V4 and this file disagree, this file wins; where his
  V4's session conventions (work on `claude/*` branches; push to
  main only with fresh per-push approval) differ from this file's,
  this file is the user's current instruction and wins — the
  mission below is worked under §4's rules, and §4 rule 11 gates
  starting it. Do not work from HANDOFF-V4.md after reading this;
  it stays in the repo for history only. (There is no HANDOFF-V4
  in the canonical local tree — checked 2026-12-08; the canonical
  line's last handoff was V3.)
- **HANDOFF-V3.md** (2026-12-07, the canonical local line's
  handoff — its Parts A–D are carried into §6/§7 of this file
  undiluted),
- HANDOFF-V2.md and HANDOFF.md (kept in the repo for history).

Where this file and a log disagree, **the log wins**. Where the two
logs disagree with each other, that is a reconciliation item (§6
Phase 0), not a licence to pick the convenient one.

Your mission, in order — do not reorder, do not skip ahead:

- **Phase 0 — reconcile the two development lines** into one tree
  and one boot (§6.0). Nothing else counts until this is done and
  proven.
- **Project 1 — full userspace boot with a shell** (§6): SEP session
  and keybag completed, launchd finishes initialization, daemons
  come up, and a root shell runs real iOS commands — with SSH and
  toggleable networking proven.
- **Project 2 — the actual UI** (§7): the Krnl11* iPad app that
  boots that same machine and presents that shell on the user's
  iPad, plus the experimental test UI, clearly labelled TEST ONLY.

**Keep going stage to stage until both projects meet their
definitions of done (§9). Do not stop after a plan, a partial
stage, or a single green check.**

---

## 1. What this project is

**Krnl11\*** (the user's coinage, 2026-11-29; formerly "FakeDevice")
runs the **full, unmodified XNU kernel from iOS 14.8 (build 18H17,
iPhone 11 / iPhone12,1 / t8030 / A13)** inside a fake device: a
hand-written ARM64 interpreter plus emulated iPhone hardware. The
kernel's own machine code executes as-is — it is NOT recompiled,
converted, reimplemented, or patched (hard rules, §4).

- The reference core is JavaScript: `build/emu.js` (CPU/MMU/MMIO),
  `build/boot.js` (the fake boot chain; BootROM → LLB → iBoot roles
  are modelled host-side), `build/devices.js` (device models). The
  machine definition is DATA in the translator pack
  (`build/translator-pack-iphone11.json` + `build/PACK.md`) —
  machine constants live in the pack, never hardcoded in the
  emulator.
- The repo line additionally carries a **Rust/WebAssembly core**
  (`wasm/`), proven byte-identical to `emu.js` by lockstep (100M
  instructions) and shipped in the website as the default "fast
  engine" (§5.3). It is a second engine behind the same machine
  API, not a replacement for the reference core.
- A native Swift port exists for the iPad app (`native/`, and on
  the canonical side `~/workspace/fakedevice-native/`). It syncs in
  Project 2 — do not work on it during Project 1 except to keep
  notes of core changes it will need.
- Deliverables are the **website** (GitHub Pages, `docs/`) and the
  **iPad app** (§7). Mac builds were scrapped; do not revive them.
- Roadmap: `~/workspace/xnu-browser/ROADMAP.md` (Stages 0–7).
  Project 1 completes Stage 4; Project 2 is Stage 6 plus the
  shell surface of Stage 5's prerequisite work. SpringBoard itself
  (Stage 5 proper) is NOT in this handoff — it comes after a usable
  shell exists, on the user's fresh instruction.

## 2. Sources of truth — read before every session

There are now TWO durable logs, one per development line. Both are
truth; neither is complete alone.

- **Canonical local log:**
  `~/workspace/xnu-browser/build/STAGE5-LOG.md` (~7,900 lines,
  frontier series **fNNN**). Every frontier, hypothesis, verdict,
  and proof of the local line: the mount+write mission (f447–f561),
  mount-phase-2 (f562–f566), the MKB probe (f567), shell staging
  (f562–f570), and the SEP session (f571–f577) ending in the
  **SESSION STOP — Handoff V3 checkpoint (2026-12-07)** entry, which
  is the local line's exact final state.
- **Repo log:** `build/STAGE5-LOG.md` in this repository (frontier
  series **H-\*** for the 2026-12-01/02 core rebuild and **rNN** for
  the 2026-12-07/08 sessions). It continues from the core the repo
  actually held (the site build of 2026-11-30) and records the
  r1–r40 work: the rebuild toward the f566 state, the Wasm core,
  and the SEP path that booted sepOS (r19–r39).
- **The translator pack** exists in copies that must agree:
  canonical side — `build/`, `site/`, and the app staging copy,
  guarded by its `packcheck`; repo side — build JSON, docs JSON,
  and the `BUILTIN_PACK` line in `build/boot.js`, guarded by
  `build/packcheck.mjs`. Reconciliation (§6.0) leaves ONE pack
  format and ONE check that covers every copy.
- `~/workspace/xnu-browser/build/devicetree-n104ap.bin` — the real
  N104AP device tree the ADT is mirrored from (also extracted on
  the repo side; r1). Mirror nodes VERBATIM (the mkmirror tool);
  never hand-invent ADT properties.
- Lane reports (finished, read-only reference):
  `~/workspace/xnu-browser/rootfs/ROOTFS-PREP.md` (rootfs),
  `~/workspace/xnu-browser/sep/SEP-PREP.md` (SEP),
  `~/workspace/xnu-browser/build/USERSPACE-TRIAGE.md` (the
  412-daemon census: 22 must-run / 201 likely / 51 needs-model /
  138 exception; 8 hard SEP-gated, incl. keybagd),
  `~/workspace/xnu-browser/build/DRIVERS-RESEARCH.md`
  (real-hardware driver references),
  `~/workspace/xnu-browser/build/F42-ANALYSIS.md`, and the
  deep-research report on SEP key extraction
  (`~/workspace/research_notes/a13-sep-uid-gid-key-extraction-20261205-0617/report.md`).
- **HANDOFF-DEBUG-CORE.md** (repo root) — the website's debug-API
  spec; the supporting track in §6.5 is built from it.
- This file. The goal file on the assistant's side
  (`~/workspace/goals/fakedevice-xnu-kernel-in-a-browser-tab/GOAL.md`)
  carries the standing summary.

## 3. Assets — facts, hashes, handling, and the 2026-12-08 reality

All assets are LOCAL ONLY. **The kernel binary, the rootfs image,
and the SEP artifacts must NEVER be pushed to GitHub or hosted
anywhere.** Apple's binaries travel Apple → device only. Before
every push, check `git ls-files` and scan the tree (§4 rule 2).

- Kernelcache: `~/workspace/xnu-browser/kernelcache/kernelcache.raw`
  (repo side: `kernelcache/kernelcache.raw`, git-ignored) —
  iOS 14.8 (18H17), iPhone12,1, decompressed raw Mach-O:
  **46,748,272 bytes, SHA-256
  `2bf684f41f79bd309e70398b6116eb2054e217892daa52e919bdfd7634e4f246`**.
  Both lines independently fetched it from Apple's IPSW by range
  reads and agree on the hash. virtBase `0xFFFFFFF007004000`; DRAM
  base `0x800000000`, 4 GiB; LC_UNIXTHREAD entry
  `0xFFFFFFF0081BC4E8`. boot_args rev 2, struct size 1152,
  **commandLine at offset 108**. Default cmdline
  `"-v debug=0xa serial=3"`. UART base `0x235200000`; serial TX and
  RX are both proven.
- **Rootfs — READ THIS, the state changed on 2026-12-08.** The
  canonical local image
  (`~/workspace/xnu-browser/rootfs/rootfs-18H17.img`,
  8,483,792,384 B, SHA-256
  `293bbcc9250f69e8f52f59d7b28a26ea26ea24a5e3ca7dddb54c0b5415c6e39d1a9f`)
  **was deleted from the assistant's VM on 2026-12-08** because the
  VM ran out of space. It is not lost knowledge and not lost work:
  - It is **re-derivable from Apple's iOS 14.8 (18H17)
    iPhone12,1 IPSW** (the root filesystem DMG, `018-61920-016.dmg`,
    via `tools/ipsw_entry.py` + `tools/udif_extract.py`). Re-derive
    it before any canonical-lineage boot, and verify against the
    SHA-256 above before drawing conclusions from the boot.
  - **The COW overlay and the authored-volume state survive** in
    the canonical build dir (`~/workspace/xnu-browser/build/`: the
    f-seed lineage f559 → f569 and the overlay artifacts). An
    overlay is only meaningful against its pristine base: re-verify
    the base image's SHA after re-deriving, then the seeds apply
    as before.
  - **A discrepancy between the two lines is on the record and is
    a Phase-0 reconciliation item, not a detail:** the repo line's
    own extraction (r1) produced **8,483,758,080 B, SHA-256
    `3daf5221…206cec0`** — the Apple_APFS partition only
    (2,071,230 × 4 KiB; its NXSB block_count agrees exactly),
    34,304 bytes smaller than the canonical image. Settle which
    byte stream is the authoritative base for the merged tree,
    with evidence (partition layout, block counts, what the
    canonical image's extra bytes are), and log the verdict. Do
    not silently standardise on either.
  - The repo line keeps its own rootfs in its own environment
    (`rootfs/rootfs-18H17.img` + `rootfs/sysrecs.pkl` +
    `rootfs/volumes.overlay`, all git-ignored), and the website
    needs no hosted image at all: the page reads the root disk on
    demand from a user-dropped IPSW (§5.3).
  - Whichever base the merged tree adopts: the image is pristine —
    NEVER open it writable; all writes go through the emulator's
    copy-on-write overlay. Re-verify the SHA after any boot series
    you report on.
- SEP firmware (decrypted locally):
  `~/workspace/xnu-browser/sep/sep-firmware.n104.decrypted.bin` —
  8,159,232 B, SHA-256
  `c082869f6b50e0145999098cab6abafee8a138e715abb0d14564a468770e9baf`.
  The published 18H17 SEP keys were VERIFIED 2026-12-05 by
  decrypting this firmware to genuine sepOS. The repo line works
  with the still-encrypted release image
  (`rootfs/sep/sep-firmware.n104.RELEASE.im4p`, 8,160,622 B) that
  its fake iBoot preloads and its authored IMG4 wraps (§5.3);
  both forms are local only.
- SEP ROM: `~/workspace/xnu-browser/sep/AppleSEPROM-Cebu-B1.bin` —
  86,016 B, SHA-256
  `e3b11f624e3382a203c1f781b889b407554668936c86b0e2d41d229976317a1b`.
- TrustCache component: `~/workspace/xnu-browser/trustcache-18H17.im4p`
  (52,142-B payload, 2,369 CDHashes) — the stock cache is injected
  into DRAM by the boot harness; Project 1 adds our own module
  beside it (§6.3).
- Repo-side extracted userspace (local only, git-ignored):
  `rootfs/dsc/` (the dyld shared cache, ~2.2 GB) and `rootfs/bin/`
  (extracted `seputil`, `launchd`) — the disassembly references
  for the SEP/keybag work.
- Disassembly: `/usr/lib/llvm-18/bin/llvm-mc --disassemble
  --triple=aarch64` on the canonical side; the repo side's
  `tools/dis.py` / `xref.py` / `strref.py` / `dsc_addr.py` serve
  the same purpose there. GNU objdump has NO aarch64 support here.

## 4. Hard rules (the user's, do not bend)

1. **Maximum effort, no mistakes.** Every claim in a report, a log
  entry, or a commit message must be verified against a boot, a
  log, or a byte check BEFORE it is written down. A fix counts
  only when the boot proves it. A milestone is real only when the
  artifacts prove it: the boot's own log lines, write counts in
  the overlay, a second boot adopting the first boot's state, the
  image fingerprint unchanged, gate suites actually run. (A false
  "mission complete" was announced 2026-12-05 from a session
  report and retracted the same day. Do not repeat it.)
2. **Never patch or fake kernel state.** Fix only the environment:
   boot data, ADT contents, MMIO models, emulator instruction
   semantics. Results must be the kernel's real behavior. One
   narrow relaxation (user, 2026-11-30): minimal boot-time policy
   patches — AMFI/debug, Inferno/KPF style — ONLY when genuinely
   needed for userspace bring-up, each one logged. **None have
   been used so far; keep it that way if at all possible.**
   Wholesale changes and faked behavior are forbidden. This
   applies with full force to the SEP work: model the chip's
   BEHAVIOR faithfully and consistently (a keybag created in one
   boot must open in the next; state must be real state) — never
   a magic "always yes," never a planted keybag, never a patched
   launchd. Authored restore-time state (volumes, the gigalocker
   file, the personalized SEP IMG4, the system keybag) is
   legitimate ONLY when it is produced the way restore produces
   it and is internally consistent with the model's own keys —
   the model's create path makes it, the model's open path reads
   it.
3. **Never put the user's real name in anything public** — repos,
   docs, file contents, commits. Commits are stamped with the
   user's GitHub account identity (`a-user-of-python
   <sokeefe0609@gmail.com>`) so the account shows under
   Contributors; the name itself never appears. Scan (tree + the
   file you are about to push) before EVERY push.
4. **Diagnose first.** One hypothesis per change, predicted
   observable signature logged in the log BEFORE the run. An
   instruction counter climbing is NOT progress — sample the PC,
   read the queues, prove what the CPU is actually doing. Do not
   single-step windows where it perturbs interrupt delivery.
5. **When two lines of evidence disagree, STOP and reconcile
   before building on either.** The two logs in §2 disagree in
   places (the rootfs hash in §3 is one). A disagreement is a
   frontier, not an inconvenience.
6. **Gates:** during a fix loop run only the suites covering what
   changed; run the FULL gate suite ONCE per milestone on the
   final state (canonical suite: test_emu, simd, single, keytest,
   adtcheck, packcheck, test_jit — the f561 close had all green
   incl. test_jit 55,715 cases / 0 mismatches; repo suite adds
   test_wasm, test_wasm_progs, test_smc, wasm_diff and the 100M
   lockstep — the r35 close had all green). State in your report
   which suites ran.
7. **Real tools only in the shell** (user, 2026-12-06): the
   acceptance transcript must show REAL external binaries running
   against the real filesystem (the stock `/bin/df`, `/bin/ps`,
   `/usr/bin/vm_stat`, `/sbin/mount`, plus the Procursus set) with
   real output and real exit codes. No hand-written replacement
   commands. If a tool cannot run, report exactly which and why.
8. **Reporting:** the user reads terse. Lead with done/not-done
   and the artifact that proves it. Short, itemized status beats
   narrative. Never invent an ETA. Own a miss plainly in the same
   turn it lands. His latest evidence outranks any theory.
9. **Free tier only:** GitHub Actions on public repos with
   standard runners; no paid or larger runners, no paid services.
10. **App Store IPAs remain impossible** (their binaries are
    FairPlay-encrypted). Do not chase them, do not design around
    them.
11. **Usage cycle (the grind only):** work was STOPPED at the
    user's order on 2026-12-07 and this handoff is the resume
    prompt for the merged mission. Do not start boots, sessions,
    or the weekly-restart cron without the user's fresh go-ahead.
    When he gives it: restart at weekly reset, stop and checkpoint
    at 95% (`~/hooks/state/fakedevice-usage-cycle.env`).

## 5. Where the project stands — proven state (2026-12-08)

Everything below is artifact-backed in one of the two logs.
Frontier numbers are log entries: **fNNN** = canonical local log,
**rNN / H-\*** = repo log. Appendix A lists every commit on `main`;
Appendix B lists the canonical f-timeline; Appendix C puts the two
timelines side by side.

### 5.1 The shared, proven base (both lines agree)

- **Kernel boot: DONE.** The kernel finishes its own
  initialization and hands over to launchd (true since the v1.3
  gate, 2026-12-01; root mount since f447).
- **Storage: DONE.** The emulator IS the storage IOP (no ANS
  firmware artifact exists — proven by exhaustion at F48): the
  ASCWrap model presents the ANS2 processor as iBoot leaves it,
  serves RTKit + the NVMe queues behind the mailbox,
  byte-verified reads, COW overlay writes, JIT v1 real (1.43×,
  byte-identical, lockstep-clean).
- **Mount + write mission: COMPLETE (closed f561, 2026-12-06).**
  f447 root mounts and reads; f559 a boot mounted the authored
  Preboot + Data volumes RW and issued **11 NVMe writes / 136
  overlay sectors itself**; f560 a second boot adopted checkpoint
  **xid 59** created by the first boot's writes (fsck clean;
  writes PERSIST); pristine rootfs SHA re-verified after the
  series. Authoring lessons are in the log; the load-bearing
  ones: APFS object IDs 2 and 3 are PLAIN, all others
  private-tagged; drec keys sort by hash compared as a u32
  NUMBER; every authored volume needs the private metadata
  directory.
- **Mount-phase-2: COMPLETE (f566).** All **7 volumes mount**
  (System, xART, Preboot, Data, Baseband-Data, Update, Hardware),
  the FactoryData bind succeeds, pid 1 execs the real
  `/sbin/launchd` from the System root, MSUEarlyBootTask runs,
  and **FIPSPOST_USER passes all tests** (real userspace
  corecrypto executing). Refuted, do not re-try: the baseband
  blocker was NOT the media-key path — it was a missing two-level
  mountpoint (`/private/var/wireless/baseband_data`) on Data; and
  NEVER rename a volume's APSB role (f564/f565 both broke root
  selection / the mount task).
- **The wall both lines hit:** launchd stalls in **MKB_INIT**
  (MobileKeyBag initialization). f567 proved to 4.34B
  instructions that there is NO timeout and NO no-SEP fallback —
  the SEP is a hard dependency. The two lines attacked this wall
  from opposite sides; §5.2 and §5.3 are the two halves of the
  story, and §5.4 is the divergence stated plainly.

### 5.2 The canonical local line (assistant's tree; NOT in the repo)

Tree: `~/workspace/xnu-browser/build/`. Log: the f-series. This
line was never pushed during the SEP/shell phase — the repo's code
state predates it (SESSION STOP checkpoint, §(3) of the log's
final entry, lists the uncommitted files).

**SEP phase (f571–f577) — the device exists, the session never
starts:**

Implemented (pack + devices.js; zero kernel patches): real ADT
nodes mirrored verbatim — `/arm-io/sep` (compatible
`iop,t8030`/`iop,t8015`, reg arm-io offset 0x42400000 size
0x10000, interrupts [181,180,183,182] → mailbox IRQ **183**,
clock-gates 0x86) with child `iop-sep-nub` (children Lynx +
xART), and `/arm-io/dart-sep` with child `mapper-sep`;
`pack.sepModel` = {node:'sep', mailboxIrq:183, a2iCtrl:33032,
i2aCtrl:33036, appEps:[32..63]} on the stock `makeAscIop`
transport; `pack.iopRegions['iop-sep-nub']` at
0x820000000/0x800000 with iBootAddedProps cloned from the ANS
pattern; `pack.iopModel.windowResets['dart-sep#0']` = the
dart-sio values (without it the boot panics in AppleDART).

Proven / refuted by boots:

- f571: SEP node alone → data-protection waits 60 s for
  AppleSEPManager, times out, boot-task panic. (With NO SEP node,
  f566 printed "No SEP present" and skipped to the MKB stall.)
- f572: + dart-sep mirror → the SEP nub allocates (5 A7IOP nubs),
  the mailbox conversation begins; boot panics in AppleDART on
  the un-reset dart-sep registers.
- f573: + dart windowResets → **AppleSEPManager starts, creates
  control endpoints, `_setPowerState: 0 -> 2`, REGISTERS;
  AppleCredentialManager matches it; "SEP memory IS coherent";
  data-protection takes the SEP path; xART + Preboot mount.**
  Then total quiescence.
- f574: announcing the full endpoint bitmap changed NOTHING —
  refuted as the trigger (the EPMAP was never even sent; see
  f575).
- f575: the ENTIRE SEP traffic in every boot is exactly 7
  register accesses — our reset HELLO; AP polls I2A_CTRL; reads
  + pops the HELLO; polls twice; sets the mailbox enable bit.
  **The AP never sends HELLO_REPLY**, so the stock EPMAP push
  (gated on it) never fired. The SEP flow differs from ANS: the
  enable-bit write replaces HELLO_REPLY as the "I am listening"
  signal.
- f576: forcing EPMAP at the enable write → AP consumes it, then
  PANIC: `REQUIRE fail: _sep_state == SEP_ASLEEP @
  AppleSEPManager::_setPowerState:2197` — an EPMAP must never
  precede the manager's own power-on. (Reverted in all 3 pack
  copies; the sendEpmap() helper remains, called only from the
  stock HELLO_REPLY branch.)
- f577: harness-injected fresh HELLO at ic 1,604,999,558 (after
  the manager registered and power-cycled) → AP consumes it,
  sends NOTHING back across 225M further instructions. **"SEP
  speaks first after power-on" is REFUTED as the missing
  trigger.**
- **Cross-IOP forensics (the conviction):** ANS/PMP/SIO all
  received CPU_CONTROL (0x44) writes and EP0 SENDs from the AP;
  **the SEP received ONLY the enable write.** At 2.0B the
  machine sits in a pure semaphore sleep. **The AP's A7IOPV4
  core never completes startProcessor for the SEP — no CPU
  release, no RTKit stack — so no AP↔SEP session can start
  regardless of what the SEP side sends. No keybag protocol
  traffic has been exercised on this line.**

**The single next step (HANDOFF-V3 Part A, still queued on this
line):** find what startProcessor waits on before CPU release.
Prime suspect: the nub's `function-wait_for_power_gate` — PMGR
fourcc 'Wait' on gate **0x86**; SEP is PMGR device-table index
**114**, field[2] = 0x0900001f; 'wait_for_power_gate' is
referenced from the manager's string cluster at
0xFFFFFFF0074DC3F0. Decode the SEP PS-register address from the
PMGR ps-regs/devices properties (or trace the 'Wait' call),
set that PS register's reset value to ON in
`pack.pmgrModel.resetValues` (the mechanism exists — 29 entries
already), re-run the standard boot as the exam. **Predicted
signature:** the AP writes CPU_CONTROL (0x44) + an EP0 SEND to
the SEP window, answers HELLO with HELLO_REPLY, and the stock
EPMAP/discovery flow proceeds on its own. Do NOT re-send EPMAP
before `_setPowerState` (f576) and do NOT re-try an unprompted
HELLO (f577).

**Shell staging: BUILT, host-verified, waiting on the keybag**
(all of it exists ONLY in this tree):

- `build/krnl11-sh/` — a real freestanding arm64 shell (67,040 B
  signed binary; raw syscalls; fork/exec, pipelines, redirection,
  tty line editing). Built-ins yield to real PATH binaries
  whenever one exists (rule 7).
- Seed chain f563 → f566 → f568 → **f569 (placement)**: shell at
  `/private/var/sh` on Data; launchd job
  `/System/Library/LaunchDaemons/com.krnl11.sh.plist` (stdio on
  /dev/console, RunAtLoad); record-verified in both volumes'
  trees. The job lives in LaunchDaemons, so **the shell runs as
  ROOT** — the device's full root access point, by design.
- `build/f570_boot.cjs` — the proof harness: boots f569, injects
  the 2-module trust cache (stock cache byte-identical + our
  module carrying the shell's CDHash), waits for the `krnl11#`
  prompt, drives the acceptance set (§6.3).
- `build/procursus/` — the user's required default toolset,
  downloaded and audited: genuine iOS-14 (1700-pool) Procursus
  debs — coreutils 9.5, bash 5.2.21, dash, grep, sed,
  debianutils, OpenSSH 9.7p1 (server + client), and every library
  they link (libiosexec1, libintl8, libgmp10, libcrypt2,
  libncursesw6, libreadline8, libssl3, libpcre2-8, libedit0,
  libmd0, libpam2). Every binary: minos 14.0.0, real
  CodeDirectory, CDHashes computed
  (`build/procursus/inspect_macho.py`); linkage audit complete —
  every install name resolves inside the image's own dyld cache
  (verified by scanning its 2.24 GB extent) or the set itself.
- **Networking assessment (honest, logged):** loopback exists.
  External connectivity requires either a USB host-controller +
  ECM/NCM device model (the only wired path the stock t8030
  kernel supports) or the Broadcom Wi-Fi stack (NOT realistic).
  No fake interface may be presented as working. §6.4 sequences
  loopback proof (sshd on localhost) before any external model.

### 5.3 Claude's repo line (this repository; r-series + H-series)

This line rebuilt the project inside the repo from the core the
repo actually held (the 2026-11-30 site build) and, in the
2026-12-07/08 sessions, went PAST the canonical line's SEP wall
by a different route. Itemised from the repo log:

**The H-series rebuild (2026-12-01/02, commits in Appendix A
group 2):** GXF GENTER/GEXIT semantics and SP_EL0/SP_EL1 banking
(the PPL dispatcher spin and the frontier-48 state reproduced);
real root compatible and arm-io properties (platform panic gone);
PAuth canonicalisation; DAIF + IRQ/FIQ delivery and WFI
idle-skip; the instruction census and `simdx.js` (the SIMD/FP
gap batch); AND/ORR/EOR-with-SP fix — **the v1.3 gate re-met on
the repo core: full kernel boot to "Still waiting for root
device" (2.0B instructions, UART 4,819 B)**. Then Frontier 49:
real arm-io reg/ranges; the PMGR mirror + power-state model +
iBoot DVFM data (voltage tables, ACC DVFM slots, bridge
settings, SRAM state); the real AIC node (576 IRQs); `cpus=1`;
the ASC/RTKit IOP model and the completed ANS handshake
(HELLO → EPMAP → power acks); the page-crossing load/store split
(H-XPAGE — a real emulator bug that corrupted RTBuddy); ANS
BOOT_STATUS; the NVMe controller model (admin + I/O, 7
namespaces); the NVRAM handoff; the clock-scale fix
(ticksPerInsn 41 → 4, pack data). The recorded next frontier at
that session's end was the IOAESAccelerator chain (DART → SIO
IOP → AES engine).

**The r-series reconstruction (2026-12-07, r1–r18):** assets
re-fetched from the IPSW (r1: kernelcache hash matches §3;
rootfs extracted — see the §3 discrepancy); the SEP-era core and
pack promoted from the site into `build/` (r2); `devices.js`
rebuilt for that pack — one `makeAscIop` per RTKit node, SIO
asio app, SMC app + SRAM window, AES completion contract, NVMe
over a read-only image + RAM COW overlay (r3); the SMC
power-ack ordering fix (r4: hold SET_IOP_PWR ack until the AP's
final EPMAP reply); authored volumes (r5: xART, Preboot, Data,
Baseband-Data, Update, Hardware into `rootfs/volumes.overlay`,
host-verified by an independent reader); RTKit ping ack (r6);
SMC key-not-found answers (r7); ANS BOOT_STATUS restored to the
pack (r8); the AES FIFO command parser + FLAG completion IRQ
(r9) and FIFO status register (r10); **GPT synthesis around the
APFS container on NVMe ns1 (r11: PMBR + primary/backup GPT —
"BSD root: disk0s1s1", root mounts, launchd runs)**; **NVMe
MDTS 8 (r12: the dyld shared cache loads)**; the JIT
cache-coherency bug hunt (r13–r15: root cause was blocks
compiled across a page boundary; fix verified, JIT differential
0 mismatches, launchd runs to fsck); fsck fixes in the authored
omap/superblocks (r16–r17: fsck QUICKCHECK CLEAN; xART + Preboot
mount); ISAR0 crypto advertisement (r18: no regressions; the
speed effect inconclusive). End of that session: after Preboot
mounts (~1.75G) the UART is silent through 3.15G; the kernel
cycles between waiting threads; SEP mailbox traffic ~1 message.

**The SEP path (2026-12-08, r19–r39) — this line's answer to
the wall:**

- r19–r22: **AppleSEPManager boots the SEP itself** via a
  SEPROM bootstrap protocol — but only if the fake iBoot
  preloads the SEP firmware and publishes it (`/chosen/memory-map`
  SEPFW + `sepfw-load-at-boot=1`). Getting the preload placed
  without a PPL lockdown panic took four boots (the trust cache
  and SEPFW must sit above the DRAM range the kernel hands to
  coprocessor buffers: `memory.anchorGap` 0x804000, TC at
  0x800800000, `sepFirmware.gapOffset` 0x10000).
- r23: **on a cold boot this kernel never calls
  `AppleSEPBooter::bootSEP`** (its callers are hibernate/sleep
  wake paths). At power-on the manager marks the SEP on and
  waits — **sepOS is expected to be already running**, loaded by
  userspace (see r31). The emulator must play a *running* sepOS
  on the mailbox.
- r24–r27: the **discovery protocol** decoded from
  `AppleSEPDiscovery::_msgReceived` (EP_DISCOVERY = 0xFD;
  opcode 0 advertise_ep, opcode 1 advertise_ep_ools). The sepOS
  model advertises `sks` (id 8), then the xART set
  (`xars`/`xarm`/`arts`/`artr`, ids 9–12) with OOL limits
  [1, 64] pages. All advertisements are consumed;
  AppleSEPXARTService and AppleSEPARTService attach and start.
  Still zero AP→SEP requests at 1.8G — nobody had asked the SEP
  anything yet.
- r28: the blocked boot task is identified:
  **`init_data_protection`** (`/usr/libexec/init_data_protection`
  → `seputil`, CSIdentityOverride com.apple.seputil). It blocked
  forever in `gethostuuid` because our `/chosen` lacked
  `unique-chip-id` (the ECID real iBoot always writes). Added as
  pack data → IOPlatformUUID publishes → gethostuuid returns.
- r29: the gigalocker. `init_data_protection` needs
  `/private/xarts/<IOPlatformUUID>.gl` to exist (> 4 MiB); on a
  real device restore creates it. Authored into the overlay the
  restore way (6 MiB, one contiguous zero extent, mode 0600) →
  "Gigalocker initialization completed" — with NO SEP traffic:
  the file's existence is the gate. (The same boot exposed a
  real emulator bug in both cores: LDRSB/LDRSH sign-extension
  widths swapped; fixed in emu.js and the Wasm core.)
- r30–r31: `init_data_protection` then needs the SEP firmware
  image: it reads
  `<Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4`
  (the personalized IMG4 restore writes) and hands it to the
  kernel, which boots it through the SEPROM and sets
  `sepfw-loaded` itself. (Preset `sepfw-loaded` was tried and
  REFUTED — the kernel sets that property; presetting it panics.)
- r32–r33: the personalized SEP image authored
  (`tools/author_sepimg4.py`: Apple's IM4P unchanged + an IM4M
  issued by the model's own signing root — ECID/CHIP/BNCH from
  the pack, sepi DGST = SHA-384(IM4P)) and SEPFW placed after the
  ADT inside `top_of_kernel_data` so it stays mapped. seputil
  hands the image to the kernel; `_copyInFirmware` completes.
- r34–r35: the **SEPROM bootstrap model** (EP 0xFF: reply
  op+100; status state machine 1 at reset → 2 after Tz0 (op 5)
  → 3 after a verified IMG4 (op 6), the IMG4 verified against
  the model signing root / ECID / sepi digest). **r35 VERDICT:
  SEP BOOTED, DATA PROTECTION PASSED, Data volume mounted**;
  Baseband-Data / Update / Hardware mounted. Full gate suite
  green on that tree (incl. test_jit 55,715 / 0 mismatches,
  wasm_diff 0, lockstep_wasm 100M OK).
- r36: Hardware FactoryData directory authored (restore-time)
  → **mount-phase-2, MSUEarlyBootTask, FIPS POST all pass.**
  New stop: "SEP/OS failed to boot at stage 1" — the AP expects
  sepOS's OS-active notify.
- r37: control endpoint 0 op 21 (OS Active) modelled →
  `notifyOSActive`, no stage-1 panic; control-endpoint tagged
  requests answered. **FIPS POST completes, MKB_INIT runs, SEP
  EP 8 (sks) enabled.** New stop: "sks timeout strike 0..19" —
  the keystore's first command gets no reply.
- r38: **sks reply framing** decoded and implemented: requests
  carry their record in the endpoint's OOL in-buffer behind
  dart-sep (register 0 = SID 0 TTBR, 2 levels, 16 KiB pages);
  a reply frame counts only if the tag has bit 7 set; replies
  must be pushed AFTER the send returns (pushLater) or the
  wakeup is lost. No more timeout strikes; the keystore proceeds
  ("failed to negotiate, defaulting to v1", "failed to create
  refkey" — the echo replies carry no real payload yet).
- r39 (notes, in progress at the session's end): **the sks wire
  format is decoded** — the AKS unified call builds a 136-byte
  call struct; the codec is a stream of items (header item u32
  0x50 + 80-byte call header; transform item; status as raw u32;
  request/reply buffer items with u32 length + 4-aligned data);
  reply frame: ep 8, tag|0x80, same op, byte 3 = signed status,
  bytes 6–7 = reply length in the OOL out-buffer. Requests
  seen: op 1 len 0x64 (negotiate), op 2 len 0x470, op 3 len 0x8c
  and op 4 len 0x6c (DER parameter sets {cb, kt, oo}).
- **Current repo-line stop (the live frontier):** MKB_INIT
  cannot open `/private/var/keybags/systembag.kb` → "Can't load
  the keybag. tears in rain". Next, in the repo log's own words:
  real sks command handling (negotiate, refkey) and a
  restore-time system keybag. That is §6.2 of this handoff.

**The Wasm core (2026-12-08, commits in Appendix A group 4):**
a second engine in Rust compiled to WebAssembly — integer ISA
first, differentially tested against emu.js at every milestone;
AdvSIMD/FP ported; MMU/TLB/sysregs/exceptions/timer/GXF ported
with an MMU differential fuzzer at 0 mismatches; predecoded
instruction cache, basic-block execution, block chaining,
write-tracked code pages; an emu.js-compatible machine wrapper
(`CORE=wasm`) with kernel-boot lockstep **identical through
100M instructions**. In the page it runs ~40M instructions/s
(headless Chromium) against the JS engine's ~13M/s, and it is
the website's default engine (commit `4e617751`). It is also
what made the r28+ census work fast (~45 s to 1.8G).

**The page as a boot path (2026-12-08):** the website reads the
root disk on demand from a user-dropped IPSW (async NVMe reads
with the guest frozen while a read is pending — r40, commit
`ffe28ff1`) and authors Preboot/Data volumes from a patch of the
project's own bytes over the IPSW image (commit `8c8cac1a`).
The page is a stage, not the grind's exam room — but its boot
path is real and its frontier (root-device wait without a
dropped IPSW; the r40 mount-phase-1 signature with one) is
verified by `build/verify_site.mjs`.

**Claude's diagnostic tools (repo `tools/` + `build/`):**
`bp_regs`, `probe_nvme`, `snap.cjs`, `lockstep.cjs`,
`snap_before`, `bp_mem`, `bp_bt.cjs`, `fn_trace.cjs`,
`sep_os_census.cjs`, `pmgr_census.cjs`, `syscall_census.cjs`,
`proc_ident.cjs`, `user_bt.cjs`, `dsc_addr.py`, `fnstr.py`,
`blxref.py`, `apfs_cat.py` (now decmpfs-aware),
`author_volumes.py`, `author_sepimg4.py`, `udif_extract.py`,
`ipsw_entry.py`. Probe pitfalls from his log, carried forward:
read guest memory in probes with `peekQuiet`, never `readMem`
(a readMem on an unmapped page traps the machine); breakpoints
on mid-block PCs can miss under the JIT (use JIT=0 or block
starts); never resume from a post-panic snapshot.

### 5.4 The divergence, stated plainly

Two lines exist. Neither contains the other's work. Read this
before Phase 0:

1. **The f571–f577 SEP work and ALL of the shell staging
   (§5.2) live ONLY in the canonical local tree.** The repo has
   never seen them. Conversely, **the r19–r39 SEP path, the
   Wasm core, GPT synthesis, the AES FIFO model, the RTKit ping
   ack, the SMC key-not-found answers, the ANS BOOT_STATUS
   restoration, MDTS 8, and the diagnostic tools (§5.3) live
   ONLY in the repo.** The canonical tree has never seen them.
2. **The two SEP stories look contradictory and are not —
   probably.** The canonical line's AP never releases the SEP
   CPU at all (startProcessor never completes; §5.2). The repo
   line proved the cold-boot kernel never even calls bootSEP
   and expects sepOS already running, loaded later by
   userspace (r23/r31). Whether the canonical line's
   startProcessor block is the same wall seen from the other
   side, an artifact of the canonical boot path (local rootfs +
   authored seeds vs the repo's path), or a genuinely separate
   defect is **unknown** — the PMGR power-gate step (§6.2 step
   A1) is designed to answer it, and Phase 0 (§6.0) must not
   "resolve" it by deleting either line's evidence.
3. **The two lines' boots are not the same boot.** Canonical:
   headless Node harness, local pristine rootfs + COW overlay
   seeds, all 7 volumes, launchd to the MKB stall. Repo:
   headless harness AND the page, IPSW-served or locally
   extracted disk, authored overlay, sepOS booted, data
   protection passed, Data mounted, MKB at the missing system
   keybag. A merged tree must reproduce BOTH signatures (§6.0
   step R6) before anything new is built on it.
4. **The packs have diverged in format and in content** (two
   packcheck systems, §2; the repo pack carries fields the
   canonical pack lacks and vice versa — e.g. the repo's
   `idleLoop`, `sepFirmware`, `chosenEnv` ECID, iBootAddedProps
   for SEP vs the canonical pack's f571-era `sepModel` /
   dart-sep windowResets lineage). One pack, one check (§6.0
   step R4).
5. **The rootfs base images differ** (§3): 8,483,792,384 B /
   `293bbcc9…` (canonical) vs 8,483,758,080 B / `3daf5221…`
   (repo extraction). Settle it with evidence in Phase 0.
6. **Numbering:** fNNN (canonical) and rNN/H-* (repo) are
   separate series in separate logs. The merged line logs in
   the repo log continuing the r-series (next is **r41**), and
   cross-references f-numbers when it touches canonical
   material. Never renumber either series.

### 5.5 The website after today's redesign (2026-12-08)

Two page-side commits landed on `main` today, both with the
embedded core script **byte-identical** before/after (the core
was not touched):

- `ef9f875d` — the debug-console redesign: live registers +
  system registers, CPU / RAM / storage panels, the per-IOP
  mailbox panel, instruction trace with a mini-disassembler,
  breakpoints with hit counts, memory inspector,
  exception/interrupt log, ADT viewer, boot timeline, problems
  watch, snapshot save/load, debug-log export. Claude's earlier
  site features (pack auto-load, IPSW drop-in, self-test, JIT
  toggle, fast-engine toggle, live stats, backdoor console —
  his commit `97b24f52` and the r-series page work) are all
  preserved and were exercised by the verification.
- `1841daa8` — placeholder panels for the debug state today's
  cores do not keep: blank, labelled `WAITING ON CORE`, each
  **feature-detecting the exact API in HANDOFF-DEBUG-CORE.md**;
  the moment a core provides the API, the panel fills in live
  with no page change. Plus watchpoint hits surfaced in the
  trace tab and a CORE DEBUG API presence list in the
  debug-log export.

The page now waits on these core APIs (the supporting track,
§6.5; full spec in HANDOFF-DEBUG-CORE.md): `machine.mmuStats`,
`machine.jitHot(n)`, `machine.dev.nvme.totals`,
`machine.dev.volumes`, `machine.dev.sep.state`,
`machine.lastTrace(n)`, fast-engine `machine.caps.lastPcs` +
`machine.lastPcs(n)`, fast-engine `machine.snapshot()` /
`machine.restore()`, Wasm `excTrace`, and the
`createMachine.onPanic` / `createMachine.onEvent` hooks the
page already assigns. Verification: `build/verify_site.mjs`
(36/36 at the redesign's close, including the kernel booting
through the page's own boot handler to the root-device wait);
as each API lands, flip its assertion in the harness from
"placeholder shown" to "panel populated" (the checks are
commented `HANDOFF-DEBUG-CORE`).

---

## 6. PROJECT 1 — full userspace boot with a shell

Order is mandatory: **Phase 0 (§6.0) → SEP + keybag (§6.2) →
shell (§6.3) → networking (§6.4)**, with the debug-core track
(§6.5) running as a supporting track whenever it does not
distract from the mission. Every step names its proof. A step
is done when its proof exists as an artifact (a boot log, a
transcript, a gate run), not when its code is written.

### 6.0 Phase 0 — reconcile the two lines (step zero)

Dependency: the user's fresh go-ahead (rule 11). Assets: §3.

- **R1 — Inventory both trees.** List, file by file, what the
  canonical tree (`~/workspace/xnu-browser/build/`) holds that
  the repo lacks (the f571–f577 SEP pack fields and harnesses,
  `krnl11-sh/`, the f-seed lineage, `f570_boot.cjs`,
  `procursus/`, `build_tc.py`, the mkmirror tool, the SESSION
  STOP §(3) file list is the starting manifest) and what the
  repo holds that the canonical tree lacks (all of §5.3).
  *Proof:* the inventory is committed as a reconciliation note
  in the repo log (first entry of the merged series, r41).
- **R2 — Re-derive and verify the canonical rootfs.** Per §3:
  re-extract from Apple's IPSW, verify SHA-256
  `293bbcc9…f246`, confirm the surviving overlay + f-seeds
  apply against it (the f566 seed boots to its recorded
  signature: all 7 volumes, launchd, MKB stall).
  *Proof:* the hash line and the f566-signature boot log.
- **R3 — Settle the rootfs discrepancy.** Compare the canonical
  image (8,483,792,384 B) with the repo extraction
  (8,483,758,080 B): partition layout, the 34,304-byte
  difference, NXSB block counts. Decide the merged tree's
  authoritative base and record WHY, with the byte evidence.
  *Proof:* a logged verdict citing both images' layouts; both
  lines' subsequent boots use the settled base (or the log
  records why each keeps its own, with the equivalence proven
  by a boot on each).
- **R4 — Unify the pack.** Merge the two pack lineages into ONE
  pack definition: every field either line consumes (canonical
  `sepModel` / dart-sep windowResets / iopRegions lineage;
  repo `idleLoop` / `sepFirmware` / `chosenEnv` / `timing` /
  iBootAddedProps lineage; both lines' device models). Leave
  ONE packcheck that validates EVERY copy (canonical
  build/site/app copies and repo build/docs/BUILTIN_PACK
  copies — if the merged tree keeps both layouts, the check
  covers all of them).
  *Proof:* the unified packcheck prints all copies identical,
  from both harnesses.
- **R5 — Merge the code.** Bring the canonical SEP-era
  pack/devices state and the repo r-series state into one
  `build/` tree in the repo: `emu.js`, `devices.js`, `boot.js`
  must simultaneously satisfy (a) the canonical f573 signature
  (SEP manager registers on the canonical seed lineage) and
  (b) the repo r35 signature (sepOS boots on the repo lineage).
  The Wasm core must still lockstep against the merged
  `emu.js`. Conflicts are resolved by evidence (a boot, a
  trace), never by picking the newer file.
  *Proof:* both signatures reproduced by the merged tree
  (R6), plus the gate suites of both lines green on it.
- **R6 — The two-signature boot exam.** Boot the merged tree
  BOTH ways: (i) canonical seed lineage (f569 seed on the
  settled base) — expected: all 7 volumes mount, launchd runs,
  the boot reaches the SEP frontier exactly as f573/f566
  recorded (or better, if R5 changed something — any
  difference is a frontier, logged with a hypothesis before
  further work); (ii) repo lineage (r39 state) — expected:
  SEP booted, data protection passed, Data mounted, MKB_INIT
  stops at the missing system keybag, exactly as r38/r39
  recorded. *Proof:* both boot logs, filed; any signature that
  does not reproduce is Phase 0's remaining work, not §6.2's.
- **R7 — Bring the shell staging into the merged tree.**
  Transfer from the canonical tree: `krnl11-sh/` (source + the
  signed 67,040 B binary), the f569 placement record, the
  f570 harness, the Procursus audit (the deb list, minos /
  CodeDirectory / CDHash results, the linkage audit) and
  `build_tc.py`. Commit OUR code (shell source, harness,
  author scripts, audit notes). The .deb files themselves and
  all Apple binaries stay local and git-ignored, fetchable per
  the audit list — check `git ls-files` before the push.
  *Proof:* the merged tree contains the staging; a fresh
  checkout plus the audit list reproduces it.
- **R8 — One log.** The merged line logs in the repo
  `build/STAGE5-LOG.md`, continuing at **r41**, in the
  established format (hypothesis + predicted signature BEFORE
  the run, verdict after, artifacts cited). The canonical log
  stays as the f-series record; r41's entry cross-references
  the SESSION STOP checkpoint it resumes from.
  *Proof:* the r41 entry exists and R1–R7 cite it.

**Phase 0 acceptance:** R6's two signatures reproduced on one
tree, one pack, one packcheck, both gate suites green, the
rootfs question settled in the log. Only then does §6.2 begin.

### 6.2 Phase A — SEP session bring-up and the keybag

Authorization (user, 2026-12-07, unchanged): build the SEP as a
BEHAVIORAL model first — mailbox-level answers keyed to the
real ROM + decrypted sepOS (§3), per the Inferno precedent
(invented-but-consistent fused keys; no public raw A13 UID/GID
extraction exists). A dedicated ROM-running SEP core may
replace the model later behind the same mailbox interface. The
model may never fake RESULTS (rule 2): its answers must be
protocol-correct and state-consistent, and its key material is
derived and stored by the model, persisted where sepOS
persists it.

The steps run in order. Steps A1–A2 close the canonical line's
open question; steps A3–A10 replay the repo line's proven path
on the merged tree (each is already proven on the repo line —
on the merged tree each must re-prove, because R5 changed the
tree); steps A11–A16 are the unfinished frontier.

- **A1 — The PMGR power-gate step (canonical line's queued
  step, FIRST).** Decode the SEP PS-register address from the
  PMGR ps-regs/devices properties (SEP = device-table index
  114, field[2] = 0x0900001f), or trace the PMGR 'Wait' call
  around the 'wait_for_power_gate' reference at
  0xFFFFFFF0074DC3F0. Set that PS register's reset value to ON
  in `pack.pmgrModel.resetValues` (all pack copies; unified
  packcheck green before the boot). Boot the canonical seed
  lineage as the exam. *Expected signature:* the AP writes
  CPU_CONTROL (0x44) + an EP0 SEND to the SEP window, answers
  HELLO with HELLO_REPLY, and the stock EPMAP/discovery flow
  proceeds. *If the signature does not appear:* stop,
  re-diagnose from the written-register census + PC sampling,
  log the new hypothesis before changing anything else. Do
  NOT re-send EPMAP before `_setPowerState` (f576 panic) and
  do NOT re-try an unprompted HELLO (f577 refuted).
  *Dependency:* Phase 0 (R2/R6 give the boot this runs on).
- **A2 — Reconcile the two SEP stories with the A1 evidence.**
  From A1's outcome plus r23's finding (cold boot never calls
  bootSEP; userspace loads sepOS), state in the log which of
  these the merged tree's boot actually does, and which path
  §6.2 follows from here: (i) if A1 releases the SEP CPU and
  the manager's own flow proceeds, follow it and capture the
  discovery exchange verbatim before answering anything;
  (ii) if the merged boot follows the repo path (manager waits;
  userspace loads sepOS), A3 onward is the path and A1's
  finding is recorded as the canonical block's explanation.
  *Proof:* a logged verdict citing A1's register census and
  the boot's own lines. No step after this one may contradict
  it without new boot evidence.
- **A3 — SEPFW preload, placed safely.** The fake iBoot
  preloads the real SEP firmware image and publishes
  `/chosen/memory-map` SEPFW + `sepfw-load-at-boot=1`, with
  the placement rules r19–r22/r33 established: trust cache at
  0x800800000 (`memory.anchorGap` 0x804000), SEPFW above the
  coprocessor-buffer DRAM range, and (for the userspace load
  path) SEPFW after the ADT inside `top_of_kernel_data` so it
  survives the TTBR1 switch. *Expected signature:* no
  "page locked down" panic; AppleSEPManager registers, power
  state 0 -> 2, control endpoints created.
- **A4 — Discovery advertisements.** The sepOS model
  advertises, when the AP enables the mailbox: `sks` (id 8),
  `xars` (9), `xarm` (10), `arts` (11), `artr` (12) — EP
  0xFD opcode 0 (advertise_ep) + opcode 1 (advertise_ep_ools,
  [1, 64] pages both directions). *Expected signature:* all
  advertisements consumed; the `sep-endpoint,sks` nub built;
  AppleSEPXARTService and AppleSEPARTService attach and start
  (no `kXART_buffer_size` REQUIRE panic — that was the 1-page
  OOL failure, r26).
- **A5 — Platform UUID.** `/chosen` carries `unique-chip-id`
  (the model-fixed ECID, pack `chosenEnv`). *Expected
  signature:* IOPlatformUUID publishes; `init_data_protection`
  returns from `gethostuuid` instead of blocking forever
  (r28).
- **A6 — The gigalocker file.** Author
  `/private/xarts/<IOPlatformUUID>.gl` into the xART volume
  the restore way (r29: created exclusively, preallocated
  contiguous, 6 MiB zero-filled, mode 0600). *Expected
  signature:* "Gigalocker file (...) exists" +
  "Gigalocker initialization completed" from
  init_data_protection.
- **A7 — The personalized SEP IMG4.** Author
  `<Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4`
  (r32: Apple's IM4P unchanged + IM4M issued by the model's
  signing root; ECID/CHIP/BNCH from the pack; sepi DGST =
  SHA-384(IM4P); `tools/author_sepimg4.py`). Do NOT preset
  `sepfw-loaded` (r31 refuted — the kernel sets it).
  *Expected signature:* seputil reads the image and calls the
  kernel's load-firmware method; `AppleSEPFirmware::
  _copyInFirmware` completes (r33).
- **A8 — The SEPROM bootstrap.** Model EP 0xFF (r34/r35):
  reply op+100; status state machine 1 at reset -> op 5
  (BootTz0) -> 105 -> status 2 -> op 6 reads the IMG4 from
  the SEPFW region, verifies it against the model signing
  root / ECID / sepi digest -> 106. *Expected signature:*
  "SEP accepted IMG4"; the rom-img4 verdict logged 'ok'.
  The full `_bootAction` opcode table (from Claude's V4,
  decoded at 0x…8c0e690): 101 ping, 102 status, 103/104
  data, 105 Tz0 accepted, 106 IMG4 accepted, 107 SEPART
  accepted, 108 resumed, 201 log, 202/255 panic. Fixed
  endpoints the kernel asserts on: EP_CONTROL,
  EP_BOOTSTRAP (0xFF), EP_L4INFO, EP_XART_SEP_SLAVE,
  EP_TESTING, EP_LOWEST_FIXED; SEP states SEP_ASLEEP,
  SEP_OS_SLEEPING, SEP_OS_ACTIVE.
- **A9 — sepOS alive + control endpoint.** After the AP's
  EP 0xFE op 16 (shmbuf), the model sends control EP 0 op 21
  (OS Active) -> `AppleSEPManager::notifyOSActive` (state
  5 -> 7, "SEP/OS is alive"); control-endpoint tagged
  requests (ops 2–5 OOL addr/size per endpoint, op 20
  security mode) are answered per r37. *Expected signature:*
  no "SEP/OS failed to boot at stage 1" panic; FIPS POST
  completes; MKB_INIT runs; SEP EP 8 (sks) is enabled.
- **A10 — sks transport framing.** SEP messages are raw
  u64, not RTKit (from Claude's V4): byte 0 = endpoint,
  byte 1 = tag, byte 2 = opcode, byte 3 = param, bits
  63:32 = data; the A7IOP mailbox is the standard transport
  (send 0x8800/0x8808, receive 0x8830/0x8838, control
  0x8108/0x810C). Requests arrive on EP 8
  with their record in the endpoint's OOL in-buffer behind
  dart-sep (register 0 = SID 0 TTBR, 2 levels, 16 KiB pages —
  walk it, do not assume identity mapping). Reply frames:
  ep 8, tag|0x80, same op, byte 3 = signed status, bytes 6–7
  = reply length in the OOL out-buffer; replies are pushed
  AFTER the send returns (pushLater — an in-send reply is a
  lost wakeup, r38). *Expected signature:* no "sks timeout
  strike" lines; the keystore's sends are answered and the
  conversation continues past framing into payload.
- **A11 — sks negotiate (op 1).** Decode the 0x64-byte
  negotiate record through the r39 codec (header item u32
  0x50 + 80-byte call header; transform item; status u32;
  buffer items u32 len + 4-aligned data) and reply with a
  REAL negotiation result in the same codec — not an echo.
  *Expected signature:* the keystore stops printing "failed
  to negotiate, defaulting to v1" and proceeds with the
  negotiated version. *Dependency:* r39's codec notes
  (commit `d3cf6823`) are the starting spec; where they are
  incomplete, the traffic itself is the spec — capture the
  request verbatim before answering.
- **A12 — refkey creation (op 2).** Implement the 0x470-byte
  op-2 request: derive the reference key from the model's
  consistent fused keys, store it in the model's keybag
  state, return it in the codec. *Expected signature:* the
  keystore stops printing "failed to create refkey".
- **A13 — The system keybag.** MKB_INIT opens
  `/private/var/keybags/systembag.kb`. On a real device,
  restore creates it; here the MODEL creates it through its
  own create path (A11/A12 working), with keys derived from
  the model's fused keys, wrapped by the model, and the file
  authored into the Data volume the restore way — bytes the
  model's open path can read, produced by the model's create
  path, never hand-assembled to merely look right (rule 2).
  *Expected signature:* MKB_INIT opens the keybag instead of
  printing "Can't load the keybag".
- **A14 — Remaining sks operations, as traffic demands.**
  Op 3 (0x8c) and op 4 (0x6c) DER parameter sets {cb, kt, oo},
  class-key operations, unlock — implement each from the
  observed request, in the codec, with real model state.
  *Expected signature:* the keystore conversation completes
  each operation it starts; every request/response pair is
  in the mailbox traffic log.
- **A15 — Keybag acceptance (the cross-boot test).** Boot N:
  the system keybag is created/unlocked and MobileKeyBag
  reports the system keybag unlocked. Boot N+1, on boot N's
  overlay: the SAME keybag opens — no recreation, no
  re-wrap, no planted state. *Proof:* both boots' logs; the
  overlay diff showing the keybag file written in boot N and
  only read in boot N+1.
- **A16 — Data-protection + keybag boot tasks pass.**
  launchd's `data-protection` and `keybag` boot tasks exit
  successfully; the Data volume mounts from the
  keybag-unlocked state (it already mounts as a volume —
  A16 is about the tasks and the unlock, not the mount
  alone). *Proof:* the boot's own task-exit lines; no
  boot-task panic.
- **A17 — Daemon bring-up begins.** launchd completes its
  initialization and starts the must-run set from
  USERSPACE-TRIAGE.md (22 daemons). Census the UART log
  against the triage list: each must-run daemon is marked
  started / crashed-with-reason / not-yet-reached.
  *Proof:* the census table, from the boot's log.
- **A18 — Work the needs-model set as it blocks.** The 51
  needs-model daemons and the remaining SEP-gated set (8
  hard SEP-gated incl. keybagd, which A11–A16 unblock) are
  triaged one at a time, in the order the boot reaches them:
  each gets a device model, a behavioural model, or a logged
  "cannot run, why" — never a silent skip.
  *Proof:* the triage table's final state for every daemon
  the boot reaches.
- **A19 — launchd init completes.** A full boot in which
  launchd finishes initialization and the machine settles to
  idle with the must-run set alive — no boot-task panic, no
  MKB stall. *Proof:* the boot log end-to-end + the A17
  census.
- **A20 — Phase A gate.** ONE full gate-suite pass (both
  lines' suites, §4 rule 6) on the final merged tree, logged.

**Phase A acceptance (= HANDOFF-V3 Part A acceptance, kept
verbatim in substance):** a boot in which launchd passes
MKB_INIT, MobileKeyBag reports the system keybag unlocked,
launchd completes its initialization (daemon bring-up begins —
the must-run set from USERSPACE-TRIAGE.md starts appearing in
the UART log), and a second boot re-opens the same keybag —
all from the boots' own logs — followed by the A20 gate pass.

### 6.3 Phase B — the usable shell

Starts the moment §6.2's acceptance holds. Almost everything
is already built (§5.2); this phase is placement, proof, and
hardening. (These are HANDOFF-V3 Part B's B1–B5, expanded;
the correspondence is noted per step.)

- **S1 — First prompt (V3 B1).** Boot the f569 seed (merged
  lineage) under the f570 harness. launchd completes init,
  spawns `/System/Library/LaunchDaemons/com.krnl11.sh.plist`,
  and the `krnl11#` prompt appears on /dev/console. The shell
  runs as ROOT with the whole filesystem in reach — the
  device's full root access point, by design.
  *Proof:* the UART transcript showing the prompt.
- **S2 — The acceptance transcript (V3 B1).** The harness
  drives, and the full UART transcript is kept as the
  artifact: REAL external binaries against the real
  filesystem — `/bin/df`, `/bin/ps`, `/usr/bin/vm_stat`,
  `/sbin/mount` — each with its real output and exit code.
- **S3 — Exit codes and a pipeline (V3 B1).** In the same
  transcript: a failing command's real exit code (a
  nonexistent path), a bad-flag invocation's real exit code,
  and a `ps | cat` pipeline producing ps's real output
  through the pipe.
- **S4 — Honest built-ins (V3 B1).** Built-ins appear ONLY
  where no binary exists in the image (ls/cat/uname/pwd —
  the full /bin, /sbin, /usr/bin, /usr/sbin, /usr/libexec
  inventory is in the canonical log), and the transcript
  labels built-in vs external for every command it runs.
- **S5 — Shell persistence (V3 B1).** Write a file in the
  shell, reboot on the same overlay, read it back.
  *Proof:* both transcripts. (Overlay persistence is proven
  for the boot's own writes since f560; prove it for shell
  writes too.)
- **S6 — Toolset placement (V3 B2).** Place the audited
  Procursus set (§5.2) onto the Data volume via a new seed
  in the f569 lineage; every binary's CDHash goes into our
  trust-cache module (regenerate with
  `build/krnl11-sh/build_tc.py`, extended to the set).
  *Proof:* the seed record verification (as f569's was) +
  the regenerated module's CDHash list matching the audit.
- **S7 — Every tool verified running (V3 B2).** In the
  shell, each tool actually runs: coreutils (ls, cat, cp,
  mv, rm, mkdir, echo, env, wc, head, tail, and the rest of
  the audited set, one by one), bash 5.2.21 (interactive use
  + a script), dash as /bin/sh, grep, sed, debianutils.
  Real bash then becomes the shell (the bootstrap shell
  hands over / yields PATH to it). A tool that fails gets a
  named reason in the log (missing dylib, syscall gap,
  code-signing refusal) and a fix or an honest
  "cannot run, why" entry — never a substitute
  implementation (rule 7).
  *Proof:* the toolset table — every tool: runs /
  cannot-run-with-reason — from transcripts.
- **S8 — SSH placement (V3 B3).** OpenSSH 9.7p1 (server +
  client, already audited) placed with a launchd job for
  sshd, host keys generated and persisted on Data, one
  login account.
- **S9 — SSH loopback proof (V3 B3).** From inside the
  shell, `ssh localhost`: real sshd doing real crypto
  against the real keybag-unlocked filesystem; the session
  runs a remote command and shows its real output.
  *Proof:* the ssh session transcript (authentication +
  command output).
- **S10 — Serial hardening (V3 B5).** Serial RX under
  interactive load: long pastes arrive intact, Ctrl-C
  interrupts a running command, line editing works under
  bash.
- **S11 — Respawn cycle (V3 B5).** Kill the shell job;
  launchd respawns it; the prompt returns and accepts
  commands. *Proof:* the transcript across the kill.
- **S12 — Usable-shell gate (V3 B5).** S1–S11 acceptances
  all logged from artifacts, the S7 toolset table complete,
  and one full gate pass on the final tree.

**Phase B acceptance:** the §9 Project 1 shell criteria —
the transcript artifacts exist, every acceptance command's
real output + exit code is in them, the file survives the
reboot, the toolset table is complete, and sshd is proven
over loopback. Networking (§6.4) completes Project 1.

### 6.4 Phase C — networking (toggleable, honest)

The user requires networking the shell can use, with a
Wi-Fi/Ethernet ON/OFF toggle in the device UI (§7's app and
§7.4's test UI). The toggle must bind to a REAL device
model: with networking off, the device is absent; on, the
stock kernel binds it. Broadcom Wi-Fi is out of scope (the
logged assessment, §5.2). Path: USB host-controller +
ECM/NCM device model feeding a user-mode NAT (the
slirp-class approach).

- **N1 — USB host-controller model.** Model the t8030 USB
  host controller far enough that the stock kernel's USB
  stack enumerates a bus. *Proof:* the boot log's USB
  enumeration lines.
- **N2 — ECM/NCM device model.** Behind the controller, a
  USB ECM (or NCM — pick by what the stock kernel's drivers
  bind first, from the kernel's own personalities) network
  device. *Proof:* the kernel binds its Ethernet driver to
  the device (the boot log names it).
- **N3 — Interface present (on-state proof).** With the
  model enabled, `ifconfig` in the shell shows the
  interface. *Proof:* the ifconfig output in a transcript.
- **N4 — Address + NAT.** DHCP/address assignment through
  the user-mode NAT; the guest's stack configures the
  interface. *Proof:* ifconfig showing the assigned
  address; the NAT's connection table entry for the lease.
- **N5 — Outbound proof.** From the shell, a real outbound
  connection through the NAT: an ssh session OUT to a
  host-side endpoint, or a TCP connect with real data
  both ways. *Proof:* the transcript.
- **N6 — Toggle off (absent-state proof).** The UI toggle
  (§7/§7.4) removes the device: `ifconfig` no longer shows
  the interface; an attempted connection fails the way it
  fails on a device with no network. *Proof:* ifconfig +
  the failed attempt, in a transcript.
- **N7 — Toggle on again.** The device returns; N3–N5
  repeat. *Proof:* the transcript.
- **N8 — Networking gate.** N1–N7 logged; the toggle's
  binding is the device model's presence, nothing else —
  no fake interface, no presented-as-working stub (rule
  2).

**Phase C acceptance (= V3 B4 acceptance):** the
transcripts + the toggle demonstrably removing/presenting
the interface (`ifconfig` output in both states).

### 6.5 Supporting track — the debug-core APIs

From HANDOFF-DEBUG-CORE.md (repo root; the full spec, field
shapes, and per-item console probes live there). The page
already feature-detects every item; each lands independently,
in this priority order, whenever it does not distract from
§6.0–§6.4. After each: regenerate the page
(`node build/build_site.mjs`), flip its assertion in
`build/verify_site.mjs` from "placeholder shown" to "panel
populated", run the full site verification, push.

- **D1 — `machine.mmuStats`** (JS engine first): TLB hit /
  miss, walks, walk faults, invalidations, counted in the
  translation path. *Acceptance:* the HANDOFF-DEBUG-CORE §1
  console probe (`tlbHits + tlbMisses > 0`, `walks > 0`
  after a boot); the RAM tab renders the counters + hit
  rate.
- **D2 — `machine.dev.nvme.totals`**: lifetime command
  totals counted at submission in the NVMe model (total /
  admin / reads / writes / flushes / other, bytesRead /
  bytesWritten, byOpcode) — replacing the page's
  truncated-log floor numbers. *Acceptance:* the §3 probe
  (total ≥ the retained-log count and growing past 6,000;
  bytesWritten > 0 after guest writes).
- **D3 — `machine.lastTrace(n)`** (JS engine): the
  execution-time trace ring (PC + instruction word captured
  in the step loop, capacity exposed as
  `machine.traceCapacity`). *Acceptance:* the §6 probe —
  single-step a known sequence; ring words match the words
  at those PCs as of execution, including after a `patch`.
- **D4 — Wasm trace parity**: `machine.lastPcs(n)` +
  `machine.caps` on the Wasm machine. *Acceptance:* the §7
  probe (`caps.lastPcs === true`, ring non-empty after a
  boot; the Trace tab shows the full view on the fast
  engine).
- **D5 — `machine.jitHot(n)`**: per-block execution counts
  in the JS JIT, top-n by execs. *Acceptance:* the §2
  probe (non-empty, sorted array after a few hundred
  million instructions with the JIT on).
- **D6 — `machine.dev.volumes`**: the disk layer's
  device-view of volumes (per GPT partition / authored
  volume: name, role, sizeBytes, reads, writes,
  lastAccessIc) — labelled device view; guest mount state
  stays UART truth. *Acceptance:* the §4 probe (System
  volume reads growing during boot).
- **D7 — `machine.dev.sep.state`**: the SEP model's own
  state snapshot (booted; endpoints with
  down/discovered/session/active; session
  established/kind; keybag status in the model's
  vocabulary). Update on the events that change it.
  *Acceptance:* the §5 probe at the SEP frontier. NOTE:
  this item's vocabulary grows teeth during §6.2 — land
  it alongside A9–A14, when the model HAS session and
  keybag state to report.
- **D8 — Wasm snapshot/restore + `excTrace`**: the same
  snapshot object shape as the JS engine (a snapshot taken
  on one engine restores on the other), and
  `WasmCore.createMachine.excTrace` with the JS core's
  record shape. *Acceptance:* the §7 probe (save on the
  fast engine, reset, load, resume from the snapshot's
  instruction count).
- **D9 — `onPanic` / `onEvent` calls**: the page already
  assigns both on both factories; the cores call them
  (panic/fatal conditions; stage-worthy events — SEP
  session established, keybag state change, volume first
  served). *Acceptance:* the §8 probe (a core-reported
  panic reaches the Problems card; a test onEvent lands
  in the Events tab).

---

## 7. PROJECT 2 — the actual UI: the iPad shell app

Starts when Project 1's shell is proven (§6.3/§6.4
acceptances logged). The app already exists in skeleton
(v1.2 delivered 2026-11-26; v1.3's kernel-boot gate met
2026-12-01). This project makes it the shell's home.
Sources: repo `native/`, canonical
`~/workspace/fakedevice-native/` (app + SYNC-DELTA.md).

### 7.1 Swift core sync (V3 C1)

The JS core is canonical. The Swift core was audited
2026-11-30 as current only through frontier 34. Port, in
dependency order, everything since:

- **P1 — Pack first.** The pack JSON hard-fails
  `TranslatorPack.load` until the Swift structs match the
  current (merged, §6.0 R4) pack. Port the merged pack's
  schema; fix the app's pack-download source, which has
  served a stale pre-F35 snapshot.
  *Proof:* the app loads the merged pack with no schema
  failure.
- **P2 — Storage IOP + overlay writes.** The ASCWrap/NVMe
  model, byte-verified reads, COW overlay writes, GPT
  synthesis (r11), MDTS 8 (r12).
- **P3 — APFS authoring support.** The merged tree's
  volume-authoring state (the overlay seeds / authored
  volumes) loads and verifies identically in Swift.
- **P4 — Device models since F34.** PMGR reset values and
  DVFM data, the real AIC, the AES FIFO model (r9/r10),
  SMC answers (r7), RTKit ping (r6), the power-ack
  ordering (r4).
- **P5 — The SEP model, whole.** The mailbox transport,
  SEPFW preload + placement, discovery advertisements,
  the SEPROM bootstrap, the control-endpoint replies, the
  sks transport + codec, and the keybag service with its
  persistent state (§6.2 A3–A14 as implemented on the
  merged JS core). The keybag state format must match the
  JS model's byte-for-byte: **a keybag made in the web
  stage opens in the app, and vice versa** — that
  cross-implementation open is a required test, not a
  hope.
- **P6 — Shell-era state.** The seed lineage / overlay
  with the shell + toolset placed (§6.3 S6), sshd's host
  keys, and the networking device model (§6.4) behind the
  toggle.
- **P7 — Parity, per frontier.** For each ported frontier,
  the Swift core reproduces the JS boot's UART output on
  the same seed up to the same instruction milestone.
  Keep a parity table in the log (frontier / seed /
  milestone / match). Work from `SYNC-DELTA.md`, updating
  it as you go.
  *Proof:* the parity table complete through the §6.2
  acceptance boot.
- **P8 — The engine decision, flagged not taken.** The
  repo line now also has the Rust/Wasm core (§5.3),
  lockstep-proven against emu.js, and Claude's earlier
  V4 proposed compiling that core natively for the app
  instead of completing the Swift sync. **The standing
  instruction is Swift** (the user's, 2026-11-26: the
  native core is Swift; JS stays the web version +
  reference). Do not silently switch engines. If the
  Swift sync stalls on evidence, present the parity data
  and ask; the decision is the user's.

### 7.2 First-open acquisition (V3 C2 — settled design, do not redesign)

On first open the app imports TWO things, separately:
(1) the XNU kernelcache, (2) the iPhone 11 translator
pack. Acquisition is FULLY AUTONOMOUS:

- **Q1** — Fetch the pack from the repo; validate it
  against the app's schema (P1).
- **Q2** — Resolve the iOS 14.8 IPSW via the ipsw.me API.
- **Q3** — Range-request ONLY the ~16 MB kernelcache
  entry out of Apple's IPSW (not the ~6 GB file).
- **Q4** — Inflate the entry; unwrap the IM4P; LZFSE-
  decompress.
- **Q5** — Verify size 46,748,272, Mach-O magic, and the
  §3 SHA-256. File the kernel ONLY after all three
  match.
- **Q6** — Manual import remains available as the
  fallback only. Apple's binary travels Apple → device
  directly; it is never hosted by us.

*Proof:* a fresh install (no prior state) completes
Q1–Q5 unattended on the device (§7.5's verdict covers
it).

### 7.3 The shell surface (V3 C3 — the product UI for this phase)

- **U1** — A terminal surface bound to the emulated
  /dev/console: the boot log streams, then the `krnl11#`
  prompt is live; the user types real commands and gets
  real output.
- **U2** — Hardware-keyboard support (the user's iPad
  has one), plus an on-screen keyboard that does not
  cover the prompt line.
- **U3** — Design constraints (the user's, hard): high
  contrast, low clutter, minimal tiny text — with
  NATURAL proportions that respect the device text-size
  setting, never artificially inflated UI. The settled
  panel: iPad Air M3 11-inch, 1180×820 pt, DPR 2,
  native 2360×1640.
- **U4** — Controls on the shell surface, minimal:
  boot/pause/reset, the networking toggle (§6.4 — bound
  to the real device model), and a Files hand-off for
  the overlay image (import/export). Nothing else — the
  test surface is §7.4.

### 7.4 The rename pass (folds in here)

One pass, so nothing leans on GitHub redirects:

- **N-a** — Repo `a-user-of-python/fakedevice` →
  `a-user-of-python/krnl11`.
- **N-b** — Pages slug updated with the repo.
- **N-c** — Bundle id `com.user.fakedevice` →
  `com.user.krnl11`.
- **N-d** — The app's pack-download URL updated to the
  renamed repo in the same pass.
- **N-e** — README, badges, and the site's own links
  updated; the old URLs' redirect behaviour verified,
  not assumed.

### 7.5 Delivery and acceptance (V3 C3)

- **V-a** — Build the unsigned IPA, named
  `Krnl11* v<version>.ipa`, delivered as a chat
  attachment with the label ending in .ipa.
- **V-b** — The user sideloads it on the iPad. On the
  device: first-open acquisition completes (Q1–Q5), the
  machine boots to the shell prompt, and the user runs
  the §6.3 acceptance commands by hand.
- **V-c** — **THE DEVICE VERDICT is the acceptance** — a
  host/CI pass is not.

### 7.6 Part D — experimental UI (TESTING ONLY)

An experimental UI whose only job is to make the
emulator and the shell testable. It is explicitly **for
testing only**: not the product UI, no product promises,
impossible to mistake for one (label it EXPERIMENTAL /
TEST ONLY on its face). Build it AFTER Project 1 is
proven (it can start during §7.1–§7.3, reusing the same
hooks).

Where it lives:

- **T1 — Web stage panel (primary):** the stage page
  gains a test console beside the existing stage — the
  public face unchanged, the test console behind an
  explicit "Experimental test UI" entry point. (Today's
  debug-console redesign, §5.5, already provides much
  of this surface on the page; T1 is about the
  test-specific controls below, not a second redesign.)
- **T2 — In-app debug screen:** the same surface inside
  the iPad app, behind a settings toggle that defaults
  OFF.

What it must expose:

- **T3** — Boot controls: boot / pause / resume / reset,
  seed picker (the f-seed lineage), instruction-cap
  setting, snapshot save/load.
- **T4** — Live UART console with input (a second shell
  surface for testing serial RX under load).
- **T5** — Device inspector: per-device traffic views —
  the SEP mailbox log, NVMe read/write counters, PMGR
  reset values in effect, mounted-volume list as the
  boot sees it.
- **T6** — Keybag/SEP state panel: session state
  (HELLO/HELLO_REPLY/EPMAP seen or not — or, on the
  merged SEP path, the SEPROM/discovery/sks states of
  §6.2), endpoint registry as modelled, keybag
  created/opened status per boot. (This is the product
  surface for §6.5 D7's data.)
- **T7** — Networking toggle + NAT connection table
  (§6.4's test surface).
- **T8** — One-tap acceptance runner: executes the
  §6.3 S2–S4 command set against the running machine
  and saves the transcript next to the boot artifacts.

Rules for the test UI:

- **T9** — Testing only: no polish pass, no onboarding,
  no product copy. If a control would be dangerous in a
  product (raw memory peek, forced EPMAP, HELLO
  injection — the f576/f577 diagnostics), it belongs
  HERE, clearly labelled as a diagnostic, and never in
  §7.3's surface.
- **T10** — Every diagnostic action the UI can take must
  also be loggable as a log entry with its predicted
  signature — the UI is a harness front-end, not a new
  source of truth.

**Part D acceptance:** the user can, from the test UI
alone: boot to the shell, watch the SEP session
establish, run the acceptance set, toggle networking
off/on and see `ifconfig` change, and save a snapshot —
all without touching a terminal on the host.

## 8. Milestones — do not declare early

- **Lines reconciled:** §6.0 acceptance (two signatures,
  one tree).
- **SEP session live:** §6.2 A15/A16 (keybag opens,
  re-opens next boot; boot tasks pass) — from boot logs,
  both boots.
- **Userspace up:** §6.2 A19 (launchd init completes,
  must-run census clean).
- **Usable shell:** §6.3 S12 + §6.4 N8 (transcripts,
  toolset table, SSH, toggleable networking).
- **iPad shell app:** §7.5 — the user's device verdict.
- **Experimental test UI:** §7.6 acceptance — the user's
  run-through.
- SpringBoard, and Stage 7 productizing beyond the
  §7.4 rename, are NOT in this handoff. Stop after
  §7.6 and report.

## 9. Definition of done — the whole handoff

- **Project 1 is done** when a boot of the merged tree
  reaches a working root shell running real commands —
  launchd through MKB_INIT, the keybag created in one
  boot and re-opened in the next, the must-run daemons
  up, the §6.3 acceptance transcript on file, the
  toolset table complete, SSH proven over loopback,
  and networking proven in both toggle states —
  **reproducible from the logged recipe** (assets per
  §3, seeds and overlays per the log, no step that
  exists only in someone's memory).
- **Project 2 is done** when the app on the user's iPad
  boots to that shell (§7.5's device verdict), with the
  rename pass (§7.4) landed and the test UI (§7.6)
  available and labelled.
- **Until both are done, keep going.** Stage to stage,
  frontier to frontier, in the order given. A plan is
  not progress; a partial stage is not a milestone; a
  single green check is not a gate. When you are
  blocked, the block is a frontier: diagnose it, log
  the hypothesis and the predicted signature, and run
  the exam. That is the whole method, and it has
  carried this project from an interpreter skeleton to
  the keybag's door — finish it.

---

## Appendix A — every commit on `main`, grouped

All 164 commits on `main` as of this handoff's push, oldest
first, grouped so the story reads. Descriptions are the
commit subjects, with the r-line log's verdicts folded in
where a subject is terse (bracketed glosses are this
handoff's, not the commit's). Purposes, in the user's
words: so you can understand exactly where we are.

### Group 1 — 2026-11-26 → 2026-12-01: founding, the native app, the frontier-sync era

The project is created (web implementation + native Swift apps), the translator pack is adopted, autonomous first-run acquisition lands, the Swift core syncs through the early frontiers with the CI parity gate, and HANDOFF.md is written at frontier 48. Authorship as stamped today (see the re-stamp note after Group 2).

- `4719541a` 2026-11-26 — FakeDevice — web implementation and native Swift apps
- `92d9e022` 2026-11-26 — Web implementation (stage 4 snapshot): emulator core, boot chain, pages, tests
- `c9472fb8` 2026-11-26 — Native scaffold: multiplatform SwiftUI app (placeholder core), Xcode project, macOS arm64 + iPadOS CI
- `3ff3fe94` 2026-11-26 — Fix macOS build (guard iOS-only modifier) and ship a manual Info.plist so file-sharing keys land in the built app
- `158392b2` 2026-11-26 — Add macOS Intel (x86_64) CI: native Intel build, universal lipo check, core smoke job
- `e0c9579a` 2026-11-26 — Set ARCHS to ARCHS_STANDARD on the app target so macOS Release builds are universal (arm64 + x86_64)
- `926a3fbf` 2026-11-26 — Document the macOS x86_64 (Intel) lane and its performance notes
- `b0ac37aa` 2026-11-26 — Fix Intel workflow startup failure: hashFiles is not allowed in a job-level if — gate the core smoke steps at step level instead
- `6440611a` 2026-11-26 — Scrub personal name from workflow comment
- `f0cb19bb` 2026-11-26 — Remove app-local EmulatorCore.swift — the contract now comes from FakeDeviceCore's sources
- `82b02376` 2026-11-26 — Native Swift core (FakeDeviceCore) + headless acceptance harness; app target wired to the real core
- `2dbd0dfa` 2026-11-26 — Translator pack adopted (canonical schema v1): core consumes the pack, deviceTreeP is the phystokv VA, apps import pack + kernel separately; fix Xcode core-group path
- `6b665599` 2026-11-26 — Fix app build (push the definition-based Machine.swift + pack protocol that the adapter already used) and add first-run download links: pack from this repo, kernel from Apple's firmware via ipsw.me
- `5a09f06d` 2026-11-26 — Autonomous first-run acquisition: app downloads the translator pack and extracts the kernelcache from Apple's IPSW itself (range requests, IM4P unwrap, LZFSE, SHA-256 verify); manual import stays as fallback
- `75bdea5e` 2026-11-26 — Fix compression_stream initialization for the deflate decoder
- `35a227ed` 2026-11-26 — compression_stream fields are non-optional pointers in Swift — use null bit-pattern pointers
- `de33226f` 2026-11-26 — 0.1.1: harden first-run fetcher — fix compression_stream nil force-unwrap crash, bounds-check all ZIP/IM4P parsing
- `695d94be` 2026-11-26 — Bump version to 0.1.1 (build 2)
- `3e985cca` 2026-11-26 — Fix compression_stream init: zero-initialized struct (memberwise init rejects nil pointers)
- `05b0a95c` 2026-11-26 — Fix compression_stream init: scratch-byte pointers (no zero-arg init in the overlay either)
- `1082d423` 2026-11-26 — compression_stream init: separate scratch bytes for dst/src (exclusivity)
- `20caa22c` 2026-11-26 — 0.1.2: pure-Swift inflate (puff port) fixes the kernel download; iPad full-screen fix; README refresh
- `4bceef5b` 2026-11-26 — FakeDevice website: the stage page as the project site, auto download (pack automatic; kernel via IPSW drop + in-tab extraction)
- `9068d27b` 2026-11-26 — Translator pack for the website (same-origin auto download)
- `b1dddb13` 2026-11-26 — pack: current translator pack (lock-regs, real arm-io ranges)
- `5aef7332` 2026-11-26 — core: pack schema gains arm-io ranges + lockRegs
- `a4383a3b` 2026-11-26 — core: ADT little-endian, ranges, dram-base/size, lock-regs (4148 bytes)
- `2573d4eb` 2026-11-26 — core: SPSR PAN save on exception entry; CNTV deadline state
- `93cee750` 2026-11-26 — core: frontiers 6,8,9,10,11,15,16,18,20 (CAS/LSE/STLUR/LDAPR/SBFIZ/PACGA/PAN/CNTV)
- `04ad7bd4` 2026-11-26 — core: frontiers 5,12,13,17 (SIMD shift groups, structures, D pairs, SADDLV)
- `403bbcc4` 2026-11-26 — harness: ADT 4148, pack assertions, 200M parity trajectory gate
- `1d38fcb8` 2026-11-26 — ci: range-fetch the 14.8 kernelcache from Apple's IPSW
- `40eefd6b` 2026-11-26 — ci: IM4P unwrap + LZFSE decode helper for the parity job
- `a22293f0` 2026-11-26 — docs: native core synced through frontier 20; parity gate in CI
- `d1bfc52d` 2026-11-26 — ci: core-parity job (fakedevice-check to 200M against the real kernel)
- `85ce24cc` 2026-11-26 — harness: fix two over-long hex literals (SP/X0 at 200M)
- `de195943` 2026-11-26 — harness: 60-90M checkpoints for divergence bisection
- `fea45c69` 2026-11-26 — harness: temporary trace mode for divergence bisection
- `fcc69782` 2026-11-26 — ci: TEMP run parity job in trace mode
- `b4d4f128` 2026-11-26 — harness: TEMP single-step trace over the divergence segment
- `33900067` 2026-11-26 — harness: TEMP register snapshots for divergence bisection
- `d3e8620b` 2026-11-26 — pack: frontier 21 — AIC + timer nodes, phandle web (ADT 4,852 B)
- `951793bc` 2026-11-26 — core: pack schema gains aic/timer sections + phandles (frontier 21)
- `8811ec3f` 2026-11-26 — core: ADT gains aic + timer nodes, uart/arm-io phandles, interrupt-parent (frontier 21)
- `00bef906` 2026-11-26 — harness: frontier-21 pack assertions, ADT 4852, F21 trajectory checkpoints; trace mode removed
- `84abd37e` 2026-11-26 — ci: parity job back to gate mode (trace argument removed)
- `1f170189` 2026-11-26 — docs: sync note now covers frontiers 3-21, ADT 4,852 B
- `dcf40dfe` 2026-11-26 — harness: TEMP register snapshots 50M-100M for F21 divergence bisection
- `4f10781f` 2026-11-26 — ci: TEMP trace mode for F21 bisection
- `86845948` 2026-11-26 — harness: TEMP snapshots every 100k across 69M-70M
- `d486a443` 2026-11-26 — harness: TEMP snapshots every 10k across 69.7M-69.8M
- `2e85da9b` 2026-11-26 — harness: TEMP per-step hash chain over 69.79M-69.8M
- `a9c409bc` 2026-11-26 — pack: frontier 22 — defaults node, debug=0xa boot-arg, uart-1,samsung compatible (ADT 4,948 B)
- `2653e5f3` 2026-11-26 — core: pack schema gains defaults section (frontier 22)
- `6a469cff` 2026-11-26 — core: ADT gains /defaults node with serial-device phandle (frontier 22)
- `f0f13d7d` 2026-11-26 — harness: frontier-22 assertions, ADT 4948, F22 trajectory checkpoints; trace mode removed
- `b96cd107` 2026-11-26 — ci: parity job back to gate mode
- `9216b182` 2026-11-26 — docs: sync note now covers frontiers 3-22, ADT 4,948 B
- `479cc4cf` 2026-11-26 — harness: TEMP register snapshots 50M-100M for F22 divergence bisection
- `07bcf3ff` 2026-11-26 — ci: TEMP trace mode for F22 bisection
- `3c9abe07` 2026-11-26 — pack: frontier 23 — uart interrupt-parent (ADT 4,988 B)
- `4ccc39af` 2026-11-26 — core: pack uart gains interruptParent (frontier 23)
- `865a6492` 2026-11-26 — core: ADT uart0 gains interrupt-parent property (frontier 23)
- `a7f342de` 2026-11-26 — harness: frontier-23 assertions, ADT 4988, F23 trajectory checkpoints (first exception in 150M-200M)
- `ad541c2a` 2026-11-26 — ci: parity job back to gate mode
- `e555eab9` 2026-11-26 — docs: sync note now covers frontiers 3-23, ADT 4,988 B
- `5d87c9c0` 2026-11-26 — harness: TEMP register snapshots 50M-200M for F23 divergence bracket
- `a26a54cd` 2026-11-26 — ci: TEMP trace mode for F23 bracket
- `747d2576` 2026-11-26 — harness: remove temporary trace scaffolding (final frontier-23 sync state)
- `ade127a5` 2026-11-26 — ci: parity job in gate mode (final frontier-23 sync state)
- `470f6003` 2026-11-30 — FakeDevice website: the stage page as the project site, auto download (pack automatic; kernel via IPSW drop + in-tab extraction)
- `c6c95256` 2026-11-30 — Translator pack for the website (same-origin auto download)
- `4fa42691` 2026-11-30 — FakeDevice website: the stage page as the project site, auto download (pack automatic; kernel via IPSW drop + in-tab extraction)
- `ddee2a75` 2026-11-30 — Translator pack for the website (same-origin auto download)
- `ef8d58f7` 2026-11-30 — FakeDevice website: the stage page as the project site, auto download (pack automatic; kernel via IPSW drop + in-tab extraction)
- `2dd9331f` 2026-11-30 — Translator pack for the website (same-origin auto download)
- `b809b904` 2026-12-01 — Add HANDOFF.md: Krnl11* boot-grind handoff (state at frontier 48, frontier 49 spec)
- `db443d05` 2026-12-01 — gitignore: keep the IPSW-extracted device tree out of the repo
- `f6abe7f6` 2026-12-01 — Refresh README: Krnl11* rename, current boot status (frontier 48 closed, 49 next), new layout

### Group 2 — 2026-12-01 → 2026-12-02: the repo-line core rebuild (H-series / Frontier 49 groundwork)

Claude, working in the repo: GXF + SP banking, the SIMD census, PMGR/AIC/ADT mirrors, the storage chain, the NVMe model, JIT v1 and its lockstep/differential harnesses, the AES-chain frontier analysis, and HANDOFF v2 from the user's side. This is the r-line log's H-series (§5.3).

- `d2c9181d` 2026-12-01 — core: GXF GENTER/GEXIT + SP_EL0/SP_EL1 banking; pack: ANS2 IOP subtree + region slots (F49 item 1)
- `d999b0a2` 2026-12-01 — core: PAuth strip on authenticate, DAIF + IRQ/FIQ delivery, ADDP (scalar); pack: real root compatible + arm-io props; devices: AIC + logged ANS windows; snapshots
- `a01b0fb7` 2026-12-01 — core: census-driven SIMD/FP batch (simdx.js), LDPSW, LDLAR/STLLR; site builder
- `691f7292` 2026-12-01 — core: AND/ORR/EOR (immediate) write SP for Rd=31 (stack realign corrupted frames)
- `18b38ab8` 2026-12-01 — Milestone: full kernel boot to 'Still waiting for root device'; pack: real arm-io reg/ranges (F49 matching gate)
- `05786ebe` 2026-12-01 — F49: arm-io drivers start — pmgr mirror + PMGR model, pmap-io-ranges, SRAM state, bridge settings; mkmirror.py
- `155693cb` 2026-12-01 — F49: ApplePMGR comes up (iBoot DVFM data: voltage tables, ACC PLL slots); core: SIMD/FP LDR/STR imm12>=0x800 decode fix
- `cb3fc8bf` 2026-12-01 — Merge remote-tracking branch 'origin/main' into claude/handoff-document-7gcmam
- `5b23a39c` 2026-12-02 — F49: real AIC node + 576 IRQs (AppleInterruptController starts); log storage-chain position
- `fd3f5425` 2026-12-02 — F49: storage chain alive — cpus=1 (IOCPUInterruptController), clpc omitted; RTBuddy(ANS2) starts, AppleANS2(CG)NVMeController probes
- `8f6da455` 2026-12-02 — F49: segment-ranges for the ANS IOP nub, ASC/RTKit IOP model (idle), AIC diagnostics; log RTBuddy power-on stall
- `83a86356` 2026-12-02 — F49: RTBuddy handover flags (pre-loaded kept; running crashes controller start) — logged
- `0f2dc23b` 2026-12-02 — core: split page-crossing loads/stores (stray write corrupted RTBuddy); ANS nub running=1 restored
- `7eb76729` 2026-12-02 — F49 milestone: RTKit handshake with the emulated ANS2 IOP completes; NVMe controller finds ANS2Endpoint1
- `a53914dd` 2026-12-02 — F49: ANS BOOT_STATUS_OK; NVMe controller reads 7 namespaces and sets up its interrupt
- `de98ffbb` 2026-12-02 — F49: drop ans SPI pin functions (no GPIO controller); NVMe init starts; log clock-scale finding
- `886aedd7` 2026-12-02 — core/pack: configurable timer ticks per instruction (4); NVMe driver reaches controller init
- `cda00240` 2026-12-02 — F49: emulated NVMe controller — kernel runs the full admin sequence and enumerates the SSD (7 namespaces)
- `5ff044fc` 2026-12-02 — F49: NVRAM handoff (NVMe NVRAM 64 KiB) — NVMe controller init completes; next IOAESAccelerator. JIT v1 scaffold (off by default)
- `17091408` 2026-12-02 — JIT v1: block compiler to JS (1.43x on the real boot, byte-identical, lockstep-clean to 100M); differential + lockstep harnesses
- `1ab8a953` 2026-12-02 — test_jit: compare over the JIT block's own instruction count (0 mismatches / 21,860 cases)
- `3cfc535f` 2026-12-02 — log: AES accelerator dependency chain (DART, SIO IOP, AES engine) as the next frontier
- `d329a97d` 2026-12-02 — HANDOFF v2: remaining work — AES chain, storage completion, userspace, later phases

> **The 2026-12-04 history re-stamp.** Between Group 2 and
> Group 3, the repo's history was rewritten at the user's
> order (2026-12-04): 102 commits preserved, 79 re-stamped
> to the user's GitHub account identity
> (`a-user-of-python <sokeefe0609@gmail.com>`) so the
> account shows under Contributors, Claude's 23 commits
> left untouched, the tip tree identical. Every SHA in
> Groups 1–2 is therefore the CURRENT (post-rewrite) SHA;
> pre-rewrite SHAs exist only in the local backup on the
> assistant's side. Verify pushes by TREE, never by
> commit SHA alone — GitHub also recreates commits on
> API pushes.

### Group 3 — 2026-12-07: HANDOFF-V3 and the website (the user's side), then Claude's r1–r13 session

The user's side pushes HANDOFF-V3 (0e93f0de + the root-shell clarification fdfb7072) and publishes the stage page + pack. Claude's cloud session then rebuilds the repo toward the f566 state: r1–r5 promotion and volume authoring, the AES FIFO (r9/r10), GPT synthesis (r11), MDTS 8 (r12), the first JIT-coherency lead (r13), diagnostic tools, his website redesign (live stats, debug tabs, JIT toggle) and the README refresh.

- `58fd5f6f` 2026-12-07 — Update HANDOFF.md [the user's side: HANDOFF.md refresh immediately before the V3 push.]
- `0e93f0de` 2026-12-07 — Add HANDOFF-V3.md — full project handoff: SEP completion, usable shell, iPad shell app, experimental test UI
- `fdfb7072` 2026-12-07 — HANDOFF-V3: state explicitly that the shell runs as root (LaunchDaemons job)
- `12d539be` 2026-12-07 — FakeDevice website: the stage page as the project site, auto download (pack automatic; kernel via IPSW drop + in-tab extraction) [the user's side: the stage page published as the project site (the 2026-12-07 Pages update, served bytes verified == local build).]
- `2cb6979a` 2026-12-07 — Translator pack for the website (same-origin auto download) [the user's side: the website's translator-pack copy, published with the stage page.]
- `c33254aa` 2026-12-07 — Update README.md [the user's side: README update.]
- `b76de6ba` 2026-12-07 — r1-r5: rebuild the repo toward the f566 state — SEP-era core/pack promoted from the site, device layer for the new pack, IPSW asset tools, APFS volume author; SMC power-ack ordering (r4)
- `ddac024e` 2026-12-07 — r6-r8: RTKit ping ack, SMC key-not-found answers, ANS BOOT_STATUS restored to the pack (all 3 copies); log entries
- `f597821e` 2026-12-07 — r8: NVMe restore re-seeds pack resets and queue state; log
- `6b6e49a0` 2026-12-07 — AES: FIFO command parser, FLAG completion IRQ, FIFO status reg (r9/r10)
- `a063645c` 2026-12-07 — Add bp_regs and probe_nvme diagnostic tools
- `ba07de7a` 2026-12-07 — Add CodeGraph MCP server config (pinned, telemetry off, local-only index)
- `2b13a08e` 2026-12-07 — r11: synthesize GPT (PMBR + primary/backup) around the APFS container on NVMe ns1
- `5655ab50` 2026-12-07 — r11 verdict (root mounted, launchd runs); r12 NVMe MDTS 8; snap_before/bp_mem tools
- `6b040abd` 2026-12-07 — Merge pull request #2 from a-user-of-python/claude/serene-galileo-l6kxwm [Pull-request merge (merged by the unforgiven29 account).]
- `97b24f52` 2026-12-07 — Website redesign (live stats, debug tabs, JIT toggle), README refresh, r12/r13 log, fault-diagnosis tools
- `df4445d0` 2026-12-07 — Merge branch 'claude/serene-galileo-l6kxwm' [Merge of Claude's serene-galileo branch into main — the tip the user's side mirrored on 2026-12-07.]

### Group 4 — 2026-12-08: Claude's session continues — r14–r40, the Wasm core, his HANDOFF-V4, sepOS boots

The JIT page-boundary fix (r15) and fsck fixes (r16/r17); ISAR0 (r18); the SEP path r19–r39 (SEPFW preload, discovery, gigalocker, the personalized IMG4, the SEPROM model, sepOS booted and data protection passed at r35, mount-phase-2 at r36, OS-active at r37, sks framing at r38, the wire-format notes at r39); the Rust/Wasm core built and lockstep-proven, then put in the page as the default fast engine; the page's IPSW-backed disk (r40); and his HANDOFF-V4 (1fa7694d, #148 in this list) — superseded by this file, see the header.

- `83389a4b` 2026-12-08 — JIT: stop blocks at page boundary (launchd SIGILL fixed); authored volumes pass fsck; Preboot manifest dirs; fast iteration runner
- `fc9581eb` 2026-12-08 — ISAR0 advertises implemented crypto/atomics; diagnosis tools (hotpc, whoami_user, jit_profile, probe_ioplog, dump_user); log end-of-session state
- `c45fe8aa` 2026-12-08 — STAGE5-LOG: r18 verdict and end-of-session state
- `b765eda2` 2026-12-08 — r19: preload SEP firmware via ADT memory-map SEPFW + sepfw-load-at-boot
- `8d5773a8` 2026-12-08 — tools: sep_census mailbox probe
- `1066f216` 2026-12-08 — SEP: fix lockdown panic from SEPFW placement (r22), SEPROM routing, RE tools; cold boot expects running sepOS (r23)
- `e73e252d` 2026-12-08 — sepOS model: discovery advertisements (EP 0xFD) for sks; r24 hypothesis
- `1ea35208` 2026-12-08 — Idle-loop time skip (r25), sepOS census/syscall/user-stack/dsc tools, r24-r25 log
- `566c6ed5` 2026-12-08 — sepOS: advertise xART/ART endpoints with 64-page OOLs (r26-r27); decmpfs in apfs_cat; proc_ident tool
- `42cba092` 2026-12-08 — STAGE5-LOG: r27 verdict
- `e5b2e4b6` 2026-12-08 — WASM core milestone 1: integer ISA in Rust, differential-tested against emu.js
- `1dc15d17` 2026-12-08 — Merge pull request #3 from a-user-of-python/claude/optimistic-cori-ptybch [Pull-request merge (merged by the unforgiven29 account).]
- `11792823` 2026-12-08 — WASM core: SIMD dispatch hook + vector register file (stub, behaviour unchanged)
- `be118a71` 2026-12-08 — WASM core: AdvSIMD/FP port (simdx.js + emu.js AdvSIMD block)
- `54999267` 2026-12-08 — WASM core: integer loads/stores skip the vector dispatcher (back to ~17x)
- `5726b733` 2026-12-08 — Ignore the local CodeGraph index (.codegraph/)
- `0329ea3a` 2026-12-08 — wasm: port MMU, TLB, sysregs, exceptions, timer and GXF; MMU differential fuzzer at 0 mismatches
- `0d164f79` 2026-12-08 — wasm: predecoded instruction cache with fast handlers for hot integer forms
- `6eafdf73` 2026-12-08 — wasm: virtual-page caches for RAM fetch/read/write (epoch-invalidated on TLB flush and RAM clear)
- `252538ca` 2026-12-08 — wasm: basic-block execution of predecoded fast-path runs
- `124cac3e` 2026-12-08 — wasm: chain blocks when no async check can fire; per-width handler specialisation
- `e5149a7e` 2026-12-08 — wasm: unified register file (zero/SP/discard slots) so fast handlers index registers directly
- `15131e00` 2026-12-08 — wasm: emu.js-compatible machine wrapper (CORE=wasm) and kernel-boot lockstep; 100M instructions identical
- `2596f852` 2026-12-08 — wasm: kernel profiler; non-system slow words run inside blocks; fast PAC returns/branches and no-op hints
- `e3ecf5fb` 2026-12-08 — wasm: fast calls into shared decoder arms (bitfield, reg-offset ld/st, CCMP, ext add, DP1/DP2, long mul); profiler event counters; kernel benchmark
- `8e5be8ca` 2026-12-08 — wasm: write-tracked code pages replace the per-instruction word check in blocks; self-modifying-code test
- `d3352f3d` 2026-12-08 — Merge pull request #4 from a-user-of-python/claude/optimistic-cori-ptybch [Pull-request merge (merged by the unforgiven29 account).]
- `73acfe8e` 2026-12-08 — WASM core: opt-in page JIT (KJIT=1), profiling feature, faster sysreg hashing
- `1fa7694d` 2026-12-08 — Add HANDOFF-V4: SEP conversation -> data protection -> shell
- `d1bd7594` 2026-12-08 — Merge remote-tracking branch 'origin/claude/serene-galileo-l6kxwm' into claude/optimistic-cori-ptybch [Merge of Claude's serene-galileo branch into his working branch.]
- `8f571317` 2026-12-08 — Boot past gethostuuid and gigalocker; fix LDRSB/LDRSH sign-extension width in both cores
- `83862f38` 2026-12-08 — SEP boots: SEPROM bootstrap model, authored SEP IMG4, SEPFW after the ADT; data protection passes, Data volume mounts
- `22a26603` 2026-12-08 — r36: author Hardware FactoryData dir; mount-phase-2 passes
- `f97db73e` 2026-12-08 — r37: sepOS OS-active notify and control endpoint replies; SEP boots, keystore starts
- `26bc4dd7` 2026-12-08 — r38: SEP DART walk, sks reply framing and reply latency; keystore talks to the SEP model
- `5b091802` 2026-12-08 — Website: SEP boot and keystore status, Dec 8 milestones, core re-embedded
- `79da2fac` 2026-12-08 — Website: run past the false 'kernel settled' stop, embed the device models, explain unreadable IPSW files
- `d3cf6823` 2026-12-08 — Keystore: reply length field, pc_stop probe, r39 wire-format notes
- `52069ad5` 2026-12-08 — Merge remote-tracking branch 'origin/main' into claude/optimistic-cori-ptybch [Merge of main into Claude's working branch.]
- `4e617751` 2026-12-08 — Website: fast engine (Rust/WASM core) in the page, on by default
- `ffe28ff1` 2026-12-08 — Page reads the root disk on demand from the dropped IPSW; freeze guest during async NVMe reads
- `8c8cac1a` 2026-12-08 — Page authors Preboot/Data volumes from a patch of our own bytes over the IPSW image
- `12bedfe3` 2026-12-08 — Handoff record [Claude's session handoff record — the r28–r40 state summary his line closed the session with.]

### Group 5 — 2026-12-08: today's website work (the user's side)

The debug-console redesign and the core-support placeholder panels (§5.5). Page-side only; the embedded core byte-identical in both.

- `ef9f875d` 2026-12-08 — Website: debug-console redesign - full machine/CPU/RAM/storage/IOP debug surface
- `1841daa8` 2026-12-08 — Website: core-support placeholder panels (feature-detecting, blank until the core lands each API) + HANDOFF-DEBUG-CORE.md spec for the core side; watchpoint hits surfaced in the trace tab; core API presence added to the debug-log export

### Group 6 — this handoff

- The commit that adds this file (HANDOFF-V5.md) on `main`,
  pushed via the gh.py helper and verified by fetching the
  pushed file back byte-identical. Its SHA is whatever
  `git log -1 -- HANDOFF-V5.md` reports; it cannot be
  printed inside itself.

## Appendix B — the canonical local line: frontier timeline

These are **log frontiers, not repo commits.** They happened in
`~/workspace/xnu-browser/build/` and are recorded in the
canonical `STAGE5-LOG.md` (~7,900 lines). Nothing in this
appendix was pushed at the time it happened; that is the
divergence §5.4 describes.

- **2026-11-26** — Project commissioned: the full XNU kernel,
  unmodified, in a fake iPhone 11. Interpreter + boot-chain
  frontiers begin (the f-series' early numbers run parallel to
  the repo's frontier-sync era, Appendix A Group 1).
- **2026-11-30** — Frontier 48 state (HANDOFF.md written):
  the kernel boots to the root-device wait. Swift core audited:
  current through **frontier 34** only (§7.1's starting point).
- **2026-12-01** — **v1.3 gate met:** the kernel finishes its
  own initialization and hands over to launchd.
- **f42** — F42-ANALYSIS (lane report, §2).
- **F48 (exhaustion proof)** — the emulator IS the storage IOP;
  no ANS firmware artifact exists to extract.
- **f447** — Root filesystem mounts and reads through the NVMe
  model (byte-verified).
- **f559** — A boot mounts the authored Preboot + Data volumes
  RW and issues **11 NVMe writes / 136 overlay sectors
  itself**. Root cause of the final authoring blocker found by
  census: APFS obj_id form (ids 2,3 plain; all others
  private-tagged, in inode keys, drec values, AND drec keys).
- **f560** — Persistence proof: boot 2 adopts checkpoint
  **xid 59** created by boot 1's writes; fsck clean; writes
  again. Pristine rootfs SHA re-verified.
- **f561** — **Mount + write mission COMPLETE** (mission
  closed 2026-12-06; full gate suite green incl. test_jit
  55,715 cases / 0 mismatches; no kernel patch used anywhere
  in the mission).
- **f562** — Shell phase opens: FactoryData tree authored
  into Hardware; Hardware's mount then fails one level deeper
  (private metadata dir lookup) — diagnosed next entry as a
  drec-comparator bug in the authoring emit, not a missing
  inode.
- **f563** — Comparator fixed (drec hash compared as a u32
  NUMBER); FactoryData chain resolves; all six then-known
  volumes mount; FactoryData bind succeeds.
- **f564 / f565** — Two refuted role experiments, recorded so
  they are never re-tried: APSB role 0x80 -> 0 flips root
  selection to Data (`exec of /sbin/launchd failed, errno
  2`); role 0x80 -> 0x180 mangles the mount task's fstab
  list.
- **f566** — **Mount-phase-2 COMPLETE:** all **7 volumes**
  mount (System, xART, Preboot, Data, Baseband-Data, Update,
  Hardware — the blocker was the missing two-level mountpoint
  `/private/var/wireless/baseband_data` on Data); FactoryData
  bind succeeds; pid 1 execs real `/sbin/launchd`;
  MSUEarlyBootTask runs; **FIPSPOST_USER passes**; boot then
  stalls at **MKB_INIT**.
- **f567** — Long probe to ~4.34B instructions: UART frozen
  at MKB_INIT; **no timeout, no no-SEP fallback** — the SEP
  dependency is hard.
- **f568 / f569** — Probe/placement seeds regenerated
  deterministically from f563; **f569 places the shell**:
  `krnl11-sh` at `/private/var/sh` on Data + the launchd job
  `/System/Library/LaunchDaemons/com.krnl11.sh.plist`
  (stdio on /dev/console, RunAtLoad, runs as root),
  record-verified in both volumes' trees.
- **f570 (harness, built)** — `f570_boot.cjs`: boots f569,
  injects the 2-module trust cache (stock byte-identical +
  our module with the shell's CDHash), waits for the
  `krnl11#` prompt, drives the acceptance set. Built and
  staged; its acceptance run waits on §6.2 (launchd cannot
  reach the job until MKB_INIT passes).
- **f571** — SEP phase opens (user authorized 2026-12-07
  05:45): SEP node alone → data-protection waits 60 s for
  AppleSEPManager, times out, boot-task panic.
- **f572** — + dart-sep mirror → SEP nub allocates (5 A7IOP
  nubs), mailbox conversation begins; AppleDART panic on
  un-reset dart-sep registers.
- **f573** — + dart windowResets → **AppleSEPManager starts,
  creates control endpoints, `_setPowerState: 0 -> 2`,
  registers; AppleCredentialManager matches; "SEP memory IS
  coherent"; data-protection takes the SEP path; xART +
  Preboot mount.** Then quiescence.
- **f574** — Full endpoint bitmap announced: NO change
  (later shown to have never been sent — f575).
- **f575** — The entire SEP traffic in every boot is exactly
  7 register accesses; **the AP never sends HELLO_REPLY**;
  the enable-bit write is the SEP flow's "I am listening"
  signal, replacing HELLO_REPLY.
- **f576** — EPMAP forced at the enable write → panic
  (`_sep_state == SEP_ASLEEP` REQUIRE) — an EPMAP must never
  precede the manager's power-on. Reverted in all 3 pack
  copies.
- **f577** — Fresh HELLO injected after power-on → consumed,
  nothing back across 225M instructions. "SEP speaks first"
  REFUTED. Cross-IOP census: SEP received ONLY the enable
  write while ANS/PMP/SIO got CPU_CONTROL + EP0 SENDs — **the
  A7IOPV4 core never completes startProcessor for the SEP.**
- **SESSION STOP (2026-12-07 09:35 ET)** — Handoff V3
  checkpoint: the SEP session stands down; §(3) of the entry
  lists the uncommitted working files (the §6.0 R1 manifest);
  the single next step (PMGR wait_for_power_gate) is
  recorded — it is §6.2 step A1 of this handoff.

## Appendix C — the two timelines side by side

| When | Canonical local line (f-series, local only) | Repo line (Claude; H-/r-series, on `main`) |
|---|---|---|
| 2026-11-26 | Commissioned; interpreter/boot frontiers begin | Repo created: web implementation + native apps (Group 1) |
| 2026-11-30 | Frontier 48 (root-device wait); Swift audit: sync through F34 | The site build of this date is the newest core the repo will hold until the rebuild |
| 2026-12-01 | **v1.3 gate: kernel → launchd** | H-series rebuild begins in-repo (GXF, SP banking, PAC, census) and re-meets the v1.3 gate on the repo core |
| 2026-12-02 | (local grind continues; log is the record) | Frontier 49 chain: PMGR/AIC mirrors, RTKit handshake, NVMe model, JIT v1 (Group 2); HANDOFF v2 pushed |
| 2026-12-04 | — | **History re-stamp** (Appendix A note): 102 commits preserved, 79 re-stamped, Claude's 23 untouched |
| 2026-12-06 | **f447–f561 mount+write mission complete; f562–f566 mount-phase-2 complete (7 volumes, launchd, FIPSPOST pass); MKB stall proven hard (f567); shell staged (f569/f570/Procursus)** | (repo dormant this day) |
| 2026-12-07 | **SEP session f571–f577: manager registers, session never starts (startProcessor block); SESSION STOP; HANDOFF-V3 pushed** | **r1–r13: rebuild toward f566 — SEP-era core/pack promoted, authored volumes, AES FIFO, GPT synthesis (root mounts, launchd), MDTS 8 (dyld loads); website redesign + README refresh (Group 3)** |
| 2026-12-08 | **Canonical rootfs image deleted for space (§3 — re-derivable); website debug redesign + placeholders pushed from the user's side (Group 5)** | **r14–r40: JIT page-boundary fix, fsck fixes, ISAR0; SEP r19–r39 — SEPFW preload, discovery, gigalocker, personalized IMG4, SEPROM model: sepOS BOOTS, data protection PASSES, Data mounts (r35); mount-phase-2 (r36); OS-active (r37); sks framing (r38); wire format decoded (r39); Wasm core lockstep-proven and made the page's default engine; page IPSW disk (r40) (Group 4)** |
| Next | §6.0 reconciliation, then §6.2 step A1 (the PMGR step) on the canonical lineage | §6.0 reconciliation, then §6.2 steps A11–A16 (sks negotiate → system keybag) on the repo lineage |

Read the table's last two rows together: the canonical line
knows everything about the shell that waits behind the
keybag and nothing about answering the keystore; the repo
line has sepOS booted and the keystore talking and no shell
staged. The merged mission (§6) is those two halves joined —
which is why Phase 0 is step zero and why neither line's
evidence may be discarded on the way.

---

*End of Handoff V5. The logs are the truth; this file is the map.*
