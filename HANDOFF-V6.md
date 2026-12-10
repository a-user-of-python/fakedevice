> **Historical.** Superseded by [HANDOFF-V7.md](HANDOFF-V7.md) (2026-12-10) and the log `build/STAGE5-LOG.md`. Status, speeds and next steps below are as of when this was written and may be wrong today.

# HANDOFF V6 — Krnl11*: GPU rendering → SpringBoard on the GPU → maximum speed → every browser (Project 1 finished on the way)

**The master handoff, written 2026-12-09.** You are picking up a
long-running project cold. Read this whole file first, then the logs
named in §2, before touching any code.

**This is the only master handoff. There are not two.** This file
supersedes, in order:

- **HANDOFF-V5.md** (written 2026-12-08, commit `b018183b`). V5's
  mission order (Phase 0 reconciliation → SEP + keybag → shell →
  networking → iPad app) has been overtaken by events and by the
  user's new directives (§0). Everything in V5 that still binds is
  folded into this file: the hard rules (§4, with additions), the
  asset facts (§3, updated), Phase 0 (§6, carried unchanged in
  substance), the SEP/keybag step list (§7.1, with the repo line's
  newer status marked per step), the shell and networking phases
  (§7.2–§7.3), the debug-core track (§13), and the iPad app
  (§12). V5's Appendix A (every commit on `main` through
  2026-12-08) and Appendix B (the canonical f-timeline) are NOT
  reprinted; they stay in V5 in the repo for history, and §5 /
  Appendix B of this file carry everything since.
- **Claude's session handoff `.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md`**
  (HEAD `702f408` when written; updated on `main` through
  `e53a795f`, see §5.3). Its four workstreams are folded in: SMP
  (§10.2), GPU rendering (§8), speed (§10), SpringBoard userland
  (§9). Its hard rules are §4's; where its session conventions
  differ from this file's, this file is the user's current
  instruction and wins. Do not work from that file after reading
  this; it stays in the repo for history.
- HANDOFF-V4.md, HANDOFF-V3.md, HANDOFF-V2.md, HANDOFF.md (repo
  history only).

Where this file and a log disagree, **the log wins**. Where the two
logs disagree with each other, that is a reconciliation item (§6),
not a licence to pick the convenient one.

Your mission, in order — do not reorder, do not skip ahead:

- **Phase 0 — reconcile the two development lines** (§6). Still
  owed from V5, unchanged in substance. It is shorter than it was:
  the repo line has since finished the shell and the display path,
  and the rootfs discrepancy now has byte-level evidence (§3,
  §5.5). Nothing below counts as finished until Phase 0's exam
  (§6, step R6) passes on the merged tree.
- **Project 1, finished** (§7): the SEP/keybag path the repo line
  built is re-proven on the merged tree, the shell's open items
  close, the Procursus toolset lands, SSH is proven, networking
  is proven in both toggle states.
- **The GPU mission** (§8) — **the headline.** The AGX GPU ends up
  fully utilised and rendering real objects: the r94 question
  closed, command submission flowing, the AGX-HW stages S0–S7
  worked through, GPU-rendered frames reaching display scanout.
- **SpringBoard** (§9): the full launchd daemon set, backboardd,
  and SpringBoard itself up — **rendered by the GPU compositor
  path**, proven by a screenshot of real composited pixels. The
  QuartzCore software renderer is NOT the path (the user rejected
  it explicitly, 2026-12-09).
- **Speed** (§10) and **browser support** (§11) are standing
  requirements on everything above, not afterthoughts: maximise
  instructions per second (owner target ~500 MIPS) with honest
  measurement, and the site must run correctly and fast on
  **Safari, Firefox, and Chrome** — not just Chromium.
- **Project 2 — the iPad app** (§12): as V5 specified, after the
  above. The experimental test UI (V5 §7.6, carried in §12.6)
  remains TEST ONLY.

**Keep going stage to stage until the definitions of done (§14)
are met. Do not stop after a plan, a partial stage, or a single
green check.**

---

## 0. What changed since V5 (2026-12-08 → 2026-12-09)

Read this first if you know V5; the rest of the file is the full
state.

1. **The repo line ran far past V5's frontier.** V5 closed at r40
   (MKB_INIT stopped at the missing system keybag). Since then:
   the system keybag was authored the restore way and the shell
   boots to `krnl11#` with real iOS tools running (**r60**); the
   display path came alive on the site (real framebuffer handover,
   the kernel's video console rendering on a live Screen panel,
   disp0 / AppleCLCD through power-on, IOMFB starting on a CHOSEN
   video clock); the PMP model was completed (r78–r90) and gets
   IOMFB past `power_up_ctrl_cpu`; the real AGX GPU firmware runs
   on a second emulated CPU context and completes the full RTKit
   handshake with the kernel over a real mailbox (r89–r93); and
   **r94's full run reached `krnl11#` at 3.3e9 instructions with
   the real GPU mailbox on, no panic, no mapper timeout** (§5.3).
   Two r94 sub-questions remain open (§5.6 Q3).
2. **The user set four new directives** (2026-12-09), now §8–§11:
   GPU fully utilised + rendering objects; SpringBoard done,
   rendered by the GPU; instructions per second maximised;
   Safari + Firefox + Chrome support, not just Chromium. V5 said
   SpringBoard was NOT in the handoff; that exclusion is
   **rescinded by the user** — SpringBoard is a first-class
   mission now (§9).
3. **The rootfs is back and verified.** Muse's side re-extracted
   it from Apple's IPSW on 2026-12-09; SHA-256 matches the recorded
   original exactly. It is a standing asset now — do not delete it
   in any cleanup. The repo tree's copy is a bare-APFS-container
   carve of the whole-disk image, and that carve's byte count
   exactly equals the repo line's r1 extraction size — the V5 §3
   discrepancy is explained, pending the formal R3 verdict (§3,
   §5.5).
4. **Muse's 2026-12-09 boot runs produced no verdicts.** The
   asset rebuild (overlays, keybag, trust cache, GPU firmware)
   completed and cross-checked byte-for-byte against the repo's
   shipped artifacts (§5.4, Appendix A), but the one boot started
   (Run A, microPPL check) was stopped by the user at ~260M
   instructions, still in early boot, on a VM that runs the JS
   interpreter at a measured 0.72–0.76 MIPS. The microPPL panic
   question is exactly as open as it was (§5.6 Q1). Do not cite
   Muse's runs as evidence for or against anything except the
   asset recipes.
5. **Muse's side delivered:** the website debug redesign (live,
   core byte-identical), `kinfo` 1.0 (in the repo,
   `programs/kinfo`), and a website Programs section that is
   **built and verified but NOT pushed** — staged on Muse's side,
   awaiting the user's word (§5.4). The user's rule for Muse's
   side (2026-12-09): **Muse does not push to this repo without
   his explicit say-so for that push.** That rule binds Muse's
   contributions; your cadence with the user is the one he has
   set with you (your line pushes to `main` per his instruction
   to you). The FakeDevice NX Wasm experiment was delivered and
   then **stopped by the user**; that stop binds Muse's side
   only — your repo-line Wasm JIT (§10) is your own line's work
   and continues. Keep the two distinct in anything you write.

---

## 1. What this project is

**Krnl11\*** (the user's coinage, 2026-11-29; formerly
"FakeDevice") runs the **full, unmodified XNU kernel from iOS
14.8 (build 18H17, iPhone 11 / iPhone12,1 / t8030 / A13)** inside
a fake device: a hand-written ARM64 interpreter plus emulated
iPhone hardware. The kernel's own machine code executes as-is —
it is NOT recompiled, converted, reimplemented, or patched (hard
rules, §4).

- The reference core is JavaScript: `build/emu.js` (CPU/MMU/MMIO),
  `build/boot.js` (the fake boot chain; BootROM → LLB → iBoot
  roles are modelled host-side), `build/devices.js` (device
  models). The machine definition is DATA in the translator pack
  (`build/translator-pack-iphone11.json` + `build/PACK.md`) —
  machine constants live in the pack, never hardcoded in the
  emulator.
- The repo line additionally carries a **Rust/WebAssembly core**
  (`wasm/`), proven byte-identical to `emu.js` by lockstep (100M
  instructions) and shipped in the website as the default "fast
  engine". It is a second engine behind the same machine API, not
  a replacement for the reference core. A third engine — the
  Wasm **page JIT** (KJIT) — compiles guest pages inside that
  core; §10 is its story.
- A GPU coprocessor context (`build/coproc.js` + `build/agx_hw.js`)
  runs Apple's real AGX firmware on a second emulated CPU sharing
  RAM with the AP. §8 is its story.
- A native Swift port exists for the iPad app (`native/`, and on
  the canonical side `~/workspace/fakedevice-native/` — deleted
  2026-12-09 at the user's order; the unique staging files are
  preserved on Muse's side, §12.1). It syncs in Project 2 — do
  not work on it during the missions above except to keep notes
  of core changes it will need.
- Deliverables are the **website** (GitHub Pages, `docs/`) and
  the **iPad app** (§12). Mac builds were scrapped as products;
  do not revive them.
- Roadmap: `~/workspace/xnu-browser/ROADMAP.md` (Stages 0–7).
  Project 1 completes Stage 4; §9 is Stage 5 (SpringBoard),
  brought into scope by the user on 2026-12-09; §12 is Stage 6
  plus the shell surface.

## 2. Sources of truth — read before every session

There are TWO durable logs, one per development line. Both are
truth; neither is complete alone.

- **Canonical local log:**
  `~/workspace/xnu-browser/build/STAGE5-LOG.md` (~7,900 lines,
  frontier series **fNNN**). Every frontier, hypothesis, verdict,
  and proof of the local line: the mount+write mission
  (f447–f561), mount-phase-2 (f562–f566), the MKB probe (f567),
  shell staging (f562–f570), and the SEP session (f571–f577)
  ending in the **SESSION STOP — Handoff V3 checkpoint
  (2026-12-07)** entry, which is the local line's exact final
  state.
- **Repo log:** `build/STAGE5-LOG.md` in this repository
  (frontier series **H-\*** for the 2026-12-01/02 core rebuild
  and **rNN** for the 2026-12-07/08/09 sessions). It records
  r1–r94: the rebuild toward the f566 state, the Wasm core, the
  SEP path that booted sepOS (r19–r39), the keybag + shell
  (through r60), the display path, the PMP model, and the GPU
  coprocessor + AGX work (r75–r94). **The r94 RESULT (full run,
  §5.3) currently exists only in the updated session handoff on
  `main`; the r94 verdict entry is still owed to this log** —
  writing it is one of your first jobs (§8.1).
- **Muse's 2026-12-09 working records** (on Muse's side, ask
  via the user if you need them): `START-2026-12-09.md` (the
  microPPL static analysis, §5.6 Q1) and `RUN-2026-12-09.md`
  (the asset rebuild + the stopped Run A; its recipes are
  Appendix A of this file).
- **The translator pack** exists in copies that must agree:
  canonical side — `build/`, `site/`, and the app staging copy,
  guarded by its `packcheck`; repo side — build JSON, docs JSON,
  and the `BUILTIN_PACK` line in `build/boot.js`, guarded by
  `build/packcheck.mjs`. Reconciliation (§6) leaves ONE pack
  format and ONE check that covers every copy.
- `~/workspace/xnu-browser/build/devicetree-n104ap.bin` — the
  real N104AP device tree the ADT is mirrored from (also
  extracted on the repo side; r1). Mirror nodes VERBATIM (the
  mkmirror tool); never hand-invent ADT properties.
- `build/AGX-HW.md` — the AGX G12P hardware model status and the
  S0–S7 rendering plan. §8 follows it; keep it current as stages
  land.
- **HANDOFF-DEBUG-CORE.md** (repo root) — the website's
  debug-API spec; the supporting track in §13 is built from it.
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
- `shell/README.md` — krnl11-sh's design, placement recipe, and
  status (boots to `krnl11#`, real tools run, r60; open items in
  §5.6 Q6).
- This file. The goal file on Muse's side
  (`~/workspace/goals/fakedevice-xnu-kernel-in-a-browser-tab/GOAL.md`)
  carries the standing summary.

**Pin state, stated plainly:** Muse's local copy of this repo
(`~/workspace/fakedevice-repo`) is pinned at `5a29804b`
(blob-verified, 218 files). GitHub `main` has since advanced to
**`e53a795feae61e469a4265fc6916e459fb61a11f`** (2026-12-09
22:40 UTC) — three handoff-file commits past the pin, carrying
the r94 full-run result (§5.3). Nothing else differs. When you
read Muse-side records, that is the pin they were written
against.

## 3. Assets — facts, hashes, handling, and the 2026-12-09 rebuild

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
  reads and agree on the hash. virtBase `0xFFFFFFF007004000`;
  DRAM base `0x800000000`, 4 GiB; LC_UNIXTHREAD entry
  `0xFFFFFFF0081BC4E8`. boot_args rev 2, struct size 1152,
  **commandLine at offset 108**. Default cmdline
  `"-v debug=0xa serial=3"`. UART base `0x235200000`; serial TX
  and RX are both proven.
- **Rootfs — the 2026-12-08 deletion is repaired.** The image
  (`~/workspace/xnu-browser/rootfs/rootfs-18H17.img`,
  8,483,792,384 B, SHA-256
  `293bbcc9250f69e8f52f59d7b28a26ea24a5e3ca7dddb54c0b5415c6e39d1a9f`)
  was deleted on 2026-12-08 and **re-extracted on 2026-12-09**
  from Apple's iOS 14.8 (18H17) iPhone12,1 IPSW (entry
  `018-61920-016.dmg`, UDIF, keyless LZFSE; extractor in
  `~/workspace/xnu-browser/rootfs/work/`). **SHA-256 verified
  EXACT against the recorded original.** Chunk counts matched
  the original extraction run. It is a standing asset: keep it.
  - **The repo tree does not use the whole-disk image.** The
    repo's `rootfs/rootfs-18H17.img` is the **bare APFS
    container** carved from it — bytes `17408 .. +8483758080`
    (LBA 34, 16,569,840 sectors) — because the pack's nvmeModel
    presents the bare container and `devices.js` synthesizes
    the GPT around it (`makeGptDisk`, firstLba 6). Feeding the
    repo tools the whole-disk image fails (no NXSB at block 0);
    after the carve it parses clean (desc_base 14953, fs_oid
    [1026], all checksums ok). The whole-disk image stays
    canonical on Muse's side; the carve is the repo-side
    working copy. Both exist and are verified.
  - **What this does to the V5 discrepancy:** the repo line's
    r1 extraction was 8,483,758,080 B — **exactly the carve's
    byte count** (8,483,792,384 − 8,483,758,080 = 34,304 =
    17,408 bytes of GPT head + 16,896 bytes of tail). The two
    lines were never looking at different filesystems: one
    kept the whole disk, the other kept the container
    partition. §6 step R3 still owes the formal verdict and the
    merged tree's single authoritative base, but it now starts
    from this arithmetic, not from a mystery.
  - The image is pristine — NEVER open it writable; all writes
    go through the emulator's copy-on-write overlay. Re-verify
    the SHA after any boot series you report on.
  - The COW overlay and authored-volume state from the
    canonical line survive in `~/workspace/xnu-browser/build/`
    (the f-seed lineage f559 → f569 and the overlay artifacts).
    An overlay is only meaningful against its pristine base.
- **Repo-side authored state (rebuilt and cross-checked
  2026-12-09, Appendix A):** `rootfs/volumes-ksh.overlay`
  (1,617 blocks) and `rootfs/volumes-kb.overlay` (1,618 blocks)
  authored from the carved image with the repo's own tools;
  effaceable ns6 (BAG1/Dkey/EMF!/DONE, gen 1) minted into both,
  sharing `runs/bag1.key`; `runs/systembag.kb` (SEP-model
  format) placed in the kb overlay only; the launchd-cache
  CDHash `f58dffb1c9fb34458172993315c4589c8f097207` is
  **identical for both overlays** (it derives from stock files
  only); the rebuilt `shell/out/krnl11.tc` is **byte-identical**
  to the shipped one (sha256 `800ff97f…`); packcheck: **3
  copies identical**. These artifacts are git-ignored and live
  in each working environment; the recipes that produce them
  are Appendix A.
- **GPU firmware:** `runs/agx/armfw_g12p.bin` — **776,480 B**,
  the unwrapped payload of the IPSW entry
  `Firmware/agx/armfw_g12p.im4p` (776,505 B). `rkosftab` at
  +0x20, entry b000 = Mach-O `0xfeedfacf` — exactly what
  `coproc.js` parses. **It is NOT a rootfs file** (no armfw /
  g12p name exists among the System volume's ~328k directory
  records — an earlier plan assumed otherwise and was wrong).
  Git-ignored, local only. Without it `coproc.js` silently
  skips the coprocessor and a "GPU run" tests nothing — verify
  the boot log line `gfx coproc: firmware armfw_g12p.bin
  loaded` before trusting any GPU result.
- SEP firmware (decrypted locally):
  `~/workspace/xnu-browser/sep/sep-firmware.n104.decrypted.bin` —
  8,159,232 B, SHA-256
  `c082869f6b50e0145999098cab6abafee8a138e715abb0d14564a468770e9baf`.
  The published 18H17 SEP keys were VERIFIED 2026-12-05 by
  decrypting this firmware to genuine sepOS. The repo line
  works with the still-encrypted release image
  (`rootfs/sep/sep-firmware.n104.RELEASE.im4p`, 8,160,622 B)
  that its fake iBoot preloads and its authored IMG4 wraps
  (§7.1); both forms are local only.
- SEP ROM: `~/workspace/xnu-browser/sep/AppleSEPROM-Cebu-B1.bin` —
  86,016 B, SHA-256
  `e3b11f624e3382a203c1f781b889b407554668936c86b0e2d41d229976317a1b`.
- TrustCache component: `~/workspace/xnu-browser/trustcache-18H17.im4p`
  (52,142-B payload, 2,369 CDHashes) — the stock cache is
  injected into DRAM by the boot harness; Project 1 adds our
  own module beside it (§7.2). Our module (`shell/out/krnl11.tc`,
  rebuilt byte-identical 2026-12-09) currently carries the
  shell binary's CDHash plus the re-signed launchd cache's
  CDHash; `programs/kinfo`'s CDHash joins it per §5.6 Q2.
- Repo-side extracted userspace (local only, git-ignored):
  `rootfs/dsc/` (the dyld shared cache, ~2.2 GB) and
  `rootfs/bin/` (extracted `seputil`, `launchd`) — the
  disassembly references for the SEP/keybag work.
- Disassembly: `/usr/lib/llvm-18/bin/llvm-mc --disassemble
  --triple=aarch64` on the canonical side; the repo side's
  `tools/dis.py` / `xref.py` / `strref.py` / `dsc_addr.py`
  serve the same purpose there. GNU objdump has NO aarch64
  support here. `tools/dis.py` drifts over long ranges — start
  each read at a function's entry.

## 4. Hard rules (the user's, do not bend)

1. **Maximum effort, no mistakes.** Every claim in a report, a
   log entry, or a commit message must be verified against a
   boot, a log, or a byte check BEFORE it is written down. A fix
   counts only when the boot proves it. A milestone is real only
   when the artifacts prove it: the boot's own log lines, write
   counts in the overlay, a second boot adopting the first
   boot's state, the image fingerprint unchanged, gate suites
   actually run. (A false "mission complete" was announced
   2026-12-05 from a session report and retracted the same day.
   Do not repeat it.)
2. **Never patch or fake kernel state.** Fix only the
   environment: boot data, ADT contents, MMIO models, emulator
   instruction semantics. Results must be the kernel's real
   behavior. One narrow relaxation (user, 2026-11-30): minimal
   boot-time policy patches — AMFI/debug, Inferno/KPF style —
   ONLY when genuinely needed for userspace bring-up, each one
   logged. **None have been used so far; keep it that way if at
   all possible.** Wholesale changes and faked behavior are
   forbidden. This applies with full force to the SEP work:
   model the chip's BEHAVIOR faithfully and consistently (a
   keybag created in one boot must open in the next; state must
   be real state) — never a magic "always yes," never a planted
   keybag, never a patched launchd. Authored restore-time state
   (volumes, the gigalocker file, the personalized SEP IMG4, the
   system keybag) is legitimate ONLY when it is produced the way
   restore produces it and is internally consistent with the
   model's own keys — the model's create path makes it, the
   model's open path reads it. **It applies with the same force
   to §9: activation is never faked (§9.4), and to §8: a rendered
   frame is real only if the GPU pipeline produced it (§8.5).**
3. **Never put the user's real name in anything public** —
   repos, docs, file contents, commits. Scan (tree + the file
   you are about to push) before EVERY push. Muse-side commits
   are stamped with the user's GitHub account identity
   (`a-user-of-python <sokeefe0609@gmail.com>`) so the account
   shows under Contributors; the name itself never appears.
   Your line's established commit-trailer practice
   (`Co-Authored-By:` + `Claude-Session:` trailers) is yours and
   is unchanged by this file; the name rule binds every line.
4. **Diagnose first.** One hypothesis per change, predicted
   observable signature logged in the log BEFORE the run
   (`build/STAGE5-LOG.md`, rNN entries). An instruction counter
   climbing is NOT progress — sample the PC, read the queues,
   prove what the CPU is actually doing. Do not single-step
   windows where it perturbs interrupt delivery. A boot takes
   ~15–40 minutes of wall time per 1e9 instructions on your
   host; run boots in the background.
5. **When two lines of evidence disagree, STOP and reconcile
   before building on either.** The two logs in §2 disagree in
   places. A disagreement is a frontier, not an inconvenience.
6. **Gates:** during a fix loop run only the suites covering
   what changed; run the FULL gate suite ONCE per milestone on
   the final state (canonical suite: test_emu, simd, single,
   keytest, adtcheck, packcheck, test_jit — the f561 close had
   all green incl. test_jit 55,715 cases / 0 mismatches; repo
   suite adds test_wasm, test_wasm_progs, test_smc, wasm_diff
   and the 100M lockstep — the r35 close had all green). State
   in your report which suites ran.
7. **Real tools only in the shell** (user, 2026-12-06): the
   acceptance transcript must show REAL external binaries
   running against the real filesystem (the stock `/bin/df`,
   `/bin/ps`, `/usr/bin/vm_stat`, `/sbin/mount`, plus the
   Procursus set) with real output and real exit codes. No
   hand-written replacement commands. If a tool cannot run,
   report exactly which and why. (krnl11-sh's built-ins are the
   shell's own job-owning commands and PATH-fallbacks, labelled
   as such by `type` — that is the design in `shell/README.md`,
   not a rule-7 violation; the acceptance set runs the external
   binaries.)
8. **Reporting:** the user reads terse. Lead with done/not-done
   and the artifact that proves it. Short, itemized status
   beats narrative. Never invent an ETA. Own a miss plainly in
   the same turn it lands. His latest evidence outranks any
   theory. **Performance numbers follow §10.1's discipline:
   medians, same conditions, both versions back-to-back — never
   a padded or best-case figure.**
9. **Free tier only:** GitHub Actions on public repos with
   standard runners; no paid or larger runners, no paid
   services.
10. **App Store IPAs remain impossible** (their binaries are
    FairPlay-encrypted). Do not chase them, do not design around
    them.
11. **Push and permission rules, per side.** The user's rule
    for Muse's side (2026-12-09): Muse does not push to this
    repo without his explicit say-so for that push, and Muse's
    staged Programs section (§5.4) waits for that word. Your
    line's cadence is the one the user has set with you (work
    on `claude/*` branches; every commit also pushed to `main`
    per his instruction to you). **Running this repo's own code
    is always fine** (user, 2026-12-09, standing permission —
    granted after a safety check paused Muse's boot runs for
    want of it). Never commit Apple binaries; `runs/` is
    git-ignored, including `runs/agx/armfw_g12p.*`; check
    `git ls-files` before committing.
12. **Usage cycle (the grind only):** work was STOPPED at the
    user's order on 2026-12-07, resumed in pieces since, and
    this handoff is the current resume prompt for the merged
    mission. The user's own session instructions to you govern
    your sessions; on Muse's side the cycle rule stands
    (restart at weekly reset, stop and checkpoint at 95%,
    `~/hooks/state/fakedevice-usage-cycle.env`). The user is
    watching usage: use sub-agents sparingly, and give each
    agent its own worktree (parallel agents sharing one worktree
    swept up each other's changes on 2026-12-09 — the repo log's
    "WIP snapshot" commits are the scar tissue).

## 5. Where the project stands — proven state (2026-12-09)

Everything below is artifact-backed in one of the two logs or in
Muse's 2026-12-09 records. Frontier numbers are log entries:
**fNNN** = canonical local log, **rNN / H-\*** = repo log.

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
  overlay sectors itself**; f560 a second boot adopted
  checkpoint **xid 59** created by the first boot's writes (fsck
  clean; writes PERSIST); pristine rootfs SHA re-verified after
  the series. Authoring lessons are in the log; the load-bearing
  ones: APFS object IDs 2 and 3 are PLAIN, all others
  private-tagged; drec keys sort by hash compared as a u32
  NUMBER; every authored volume needs the private metadata
  directory.
- **Mount-phase-2: COMPLETE (f566 canonical; r36 repo).** All
  **7 volumes mount** (System, xART, Preboot, Data,
  Baseband-Data, Update, Hardware), the FactoryData bind
  succeeds, pid 1 execs the real `/sbin/launchd` from the System
  root, MSUEarlyBootTask runs, and **FIPSPOST_USER passes all
  tests** (real userspace corecrypto executing). Refuted, do
  not re-try: the baseband blocker was NOT the media-key path —
  it was a missing two-level mountpoint
  (`/private/var/wireless/baseband_data`) on Data; and NEVER
  rename a volume's APSB role (f564/f565 both broke root
  selection / the mount task).
- **The wall both lines hit:** launchd stalls in **MKB_INIT**
  (MobileKeyBag initialization). f567 proved to 4.34B
  instructions that there is NO timeout and NO no-SEP fallback —
  the SEP is a hard dependency. The two lines attacked this wall
  from opposite sides; §5.2 and §5.3 are the two halves of the
  story, and §5.5 is the divergence stated plainly. **The repo
  line has since gone through the wall (§5.3); the canonical
  line's question (why its AP never releases the SEP CPU) is
  still open and is §6 step A1 / §7.1 step A1.**

### 5.2 The canonical local line (Muse's tree; NOT in the repo)

Tree: `~/workspace/xnu-browser/build/`. Log: the f-series. This
line was never pushed during the SEP/shell phase — the repo's
code state predates it (SESSION STOP checkpoint, §(3) of the
log's final entry, lists the uncommitted files).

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
  AppleSEPManager, times out, boot-task panic. (With NO SEP
  node, f566 printed "No SEP present" and skipped to the MKB
  stall.)
- f572: + dart-sep mirror → the SEP nub allocates (5 A7IOP
  nubs), the mailbox conversation begins; boot panics in
  AppleDART on the un-reset dart-sep registers.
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
line; it is §7.1 step A1 here):** find what startProcessor waits
on before CPU release. Prime suspect: the nub's
`function-wait_for_power_gate` — PMGR fourcc 'Wait' on gate
**0x86**; SEP is PMGR device-table index **114**, field[2] =
0x0900001f; 'wait_for_power_gate' is referenced from the
manager's string cluster at 0xFFFFFFF0074DC3F0. Decode the SEP
PS-register address from the PMGR ps-regs/devices properties
(or trace the 'Wait' call), set that PS register's reset value
to ON in `pack.pmgrModel.resetValues` (the mechanism exists —
29 entries already), re-run the standard boot as the exam.
**Predicted signature:** the AP writes CPU_CONTROL (0x44) + an
EP0 SEND to the SEP window, answers HELLO with HELLO_REPLY, and
the stock EPMAP/discovery flow proceeds on its own. Do NOT
re-send EPMAP before `_setPowerState` (f576) and do NOT re-try
an unprompted HELLO (f577).

**Shell staging: BUILT, host-verified, waiting on the keybag**
(all of it exists ONLY in this tree):

- `build/krnl11-sh/` — a real freestanding arm64 shell (67,040 B
  signed binary; raw syscalls; fork/exec, pipelines,
  redirection, tty line editing). Built-ins yield to real PATH
  binaries whenever one exists (rule 7). **Note the collision:
  the repo line independently built its own shell, also named
  krnl11-sh (§5.3). They are different code. Phase 0 step R7
  (§6) settles which one the merged tree carries — by the
  acceptance transcripts, not by seniority.**
- Seed chain f563 → f566 → f568 → **f569 (placement)**: shell at
  `/private/var/sh` on Data; launchd job
  `/System/Library/LaunchDaemons/com.krnl11.sh.plist` (stdio on
  /dev/console, RunAtLoad); record-verified in both volumes'
  trees. The job lives in LaunchDaemons, so **the shell runs as
  ROOT** — the device's full root access point, by design.
- `build/f570_boot.cjs` — the proof harness: boots f569, injects
  the 2-module trust cache (stock cache byte-identical + our
  module carrying the shell's CDHash), waits for the `krnl11#`
  prompt, drives the acceptance set (§7.2).
- `build/procursus/` — the user's required default toolset,
  downloaded and audited: genuine iOS-14 (1700-pool) Procursus
  debs — coreutils 9.5, bash 5.2.21, dash, grep, sed,
  debianutils, OpenSSH 9.7p1 (server + client), and every
  library they link (libiosexec1, libintl8, libgmp10, libcrypt2,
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
  No fake interface may be presented as working. §7.3 sequences
  loopback proof (sshd on localhost) before any external model.

### 5.3 Claude's repo line (this repository; r-series + H-series)

This line rebuilt the project inside the repo from the core the
repo actually held (the 2026-11-30 site build) and went PAST the
canonical line's SEP wall by a different route. Itemised from
the repo log.

**The H-series rebuild (2026-12-01/02):** GXF GENTER/GEXIT
semantics and SP_EL0/SP_EL1 banking (the PPL dispatcher spin and
the frontier-48 state reproduced); real root compatible and
arm-io properties (platform panic gone); PAuth
canonicalisation; DAIF + IRQ/FIQ delivery and WFI idle-skip; the
instruction census and `simdx.js` (the SIMD/FP gap batch);
AND/ORR/EOR-with-SP fix — **the v1.3 gate re-met on the repo
core: full kernel boot to "Still waiting for root device" (2.0B
instructions, UART 4,819 B)**. Then Frontier 49: real arm-io
reg/ranges; the PMGR mirror + power-state model + iBoot DVFM
data (voltage tables, ACC DVFM slots, bridge settings, SRAM
state); the real AIC node (576 IRQs); `cpus=1`; the ASC/RTKit
IOP model and the completed ANS handshake (HELLO → EPMAP →
power acks); the page-crossing load/store split (H-XPAGE — a
real emulator bug that corrupted RTBuddy); ANS BOOT_STATUS; the
NVMe controller model (admin + I/O, 7 namespaces); the NVRAM
handoff; the clock-scale fix (ticksPerInsn 41 → 4, pack data).
The recorded next frontier at that session's end was the
IOAESAccelerator chain (DART → SIO IOP → AES engine).

**The r-series reconstruction (2026-12-07, r1–r18):** assets
re-fetched from the IPSW (r1: kernelcache hash matches §3;
rootfs extracted — see the §3 carve note); the SEP-era core and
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
  REFUTED — the kernel sets that property; presetting it
  panics.)
- r32–r33: the personalized SEP image authored
  (`tools/author_sepimg4.py`: Apple's IM4P unchanged + an IM4M
  issued by the model's own signing root — ECID/CHIP/BNCH from
  the pack, sepi DGST = SHA-384(IM4P)) and SEPFW placed after
  the ADT inside `top_of_kernel_data` so it stays mapped.
  seputil hands the image to the kernel; `_copyInFirmware`
  completes.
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
- r39: **the sks wire format is decoded** — the AKS unified
  call builds a 136-byte call struct; the codec is a stream of
  items (header item u32 0x50 + 80-byte call header; transform
  item; status as raw u32; request/reply buffer items with u32
  length + 4-aligned data); reply frame: ep 8, tag|0x80, same
  op, byte 3 = signed status, bytes 6–7 = reply length in the
  OOL out-buffer. Requests seen: op 1 len 0x64 (negotiate),
  op 2 len 0x470, op 3 len 0x8c and op 4 len 0x6c (DER parameter
  sets {cb, kt, oo}).

**The keybag and the shell (r40–r60s, 2026-12-08/09) — V5's
frontier, closed on this line:**

- The system keybag was authored the restore way:
  `tools/author_keybag.py` builds `systembag.kb` against the
  BAG1 effaceable keys the model itself minted
  (`tools/author_effaceable.py`), and `tools/author_volumes.py`
  places it into the kb overlay. MKB_INIT opens it; the
  keystore conversation runs against the SEP model. This is
  V5's §6.2 steps A11–A16 in substance — on the merged tree
  they must re-prove (§7.1), but on this line they are DONE,
  and Muse's 2026-12-09 rebuild reproduced the whole chain
  byte-identically (§5.4).
- **The shell works (r60):** krnl11-sh (the repo line's own
  shell — `shell/`, freestanding, raw syscalls, no libc) runs
  as root from launchd; `krnl11#` on the console; **real iOS
  tools run**. Placement: the job is added to
  `/System/Library/xpc/launchd.plist` (re-signed;
  `tools/author_launchd_cache.cjs` — the page does the same in
  the browser) and the cache's CDHash joins `shell/out/krnl11.tc`;
  the kernel refuses exec from the Data volume (EPERM), so the
  job runs the System-volume copy `/usr/libexec/ksh`. Open
  items: `/bin/ps` lists no rows, `/sbin/mount` hangs (§5.6 Q6).
- **The Wasm core (2026-12-08):** a second engine in Rust
  compiled to WebAssembly — integer ISA first, differentially
  tested against emu.js at every milestone; AdvSIMD/FP ported;
  MMU/TLB/sysregs/exceptions/timer/GXF ported with an MMU
  differential fuzzer at 0 mismatches; predecoded instruction
  cache, basic-block execution, block chaining, write-tracked
  code pages; an emu.js-compatible machine wrapper (`CORE=wasm`)
  with kernel-boot lockstep **identical through 100M
  instructions**. In the page it runs ~40M instructions/s
  (headless Chromium) against the JS engine's ~13M/s, and it is
  the website's default engine (commit `4e617751`). It is also
  what made the r28+ census work fast (~45 s to 1.8G). (Those
  page rates are 2026-12-08 headless-Chromium numbers; §10.1
  has the current host numbers and §11 the per-browser
  requirement.)
- **The page as a boot path (2026-12-08):** the website reads
  the root disk on demand from a user-dropped IPSW (async NVMe
  reads with the guest frozen while a read is pending — r40,
  commit `ffe28ff1`) and authors Preboot/Data volumes from a
  patch of the project's own bytes over the IPSW image (commit
  `8c8cac1a`). The page is a stage, not the grind's exam room —
  but its boot path is real and its frontier (root-device wait
  without a dropped IPSW; the r40 mount-phase-1 signature with
  one) is verified by `build/verify_site.mjs`.
- **Claude's diagnostic tools (repo `tools/` + `build/`):**
  `bp_regs`, `probe_nvme`, `snap.cjs`, `lockstep.cjs`,
  `snap_before`, `bp_mem`, `bp_bt.cjs`, `fn_trace.cjs`,
  `sep_os_census.cjs`, `pmgr_census.cjs`, `syscall_census.cjs`,
  `proc_ident.cjs`, `user_bt.cjs`, `dsc_addr.py`, `fnstr.py`,
  `blxref.py`, `apfs_cat.py` (decmpfs-aware),
  `author_volumes.py`, `author_sepimg4.py`, `udif_extract.py`,
  `ipsw_entry.py`; later: `wbp.cjs` (breakpoint boots; `DUMP=`,
  `BT=1`), `gfx_run.cjs` (GPU firmware alone), `ksh_boot.cjs`,
  `r94_boot.cjs`. Probe pitfalls from his log, carried forward:
  read guest memory in probes with `peekQuiet`, never `readMem`
  (a readMem on an unmapped page traps the machine); breakpoints
  on mid-block PCs can miss under the JIT (use JIT=0 or block
  starts); breakpoints at pure return sites look unreliable
  (prefer branch targets); never resume from a post-panic
  snapshot.

**The display path (2026-12-09):** real framebuffer handover —
the kernel's video console renders on the site's live Screen
panel (commit `9859e78f`); the real disp0 path mirrored,
AppleCLCD through power-on (`c0c30692`); IOMobileFramebuffer
gets a video clock and starts (iBoot-filled arm-io clock table,
CHOSEN, `06580a3f`); r73's display-clock findings in the log.
This is the scanout end of §8/§9: the framebuffer the compositor
will swap into already reaches the page.

**PMP, MCC, and the GPU power gate (r78–r90):**

- r78: AGX start slept in `ApplePMGR::_enableDeviceGated` (power
  gate 0xd0) on a commandSleep woken only once PMGR's
  `function-pmp_control` is available; ApplePMP never got a
  READY. Model: PMP READY (ep 32) + INIT_MEMORY ack → ApplePMP
  reaches state 2.
- r84–r86: PMGR start itself blocked on `function-mcc_ctrl` —
  the `arm-io/mcc` node was not mirrored (mirror it verbatim);
  MCC start then needed the `/pram` node (CHOSEN reg
  0x912000000/0x4000), then spun in `_mccWaitForWaysPwrOn` until
  the MCC way-power status model reflected the target way count
  at once (pack `mccModel`; per-plane status, r86b). MCC start
  finishes, PMGR reaches initPMP.
- r87/r89/r90: PMP type-2 command replies; the shared-buffer
  descriptor tables written at INIT_MEMORY (one CHOSEN-labelled
  group + entry, via dart-pmp) so PMP cmd 10 goes out at all;
  and the r90 fix — **cmds 14–16 are fire-and-forget: replying
  to them panics ApplePMP** (`_pmCommandPending[domain]`
  REQUIRE). With that, the IODelay(10) in AGX probe returns and
  ProbeConfig::map completes. **The PMP model is DONE**: it
  gets the display driver (IOMFB) past `power_up_ctrl_cpu`, and
  the boot reaches launchd.

**The GPU coprocessor and AGX (r79–r94):**

- r79–r83: the coprocessor infrastructure — Wasm CpuCtx +
  `Machine::swap_ctx` (a second CPU sharing RAM; TLB/VA
  caches/blocks epoch-invalidated per swap), `wasm_machine.cjs`
  runCoproc/swapCtx with a separate MMIO map, `build/coproc.js`
  (loader into the CHOSEN carveout 0x910000000, start on
  CPU_CONTROL RUN, time slicing), `tools/gfx_run.cjs`. The
  firmware's startup reads an RTKit boot-argument table inside
  its own __TEXT (fourcc records iBoot fills: PTPB/PTPS/GptB/
  GptS/PplB/… — shipped zero; CHOSEN values in the pack put its
  page tables in the carveout). MIDR_EL1 reads the context's own
  sysreg (CHOSEN partnum 0x15 — a guess, recorded as such).
  GENTER decodes imm5 (r81). Forced start: init completes, RTKit
  runs, the firmware reaches its mailbox wait loop. Normal boot:
  the AP writes no RUN until AGX start unblocks — the core sits
  in reset, zero GPU MMIO, boot reaches `krnl11#` at unchanged
  speed (UART hash identical).
- r88: the AGX hardware model (`build/agx_hw.js`) from the
  firmware-alone census: gfx-asc control, the coprocessor-side
  mailbox (EMPTY stand-in), the ADT-less GPU-local block at
  0x206000000, sgx blocks. With EMPTY modelled the firmware
  finishes init, sends RTKit HELLO (ep 0, protocol 11), idles
  in WFI. The IOUAT groundwork also landed here (commit
  `63f5672`): CHOSEN sgx props `gfx-shared-region-base`
  0x912004000 (UAT TTBR1 L1 page), `ttbat-phys-addr-base` page
  0x248002 → PA 0x912008000, `gfx-handoff-base` 0x91200C000,
  plus three `GUAT` pmap-io-ranges entries (flags 0x4007) —
  the PPL takes over the handoff page itself (writes magic
  0x4B1D000000000002; entry requirement handoff+17 == 0).
- r89: the real gfx-asc mailbox (GFX_MBOX=1 /
  `gfxCoproc.realMailbox`): a FIFO pair with m1n1 R_MBOX_CTRL
  bits seen from both sides; the firmware's IRQ dispatcher
  modelled (event register semantics: reading the event masks
  the returned source). Host transport test: HELLO → HELLO_REPLY
  → EPMAP → STARTEP all pass both directions.
- r91: the sgx ID registers from the kernel's own supported-chip
  table — ID_VERSION 0x03001000 (G12P **B0**), ID_COUNTS_1
  4 cores / 4 fragment units (the 4 is CHOSEN, from M1 — §5.6
  Q7), 1 cluster — via `iopModel.windowResets['sgx#1']`. AGX
  probe scores 0x2710, returns the driver; start() runs;
  AGXUATMux::create and IOUAT::mapHardwareResources are hit.
- r92: `iop-gfx-nub` gains CHOSEN `pre-loaded` = 1 and
  `region-base`/`region-size` = the gfxCoproc carveout
  (0x910000000 / 0x2000000) — the kernel's only working
  configuration for this GPU, since the firmware-image copy
  path has no caller in the kernelcache. RTBuddy(GFX) boots
  the IOP (RUN write), and over the real mailbox: HELLO →
  HELLO_REPLY → EPMAP → STARTEP ep1 → the firmware's first ep1
  message, the **crashlog-buffer request**
  (0x0010_2000_0000_0000). The AP's answer path goes through
  AGXArmFirmwareMapper, which waits up to 20 s of guest time
  for the accelerator handle — and times out (r92b).
- r93: the root cause, found. The handle is published late in
  AGX start (`0x…9322e64`, from accelerator vtable slot 0x820),
  and AGX start first blocks in `IOGPU::start` on
  `waitForMatchingService("IOCoreSurfaceRoot")`. IOSurfaceRoot
  starts only after bsd_init mounts root (its personality has
  IOResourceMatch = IOBSD). On one emulated CPU, 20 s of guest
  time (tpi 4 = 6M insn/guest-second) is not enough work to get
  from RUN to root mount + handle publication — the wait starts
  at ic 0.772e9 and the handle lands at 0.8678e9 in a normal
  boot, just past the ~0.86e9 timeout. Lowering tpi does not
  help (tpi 2 still times out; tpi 1 stalls earlier on
  IOCoreSurfaceRoot; tpi 3 hits RTBuddy's own 20 s because WFI
  idle-skip jumps guest time past the firmware's response
  window — mitigated by the coproc scheduling fix in the same
  entry: a busy GPU core runs ahead of the AP to WFI, bounded
  by `gfxCoproc.burst`, and an A2I push ends the AP slice).
  Structural cause, in the handoff's words: guest time runs
  ~1000× faster per instruction than on a 6-core A13, and only
  one CPU is emulated. SMP (§10.2) is the structural fix;
  tickDiv (r94) is the calibrated workaround.
- **r94: fractional timer rate** — the counter advances
  tpi/tpd ticks per instruction (`pack.timing.tickDiv`, env
  TPI/TPD; default unchanged). **Full run, 2026-12-09 (your
  host, GFX_MBOX=1 TPI=1 TPD=4): reaches `krnl11#` at 3.3e9,
  no panic, no "Timed out waiting"; RTBuddy(GFX) started and
  resumed.** (Recorded in your updated session handoff on
  `main` @ `e53a795f`; the STAGE5-LOG verdict entry is still
  owed.) Still unverified from that run: whether the crashlog
  request was answered and whether AGX registered its
  accelerator — §8.1 is the close-out.

**SEP keystore selector 101 (r79b, commit `2fa1575`):** the
"AppleSEPKeyStore operation failed sel: 101" print is the
user-client selector path, not an sks command: selector 101
(absinthe) requires entitlement
`com.apple.keystore.absinthe`, takes a 2-element array + one
scalar, and sends sks cmd 63. The SEP model now answers cmd 63
([status 0][u32 len][32-byte model signature]). **Unverified:**
fresh boots to 1e10 and 2e10 never call selector 101 — the
trigger (a user action / daemon) was never reproduced, so the
fix is verified only for syntax and boot regressions (§5.6 Q5).

**Speed work (2026-12-09, repo log "speed" entries):** the
profile and the interpreter fast path — §10.1 carries the
numbers and what they mean.

### 5.4 Muse's work since V5 (the user's side; what is and isn't in the repo)

- **Website debug redesign — DELIVERED and live (2026-12-08).**
  Two page-side commits on `main`, both with the embedded core
  script **byte-identical** before/after (the core was not
  touched): `ef9f875d` (the debug console: live registers +
  system registers, CPU / RAM / storage panels, per-IOP mailbox
  panel, instruction trace with mini-disassembler, breakpoints
  with hit counts, memory inspector, exception/interrupt log,
  ADT viewer, boot timeline, problems watch, snapshot
  save/load, debug-log export — your earlier site features,
  commit `97b24f52` and the r-series page work, all preserved
  and exercised) and `1841daa8` (placeholder panels for debug
  state the cores do not yet keep: blank, labelled
  `WAITING ON CORE`, each **feature-detecting the exact API in
  HANDOFF-DEBUG-CORE.md**; the moment a core provides the API,
  the panel fills in live with no page change; plus watchpoint
  hits in the trace tab and a CORE DEBUG API presence list in
  the debug-log export). Verification: `build/verify_site.mjs`
  36/36 at the redesign's close, including the kernel booting
  through the page's own boot handler to the root-device wait.
  §13 is the core side of this.
- **kinfo 1.0 — built and IN the repo (2026-12-09, commit
  `baa8f71e`).** A freestanding arm64 utility for the krnl11
  shell (no libc, no dyld imports, raw syscalls): reports
  sysname / nodename / release / version / machine, pid,
  uid/gid, UTC kernel time, epoch seconds; `-h`/`--help` exits
  0, unknown argument exits 2. 33,552 B; binary SHA-256
  `a7c26258c2d7580c1d18a98fec0bfa59f72962b97d18d721c061a9f13e42ed07`;
  **CDHash `dd83fe2175b968ae9045a0dd1a6cbadcc1ba5d5d`**. Repo
  paths: `programs/kinfo/` (source, build script, README,
  `out/kinfo`, `out/kinfo.tc`). Fetched-back binary verified
  byte-identical to the local build. NOT yet proven running in
  the emulator — its trust-cache wiring is §5.6 Q2, and the
  Programs section below is the general mechanism.
- **The website Programs section — BUILT + VERIFIED, NOT
  pushed.** Commissioned by the user: the site discovers
  programs live from the repo's `programs/` folder, places each
  ready program at `/usr/libexec/<name>` on the authored System
  volume, and adds each program's CDHash to the boot trust
  cache live — modifying only the code that must be modified.
  Staged on Muse's side at `~/workspace/fakedevice-programs-staged/`
  (repo layout: `docs/index.html`, `programs/README.md`,
  `build/verify_site.mjs`). Verification on record: embedded
  core byte-identical before/after; the page edits rebased
  cleanly onto your newer core when you pushed mid-work; the
  in-page CDHash computation for kinfo produces exactly
  `dd83fe21…`; the JS APFS inserter's committed overlay is
  byte-for-byte identical to the repo Python tools' overlay on
  a Python-built APFS fixture; `/usr/libexec/kinfo` reads back
  byte-identical through the tree; re-placing an existing
  program is refused (EEXIST); `verify_site` 52/52 with the
  real kernelcache, reaching the previous boot frontier; with
  zero programs ready the trust module is byte-identical to the
  existing module. Honest limit: placement is proven on a
  fixture, not on a real System volume — if a real target leaf
  lacks room the inserter refuses, logs "NOT placed", and the
  boot continues. **It waits for the user's explicit word to
  push (§4 rule 11). Do not duplicate or pre-empt it; when it
  lands it will arrive as those three files.**
- **FakeDevice NX — delivered, then STOPPED by the user
  (2026-12-08).** A separate repo (`a-user-of-python/fakedevice-nx`)
  where only the ARM64 CPU core crossed into Wasm (C,
  freestanding, clang → wasm32); the page shell, IPSW/kernelcache
  extraction, pack loading and device models stayed JavaScript.
  Benchmarks (median of 3, fixed 50M-instruction milestone):
  JS interpreter ~1.05 MIPS, JS JIT ~2.02, NX Wasm interpreter
  ~14.23, NX Wasm JIT ~13.27 (the JIT did not beat the Wasm
  interpreter) — all on Muse's throttled VM, which is why the
  absolute numbers are small (§10.1). The user ordered all
  Muse-side Wasm work stopped; the repo and site stay as
  delivered. **This stop does not extend to your repo-line Wasm
  core or page JIT** — different code, your line, your
  workstream (§10).
- **The 2026-12-09 asset rebuild + stopped boot runs** (full
  record: `RUN-2026-12-09.md` on Muse's side; recipes in
  Appendix A): rootfs re-extracted + SHA-verified (§3); repo
  assets staged (kernelcache SHA-verified; SEP release image
  copied); both overlays authored; systembag placed; trust
  cache rebuilt **byte-identical** to the shipped one; GPU
  firmware extracted from the IPSW (§3). **Run A** (kb overlay,
  plain JS interpreter — the microPPL check, §5.6 Q1) ran on
  Muse's VM at a **measured 0.72–0.76 MIPS**: the first
  attempt was killed by a host service restart at ~35 min CPU
  with no UART persisted (ksh_boot prints nothing until it
  exits — an infrastructure loss, not a guest failure); the
  relaunch under a flushing harness (UART flushed every 20M
  instructions) reached icount ~260M — UART still only the
  early "iBoot version:" stage — when **the user stopped all
  work at 20:16 ET to commission this handoff**. NO microPPL
  verdict. **Run B (r94 on Muse's side) was prepped (the two
  `/home/user/fakedevice` path literals in `tools/r94_boot.cjs`
  replaced) but never ran** — your own r94 full run (§5.3) is
  the r94 evidence; do not confuse the two runs. Preserved on
  Muse's side: both images, both overlays, `runs/bag1.key`,
  `runs/systembag.kb`, `runs/agx/armfw_g12p.bin`, the scratch
  harness + its UART file.
- **The 2026-12-04 history rewrite** (from V5, still the
  record): 102 commits preserved, 79 re-stamped to the user's
  GitHub account identity, your 23 commits untouched, tip tree
  identical. Backup + old→new SHA map live on Muse's side.
  Verify pushes by TREE, never by commit SHA alone.
- **HANDOFF-V5 itself** (2026-12-08, commit `b018183b`) and
  this file's predecessor records are Muse-side deliveries;
  V6 is written the same way and delivered the same way (the
  user's word governs any push of it).

### 5.5 The divergence, stated plainly (updated from V5)

Two lines exist. Neither contains the other's work. Read this
before Phase 0:

1. **The f571–f577 SEP work and the canonical shell staging
   (§5.2) live ONLY in the canonical local tree.** The repo has
   never seen them. Conversely, **the r19–r94 SEP path, the
   keybag + repo shell, the Wasm core, GPT synthesis, the AES
   FIFO model, the display path, the PMP model, the GPU
   coprocessor, and the diagnostic tools (§5.3) live ONLY in
   the repo.** The canonical tree has never seen them.
2. **The two SEP stories look contradictory and are not —
   probably.** The canonical line's AP never releases the SEP
   CPU at all (startProcessor never completes; §5.2). The repo
   line proved the cold-boot kernel never even calls bootSEP
   and expects sepOS already running, loaded later by
   userspace (r23/r31). Whether the canonical line's
   startProcessor block is the same wall seen from the other
   side, an artifact of the canonical boot path (local rootfs +
   authored seeds vs the repo's path), or a genuinely separate
   defect is **unknown** — the PMGR power-gate step (§7.1 step
   A1) is designed to answer it, and Phase 0 must not "resolve"
   it by deleting either line's evidence.
3. **The two lines' boots are not the same boot.** Canonical:
   headless Node harness, local pristine rootfs + COW overlay
   seeds, all 7 volumes, launchd to the MKB stall. Repo:
   headless harness AND the page, IPSW-served or locally
   extracted disk, authored overlay, sepOS booted, data
   protection passed, keybag opened, shell at `krnl11#` (r60),
   display live, GPU firmware handshaking (r92b–r94). A merged
   tree must reproduce BOTH signatures (§6 step R6) before
   anything new is built on it.
4. **The packs have diverged in format and in content** (two
   packcheck systems, §2; the repo pack carries fields the
   canonical pack lacks and vice versa — e.g. the repo's
   `idleLoop`, `sepFirmware`, `chosenEnv` ECID, `timing.tickDiv`,
   `gfxCoproc`, `mccModel`, iBootAddedProps for SEP vs the
   canonical pack's f571-era `sepModel` / dart-sep windowResets
   lineage). One pack, one check (§6 step R4).
5. **The rootfs base images differ in framing, not in content
   — evidence now, verdict still owed** (§3): whole disk
   8,483,792,384 B / `293bbcc9…` (canonical) vs container-only
   8,483,758,080 B / `3daf5221…` (repo r1 extraction), and the
   carve of the canonical image is exactly 8,483,758,080 B.
   R3 settles the merged tree's authoritative base with this
   arithmetic on the record.
6. **Numbering:** fNNN (canonical) and rNN/H-* (repo) are
   separate series in separate logs. V5 said the merged line
   would continue at r41; events overtook that — the repo
   series now stands at **r94**, and the merged line logs in
   the repo log continuing the r-series (**next entry: the r94
   verdict, §8.1; then r95**), cross-referencing f-numbers when
   it touches canonical material. Never renumber either series.

### 5.6 Open questions register (each with its discriminating test)

- **Q1 — The microPPL panic report.** Reported 2026-12-09 by
  the JIT agent, unverified by anyone: a normal boot
  (`tools/ksh_boot.cjs`, kb overlay) reaches `krnl11#`, then
  panics `UAT PPL: Invalid microPPL magic`. Suspect named in
  the report: the r91/r92 IOUAT props / GUAT pmap-io-ranges.
  The report appears in NO log; the panic string is real
  (byte-found in the canonical kernelcache at file offset
  3628348, inside the AGX UAT PPL's `UAT PPL` string cluster,
  ~offsets 3627862–3628440). Muse's static analysis
  (`START-2026-12-09.md`) established: the r88/r91/r92 pack data
  is exactly as logged and packcheck-clean; the PPL itself
  writes the magic (0x4B1D000000000002) into the handoff page at
  init and requires only handoff+17 == 0 at entry; your r91/r92
  boots executed IOUAT init successfully and continued into
  RTBuddy; both cores back 0x91200C000 as ordinary sparse RAM
  (writes persist; no MMIO window claims it; no carveout/DRAM
  overlap). Ranked hypotheses: **H1** real panic on post-prompt
  UAT *use*, checking firmware-side state never established
  because the GPU firmware does not run in a normal boot (most
  likely — timing and configuration fit); **H2** JIT-only
  artefact (the reporter was the JIT agent; lockstep is clean
  only to 1.3e9, the prompt is at ~4e9); **H3** the GXF/GL2
  write path lands the PPL's magic at a different PA than the
  validator reads; **H4** the r91/r92 pack data is wrong
  (largely refuted statically); **H5** the page is unbacked
  (refuted statically). **Discriminating test:** in the failing
  configuration, breakpoint the IOUAT map-success return
  **0xFFFFFFF008164D8C** (`tools/wbp.cjs`, hit 1) and dump the
  handoff page (PA 0x91200C000; qwords at +0 and +0x10; kernel
  VA global 0xFFFFFFF009B58D20): +0 ≠ magic right after init →
  the write never landed (H3, or H2 under KJIT); +0 == magic
  after init but the panic still occurs later → re-dump at the
  panic (page changed → find the writer; page intact → the
  validator checks firmware-side state → H1). Run the identical
  boot on the plain interpreter FIRST: reproduction there kills
  H2 in one run; non-reproduction there + reproduction under
  KJIT confirms H2. **This affects the default boot — it is
  the first check in §8.1's queue, ahead of the defaults
  change.** Muse's Run A (§5.4) was this test's first leg and
  was stopped at ~260M instructions with no verdict.
- **Q2 — The AMFI/CoreTrust ksh refusal, and kinfo's wiring.**
  A 2026-12-09 boot screenshot showed AMFI/CoreTrust refusing
  `/usr/libexec/ksh` ("has no CMS blob?", "Unrecoverable CT
  signature issue"), launchd retrying endlessly, no prompt.
  Cause unresolved between: (i) the extra trust cache was not
  injected in that boot, or (ii) the placed ksh was not
  byte-identical to the binary whose CDHash is in
  `krnl11.tc`. **Discriminating test:** compare the placed
  ksh's CDHash against the `krnl11.tc` entry. The same rule
  applies to **kinfo** (§5.4): before claiming kinfo runs, its
  CDHash (`dd83fe21…`) must be in the boot trust cache (via
  `programs/kinfo/out/kinfo.tc` merged by `build_tc.py`, or via
  the Programs section when the user releases it) and the
  placed binary byte-identical to `programs/kinfo/out/kinfo`.
  Note the tension to resolve honestly: the repo line's r60
  boots DID reach the prompt with this same shell + cache —
  so Q2 may be specific to one boot's configuration (which
  overlay, which EXTRA_TC, page vs harness). Record the exact
  configuration of any recurrence.
- **Q3 — r94's two unverified sub-questions.** The full run
  (§5.3) reached the prompt with no timeout, but: (a) was the
  firmware's crashlog-buffer request actually ANSWERED (vs the
  mapper wait simply outlasting something else)? (b) did AGX
  register its accelerator? **Test (from your own handoff):**
  from the shell, `ioreg -l | grep -i AGXAccelerator`; or a
  wbp breakpoint on **0x…9322e64** (the handle store) in a
  GFX_MBOX=1 TPI=1 TPD=4 boot. §8.1 sequences it.
- **Q4 — JIT UART divergence.** The page JIT's UART hash
  differed from the interpreter's at 1.2e9 in an early speed
  run (15,057 vs 15,066 chars). The later lockstep work
  (`build/lockstep_jit.cjs`) is clean to 1.3e9 in 100k chunks
  and plain-runTo UART hashes match on HEAD — so the current
  evidence says RESOLVED at ≤1.3e9, and your handoff's
  Unverified list still carries it. Both statements are on the
  record; the honest status is: **no reproduction on current
  HEAD to 1.3e9; unproven past 1.3e9** (the prompt is at ~4e9).
  A lockstep extension to prompt depth closes it (§10.3).
- **Q5 — SEP keystore selector-101 fix** (commit `2fa1575`,
  §5.3): trigger never reproduced in fresh boots to 1e10/2e10;
  verified for syntax + no boot regressions only. It closes
  when a boot actually calls selector 101 and the log shows
  "sks-reply 63 status 0 absinthe 32" with no sel-101 error —
  or when the trigger is identified and driven deliberately.
- **Q6 — Shell open items (repo line):** `/bin/ps` lists no
  rows; `/sbin/mount` hangs (both from `shell/README.md`).
  These block the §7.2 acceptance transcript (rule 7 names
  both tools). Diagnose as frontiers: hypothesis + predicted
  signature in the log before the run, per §4 rule 4.
- **Q7 — CHOSEN values awaiting evidence:** the sgx ID
  fragment-unit count (4, taken from M1; feeds probe scoring,
  not the handoff page); the GPU firmware's MIDR partnum 0x15
  (a guess, r80); the G12 ID_VERSION generation byte (3,
  extrapolated from G13 = 4 — the kernel's own table later
  confirmed G12P B0 = 0x03001000 for the AP-side window, r91;
  the firmware has still never read the coproc-side ID block).
  Each closes only when the consumer (kernel table, firmware
  behaviour) confirms it.
- **Q8 — ksh-overlay SEP panic:** with the ksh overlay (rather
  than kb) the boot panics in AppleSEPManager
  `xart_shtdwn_vol_unmount` (your handoff's Unverified list).
  Whether it predates the r-series changes is unknown. It
  matters because the ksh overlay is the shell-acceptance
  configuration (§7.2). Discriminating work: same boot, both
  overlays, on the merged tree; the panic's first differing
  SEP traffic is the frontier.

## 6. Phase 0 — reconcile the two lines (step zero, carried from V5 unchanged in substance)

Dependency: the user's go-ahead for the merged mission (this
handoff is it). Assets: §3.

- **R1 — Inventory both trees.** List, file by file, what the
  canonical tree (`~/workspace/xnu-browser/build/`) holds that
  the repo lacks (the f571–f577 SEP pack fields and harnesses,
  `krnl11-sh/`, the f-seed lineage, `f570_boot.cjs`,
  `procursus/`, `build_tc.py`, the mkmirror tool, the SESSION
  STOP §(3) file list is the starting manifest) and what the
  repo holds that the canonical tree lacks (all of §5.3).
  *Proof:* the inventory is committed as a reconciliation note
  in the repo log (first entry of the merged series).
- **R2 — Re-derive and verify the canonical rootfs.** DONE on
  Muse's side 2026-12-09 (§3): re-extracted, SHA-256
  `293bbcc9…` verified exact, the repo carve derived from it.
  What remains: confirm the surviving overlay + f-seeds apply
  against it (the f566 seed boots to its recorded signature:
  all 7 volumes, launchd, MKB stall). *Proof:* the hash line
  (on record) and the f566-signature boot log.
- **R3 — Settle the rootfs discrepancy.** The byte arithmetic
  is now on the record (§3, §5.5 item 5): whole disk vs bare
  container, 34,304 B of GPT framing. Decide the merged tree's
  authoritative base and record WHY, with the byte evidence.
  *Proof:* a logged verdict citing both images' layouts; both
  lines' subsequent boots use the settled base (or the log
  records why each keeps its own, with the equivalence proven
  by a boot on each).
- **R4 — Unify the pack.** Merge the two pack lineages into ONE
  pack definition: every field either line consumes (canonical
  `sepModel` / dart-sep windowResets / iopRegions lineage;
  repo `idleLoop` / `sepFirmware` / `chosenEnv` / `timing` /
  `gfxCoproc` / `mccModel` lineage; both lines' device models).
  Leave ONE packcheck that validates EVERY copy (canonical
  build/site/app copies and repo build/docs/BUILTIN_PACK
  copies — if the merged tree keeps both layouts, the check
  covers all of them). *Proof:* the unified packcheck prints
  all copies identical, from both harnesses.
- **R5 — Merge the code.** Bring the canonical SEP-era
  pack/devices state and the repo r-series state into one
  `build/` tree in the repo: `emu.js`, `devices.js`, `boot.js`
  must simultaneously satisfy (a) the canonical f573 signature
  (SEP manager registers on the canonical seed lineage) and
  (b) the repo r35 signature (sepOS boots on the repo lineage).
  The Wasm core must still lockstep against the merged
  `emu.js`. Conflicts are resolved by evidence (a boot, a
  trace), never by picking the newer file. *Proof:* both
  signatures reproduced by the merged tree (R6), plus the gate
  suites of both lines green on it.
- **R6 — The two-signature boot exam.** Boot the merged tree
  BOTH ways: (i) canonical seed lineage (f569 seed on the
  settled base) — expected: all 7 volumes mount, launchd runs,
  the boot reaches the SEP frontier exactly as f573/f566
  recorded (or better, if R5 changed something — any
  difference is a frontier, logged with a hypothesis before
  further work); (ii) repo lineage (current state) — expected:
  SEP booted, data protection passed, Data mounted, keybag
  opened, shell prompt, exactly as r60+ recorded. *Proof:*
  both boot logs, filed; any signature that does not reproduce
  is Phase 0's remaining work, not §7's.
- **R7 — Bring the shell staging into the merged tree.**
  Transfer from the canonical tree: `krnl11-sh/` (source + the
  signed 67,040 B binary), the f569 placement record, the f570
  harness, the Procursus audit (the deb list, minos /
  CodeDirectory / CDHash results, the linkage audit) and
  `build_tc.py`. Commit OUR code (shell source, harness,
  author scripts, audit notes). The .deb files themselves and
  all Apple binaries stay local and git-ignored, fetchable per
  the audit list — check `git ls-files` before the push.
  **The two-shell question lives here:** the canonical
  krnl11-sh (§5.2) and the repo krnl11-sh (§5.3) are different
  code with the same name; the merged tree carries ONE shell,
  chosen by the §7.2 acceptance transcript run against each,
  and the log records the choice and the evidence. *Proof:* the
  merged tree contains the staging; a fresh checkout plus the
  audit list reproduces it.
- **R8 — One log.** The merged line logs in the repo
  `build/STAGE5-LOG.md`, continuing the r-series (**r94
  verdict first — §8.1 — then r95 onward**; V5's "r41" numbering
  was overtaken by the repo line's own advance), in the
  established format (hypothesis + predicted signature BEFORE
  the run, verdict after, artifacts cited). The canonical log
  stays as the f-series record; the merged series'
  cross-references the SESSION STOP checkpoint it resumes from.
  *Proof:* the entries exist and R1–R7 cite them.

**Phase 0 acceptance:** R6's two signatures reproduced on one
tree, one pack, one packcheck, both gate suites green, the
rootfs question settled in the log. Only then do §7's
re-proofs and §8's defaults change count as merged-tree work.
(The repo line's own continued work — §8.1's verification,
§10's measurements — does not have to wait for Phase 0; the
user's directives are live. What Phase 0 gates is calling
anything "the merged tree's" result.)

## 7. Project 1, finished — SEP + keybag re-proof, the shell, networking

### 7.1 Phase A — SEP session and the keybag (V5 §6.2, with repo-line status)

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

Status key: **[repo: DONE]** = proven on the repo line, must
re-prove on the merged tree (R5 changed the tree); **[open]** =
not done anywhere; **[canonical]** = the canonical line's own
queued work.

- **A1 — The PMGR power-gate step (canonical line's queued
  step, FIRST). [canonical/open]** Decode the SEP PS-register
  address from the PMGR ps-regs/devices properties (SEP =
  device-table index 114, field[2] = 0x0900001f), or trace the
  PMGR 'Wait' call around the 'wait_for_power_gate' reference
  at 0xFFFFFFF0074DC3F0. Set that PS register's reset value to
  ON in `pack.pmgrModel.resetValues` (all pack copies; unified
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
- **A2 — Reconcile the two SEP stories with the A1 evidence.
  [open]** From A1's outcome plus r23's finding (cold boot
  never calls bootSEP; userspace loads sepOS), state in the log
  which of these the merged tree's boot actually does, and
  which path §7.1 follows from here: (i) if A1 releases the SEP
  CPU and the manager's own flow proceeds, follow it and
  capture the discovery exchange verbatim before answering
  anything; (ii) if the merged boot follows the repo path
  (manager waits; userspace loads sepOS), A3 onward is the path
  and A1's finding is recorded as the canonical block's
  explanation. *Proof:* a logged verdict citing A1's register
  census and the boot's own lines. No step after this one may
  contradict it without new boot evidence.
- **A3 — SEPFW preload, placed safely. [repo: DONE r19–r22,
  r33]** The fake iBoot preloads the real SEP firmware image
  and publishes `/chosen/memory-map` SEPFW +
  `sepfw-load-at-boot=1`, with the placement rules established:
  trust cache at 0x800800000 (`memory.anchorGap` 0x804000),
  SEPFW above the coprocessor-buffer DRAM range, and (for the
  userspace load path) SEPFW after the ADT inside
  `top_of_kernel_data` so it survives the TTBR1 switch.
  *Signature:* no "page locked down" panic; AppleSEPManager
  registers, power state 0 -> 2, control endpoints created.
- **A4 — Discovery advertisements. [repo: DONE r24–r27]** The
  sepOS model advertises, when the AP enables the mailbox:
  `sks` (id 8), `xars` (9), `xarm` (10), `arts` (11), `artr`
  (12) — EP 0xFD opcode 0 (advertise_ep) + opcode 1
  (advertise_ep_ools, [1, 64] pages both directions).
  *Signature:* all advertisements consumed; the
  `sep-endpoint,sks` nub built; AppleSEPXARTService and
  AppleSEPARTService attach and start (no `kXART_buffer_size`
  REQUIRE panic — that was the 1-page OOL failure, r26).
- **A5 — Platform UUID. [repo: DONE r28]** `/chosen` carries
  `unique-chip-id` (the model-fixed ECID, pack `chosenEnv`).
  *Signature:* IOPlatformUUID publishes; `init_data_protection`
  returns from `gethostuuid` instead of blocking forever.
- **A6 — The gigalocker file. [repo: DONE r29]** Author
  `/private/xarts/<IOPlatformUUID>.gl` into the xART volume the
  restore way (created exclusively, preallocated contiguous,
  6 MiB zero-filled, mode 0600). *Signature:* "Gigalocker
  file (...) exists" + "Gigalocker initialization completed"
  from init_data_protection.
- **A7 — The personalized SEP IMG4. [repo: DONE r32–r33]**
  Author `<Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4`
  (Apple's IM4P unchanged + IM4M issued by the model's signing
  root; ECID/CHIP/BNCH from the pack; sepi DGST =
  SHA-384(IM4P); `tools/author_sepimg4.py`). Do NOT preset
  `sepfw-loaded` (r31 refuted — the kernel sets it).
  *Signature:* seputil reads the image and calls the kernel's
  load-firmware method; `AppleSEPFirmware::_copyInFirmware`
  completes.
- **A8 — The SEPROM bootstrap. [repo: DONE r34–r35]** Model
  EP 0xFF: reply op+100; status state machine 1 at reset →
  op 5 (BootTz0) → 105 → status 2 → op 6 reads the IMG4 from
  the SEPFW region, verifies it against the model signing
  root / ECID / sepi digest → 106. *Signature:* "SEP accepted
  IMG4"; the rom-img4 verdict logged 'ok'. The full
  `_bootAction` opcode table (decoded at 0x…8c0e690): 101 ping,
  102 status, 103/104 data, 105 Tz0 accepted, 106 IMG4
  accepted, 107 SEPART accepted, 108 resumed, 201 log,
  202/255 panic. Fixed endpoints the kernel asserts on:
  EP_CONTROL, EP_BOOTSTRAP (0xFF), EP_L4INFO,
  EP_XART_SEP_SLAVE, EP_TESTING, EP_LOWEST_FIXED; SEP states
  SEP_ASLEEP, SEP_OS_SLEEPING, SEP_OS_ACTIVE.
- **A9 — sepOS alive + control endpoint. [repo: DONE r37]**
  After the AP's EP 0xFE op 16 (shmbuf), the model sends
  control EP 0 op 21 (OS Active) →
  `AppleSEPManager::notifyOSActive` (state 5 -> 7, "SEP/OS is
  alive"); control-endpoint tagged requests (ops 2–5 OOL
  addr/size per endpoint, op 20 security mode) are answered
  per r37. *Signature:* no "SEP/OS failed to boot at stage 1"
  panic; FIPS POST completes; MKB_INIT runs; SEP EP 8 (sks) is
  enabled.
- **A10 — sks transport framing. [repo: DONE r38]** SEP
  messages are raw u64, not RTKit: byte 0 = endpoint, byte 1 =
  tag, byte 2 = opcode, byte 3 = param, bits 63:32 = data; the
  A7IOP mailbox is the standard transport (send 0x8800/0x8808,
  receive 0x8830/0x8838, control 0x8108/0x810C). Requests
  arrive on EP 8 with their record in the endpoint's OOL
  in-buffer behind dart-sep (register 0 = SID 0 TTBR, 2 levels,
  16 KiB pages — walk it, do not assume identity mapping).
  Reply frames: ep 8, tag|0x80, same op, byte 3 = signed
  status, bytes 6–7 = reply length in the OOL out-buffer;
  replies are pushed AFTER the send returns (pushLater — an
  in-send reply is a lost wakeup, r38). *Signature:* no "sks
  timeout strike" lines; the conversation continues past
  framing into payload.
- **A11 — sks negotiate (op 1). [repo: DONE in substance —
  the keystore proceeds past negotiation on the repo line;
  the r39 codec is the spec]** Decode the 0x64-byte negotiate
  record through the r39 codec (header item u32 0x50 + 80-byte
  call header; transform item; status u32; buffer items u32
  len + 4-aligned data) and reply with a REAL negotiation
  result in the same codec — not an echo. *Signature:* the
  keystore stops printing "failed to negotiate, defaulting to
  v1" and proceeds with the negotiated version. Where the
  codec notes are incomplete, the traffic itself is the spec —
  capture the request verbatim before answering.
- **A12 — refkey creation (op 2). [repo: DONE in substance]**
  The 0x470-byte op-2 request: derive the reference key from
  the model's consistent fused keys, store it in the model's
  keybag state, return it in the codec. *Signature:* the
  keystore stops printing "failed to create refkey".
- **A13 — The system keybag. [repo: DONE — authored +
  placed]** MKB_INIT opens `/private/var/keybags/systembag.kb`.
  The MODEL creates it through its own create path (A11/A12),
  with keys derived from the model's fused keys, wrapped by the
  model, and the file authored into the Data volume the
  restore way (`tools/author_keybag.py` + the BAG1 effaceable
  keys, Appendix A) — bytes the model's open path can read,
  produced by the model's create path, never hand-assembled to
  merely look right (rule 2). *Signature:* MKB_INIT opens the
  keybag instead of printing "Can't load the keybag".
- **A14 — Remaining sks operations, as traffic demands.
  [repo: DONE as far as the shell boot's traffic demands;
  open-ended]** Op 3 (0x8c) and op 4 (0x6c) DER parameter sets
  {cb, kt, oo}, class-key operations, unlock — implement each
  from the observed request, in the codec, with real model
  state. *Signature:* the keystore conversation completes each
  operation it starts; every request/response pair is in the
  mailbox traffic log. §9's daemon bring-up will demand more
  of these (keybagd, §5.6 Q5's selector 101 among them) —
  treat each new demand as an A14 frontier.
- **A15 — Keybag acceptance (the cross-boot test). [repo:
  evidenced — every kb-overlay boot re-opens the same authored
  keybag; formal two-boot proof owed on the merged tree]**
  Boot N: the system keybag is created/unlocked and
  MobileKeyBag reports the system keybag unlocked. Boot N+1,
  on boot N's overlay: the SAME keybag opens — no recreation,
  no re-wrap, no planted state. *Proof:* both boots' logs; the
  overlay diff showing the keybag file written in boot N and
  only read in boot N+1.
- **A16 — Data-protection + keybag boot tasks pass. [repo:
  DONE in substance]** launchd's `data-protection` and
  `keybag` boot tasks exit successfully; the Data volume
  mounts from the keybag-unlocked state. *Proof:* the boot's
  own task-exit lines; no boot-task panic.
- **A17 — Daemon bring-up begins. [PARTIAL — the shell boot
  brings up what the shell overlay's launchd set starts; the
  full census is §9.2's work]** launchd completes its
  initialization and starts the must-run set from
  USERSPACE-TRIAGE.md (22 daemons). Census the UART log
  against the triage list: each must-run daemon is marked
  started / crashed-with-reason / not-yet-reached. *Proof:*
  the census table, from the boot's log.
- **A18 — Work the needs-model set as it blocks. [open —
  continues into §9]** The 51 needs-model daemons and the
  remaining SEP-gated set (8 hard SEP-gated incl. keybagd,
  which A11–A16 unblock) are triaged one at a time, in the
  order the boot reaches them: each gets a device model, a
  behavioural model, or a logged "cannot run, why" — never a
  silent skip. *Proof:* the triage table's final state for
  every daemon the boot reaches.
- **A19 — launchd init completes. [repo: DONE for the shell
  configuration; §9 re-opens it for the FULL daemon set]** A
  full boot in which launchd finishes initialization and the
  machine settles — no boot-task panic, no MKB stall.
  *Proof:* the boot log end-to-end + the A17 census.
- **A20 — Phase A gate.** ONE full gate-suite pass (both
  lines' suites, §4 rule 6) on the final merged tree, logged.

**Phase A acceptance (kept from V5 in substance):** a boot in
which launchd passes MKB_INIT, MobileKeyBag reports the system
keybag unlocked, launchd completes its initialization (daemon
bring-up begins — the must-run set from USERSPACE-TRIAGE.md
starts appearing in the UART log), and a second boot re-opens
the same keybag — all from the boots' own logs — followed by
the A20 gate pass. On the repo line this acceptance is met in
substance for the shell configuration; on the merged tree it
must be re-met as stated.

### 7.2 Phase B — the usable shell (V5 §6.3, with repo-line status)

The repo line's shell already boots (r60, §5.3). This phase is
the acceptance, the open items, the toolset, and SSH — on the
merged tree, with the R7 shell choice made first.

- **S1 — First prompt.** Boot the merged lineage under the
  harness. launchd completes init, spawns the shell job, and
  the `krnl11#` prompt appears on /dev/console. The shell runs
  as ROOT with the whole filesystem in reach — the device's
  full root access point, by design. *Proof:* the UART
  transcript showing the prompt. **[repo: DONE — r60; re-prove
  on the merged tree, and close §5.6 Q2/Q8 on the way.]**
- **S2 — The acceptance transcript.** The harness drives, and
  the full UART transcript is kept as the artifact: REAL
  external binaries against the real filesystem — `/bin/df`,
  `/bin/ps`, `/usr/bin/vm_stat`, `/sbin/mount` — each with its
  real output and exit code. **[Blocked on Q6: `/bin/ps` lists
  no rows and `/sbin/mount` hangs on the repo line today.
  Those two are frontiers, not footnotes — the transcript does
  not count until both produce real output.]**
- **S3 — Exit codes and a pipeline.** In the same transcript: a
  failing command's real exit code (a nonexistent path), a
  bad-flag invocation's real exit code, and a `ps | cat`
  pipeline producing ps's real output through the pipe.
- **S4 — Honest built-ins.** Built-ins appear ONLY where no
  binary exists in the image, and the transcript labels
  built-in vs external for every command it runs (krnl11-sh's
  `type` does this by design).
- **S5 — Shell persistence.** Write a file in the shell,
  reboot on the same overlay, read it back. *Proof:* both
  transcripts. (Overlay persistence is proven for the boot's
  own writes since f560; prove it for shell writes too.)
- **S6 — Toolset placement.** Place the audited Procursus set
  (§5.2) onto the Data volume via a new seed in the placement
  lineage; every binary's CDHash goes into our trust-cache
  module (regenerate with `build_tc.py`, extended to the set).
  *Proof:* the seed record verification + the regenerated
  module's CDHash list matching the audit. **[Staging exists
  on the canonical side; placement is open.]**
- **S7 — Every tool verified running.** In the shell, each tool
  actually runs: coreutils (ls, cat, cp, mv, rm, mkdir, echo,
  env, wc, head, tail, and the rest of the audited set, one by
  one), bash 5.2.21 (interactive use + a script), dash as
  /bin/sh, grep, sed, debianutils. Real bash then becomes the
  shell (the bootstrap shell hands over / yields PATH to it).
  A tool that fails gets a named reason in the log (missing
  dylib, syscall gap, code-signing refusal) and a fix or an
  honest "cannot run, why" entry — never a substitute
  implementation (rule 7). *Proof:* the toolset table — every
  tool: runs / cannot-run-with-reason — from transcripts.
  **[Open. kinfo (§5.4) joins this table as its first
  programs/ entry, behind Q2's trust-cache wiring.]**
- **S8 — SSH placement.** OpenSSH 9.7p1 (server + client,
  already audited) placed with a launchd job for sshd, host
  keys generated and persisted on Data, one login account.
  **[Open.]**
- **S9 — SSH loopback proof.** From inside the shell, `ssh
  localhost`: real sshd doing real crypto against the real
  keybag-unlocked filesystem; the session runs a remote
  command and shows its real output. *Proof:* the ssh session
  transcript (authentication + command output). **[Open.]**
- **S10 — Serial hardening.** Serial RX under interactive
  load: long pastes arrive intact, Ctrl-C interrupts a running
  command, line editing works under bash. **[Open.]**
- **S11 — Respawn cycle.** Kill the shell job; launchd
  respawns it; the prompt returns and accepts commands.
  *Proof:* the transcript across the kill. **[Open.]**
- **S12 — Usable-shell gate.** S1–S11 acceptances all logged
  from artifacts, the S7 toolset table complete, and one full
  gate pass on the final tree.

**Phase B acceptance:** the §14 Project 1 shell criteria — the
transcript artifacts exist, every acceptance command's real
output + exit code is in them, the file survives the reboot,
the toolset table is complete, and sshd is proven over
loopback. Networking (§7.3) completes Project 1.

### 7.3 Phase C — networking (toggleable, honest) (V5 §6.4, unchanged in substance)

The user requires networking the shell can use, with a
Wi-Fi/Ethernet ON/OFF toggle in the device UI (§12's app and
§12.6's test UI). The toggle must bind to a REAL device model:
with networking off, the device is absent; on, the stock kernel
binds it. Broadcom Wi-Fi is out of scope (the logged
assessment, §5.2). Path: USB host-controller + ECM/NCM device
model feeding a user-mode NAT (the slirp-class approach). All
steps **[open]**.

- **N1 — USB host-controller model.** Model the t8030 USB host
  controller far enough that the stock kernel's USB stack
  enumerates a bus. *Proof:* the boot log's USB enumeration
  lines.
- **N2 — ECM/NCM device model.** Behind the controller, a USB
  ECM (or NCM — pick by what the stock kernel's drivers bind
  first, from the kernel's own personalities) network device.
  *Proof:* the kernel binds its Ethernet driver to the device
  (the boot log names it).
- **N3 — Interface present (on-state proof).** With the model
  enabled, `ifconfig` in the shell shows the interface.
  *Proof:* the ifconfig output in a transcript.
- **N4 — Address + NAT.** DHCP/address assignment through the
  user-mode NAT; the guest's stack configures the interface.
  *Proof:* ifconfig showing the assigned address; the NAT's
  connection table entry for the lease.
- **N5 — Outbound proof.** From the shell, a real outbound
  connection through the NAT: an ssh session OUT to a host-side
  endpoint, or a TCP connect with real data both ways.
  *Proof:* the transcript.
- **N6 — Toggle off (absent-state proof).** The UI toggle
  (§12/§12.6) removes the device: `ifconfig` no longer shows
  the interface; an attempted connection fails the way it
  fails on a device with no network. *Proof:* ifconfig + the
  failed attempt, in a transcript.
- **N7 — Toggle on again.** The device returns; N3–N5 repeat.
  *Proof:* the transcript.
- **N8 — Networking gate.** N1–N7 logged; the toggle's binding
  is the device model's presence, nothing else — no fake
  interface, no presented-as-working stub (rule 2).

**Phase C acceptance:** the transcripts + the toggle
demonstrably removing/presenting the interface (`ifconfig`
output in both states).

## 8. THE GPU MISSION — fully utilised, rendering real objects (user directive, 2026-12-09)

**The directive, in the user's terms:** get the GPU fully
utilising and rendering objects. The firmware already runs on
the coprocessor with a real RTKit handshake (r92b–r94); that
was the door opening, not the destination. The destination is:
the kernel's AGX driver fully started, work submitted through
the real command path, the AGX hardware pipeline (tiler,
shader cores, fragment, end-of-tile stores) executing real
draws, and GPU-rendered frames reaching the display. Follow
`build/AGX-HW.md` — it is the staged plan (S0–S7); this section
sequences it against the r94 state and sets the proof standard
for each stage. **The no-faking rule applies with full force:
a frame counts only if the GPU pipeline produced it.** The
QuartzCore software renderer is not a fallback (§9.1).

### 8.1 Close out r94 first (the queue, in order)

1. **Q1 before defaults (§5.6).** The microPPL check comes
   first, because it affects the DEFAULT boot: run the
   interpreter/JIT split and, if it reproduces, the wbp dump
   at 0xFFFFFFF008164D8C. Do not change any default until this
   is answered or the boot that would answer it has run clean
   past the prompt on both cores.
2. **Answer Q3 (§5.6).** In a GFX_MBOX=1 TPI=1 TPD=4 boot (or
   from the shell of one): `ioreg -l | grep -i AGXAccelerator`,
   and/or the wbp breakpoint on the handle store
   0x…9322e64. Record: crashlog request answered (yes/no, the
   UART/mailbox evidence), accelerator registered (yes/no).
3. **Write the r94 verdict into `build/STAGE5-LOG.md`** — the
   full-run result (prompt at 3.3e9, no timeout) plus the Q3
   answers. The result currently lives only in your session
   handoff file; the log is the durable record.
4. **The defaults decision (only if Q3 says AGX registered AND
   the default boot still works):** set `pack.timing`
   tickDiv/ticksPerInsn to 1/4 and `gfxCoproc.realMailbox` to
   true (all pack copies; packcheck), log the change as the
   r94 entry's decision. If AGX did not register, the defaults
   stay and the registration gap is the next frontier, with a
   hypothesis logged before the run that tests it.

### 8.2 The stages (from AGX-HW.md; status as of r94)

- **S0 — RTKit link (mailbox owners). [DONE in substance —
  r89/r92b]** The stand-in mailbox is routed to gfx-asc's
  AP-side mailbox; the AP's RTBuddy(GFX) sees HELLO and answers
  HELLO_REPLY, EPMAP, STARTEP; the crashlog endpoint delivered
  its first request (r92b). What remains of S0's original
  check: the firmware's **syslog endpoint delivers text** and
  the ioreport endpoint answers — finish those as they surface.
  *Check (AGX-HW):* AP log shows the GPU endpoints started.
- **S1 — UAT and initdata. [STARTED — the AP side reached
  IOUAT init (r91/r92); the firmware side has not consumed
  initdata yet]** The AP driver gives the firmware page tables
  (TTBAT / handoff region) and a large initdata structure (the
  asahi `fw/initdata.rs` describes the M1 one; the G12 layout
  differs — derive it from the AP kext). Model side: the
  firmware reads sgx registers here (ID, core masks,
  power/clock); grow `agx_hw.js` from the census. Mind Q1: the
  UAT handoff is exactly where the reported panic lives.
  *Check:* the firmware reaches its scheduler loop and
  acknowledges the kick on the KICK doorbell.
- **S2 — Power and status. [PARTIAL — the PMP path to the GPU
  power gate is modelled (§5.3); the GPU's own power-state
  registers are not]** Model the GPU power states the firmware
  drives: power-on request → ack bits, per-core idle, DVFS
  p-state writes that read back. Hardware behaviour: a request
  register reflects into the status register after a bounded
  delay; idle bits are set while no work is queued. *Check:*
  the firmware reports the GPU powered and idle to the AP
  (ioreport / status ring).
- **S3 — Command processor (CDM/VDM/PDM). [NOT STARTED — this
  is where rendering begins]** The firmware submits work by
  writing pointers to command buffers into sgx "start"
  registers (compute: CDM; vertex: VDM; fragment: PDM) and
  waits for an IRQ. Model: (1) a pending-job register file per
  pipe, a "busy" bit set on start and cleared at completion;
  (2) a GPU-side interrupt into the coprocessor (gfx-asc
  mini-AIC source, one of the bits unmasked at init);
  (3) completion stamps written to memory (the event/stamp
  addresses in the command structure). First version: complete
  every job instantly with no output. *Check:* the firmware
  returns completions to the AP — the submission path is alive
  end to end before any pixel is drawn.
- **S4 — Tiler (VDM). [NOT STARTED]** Parse the VDM control
  stream (asahi `cmdbuf` / Mesa `src/asahi/lib/cmdpool.xml`:
  PPP state, VDM state, index list, draw words), run the vertex
  shader per vertex, clip, cull, bin triangles into tiles
  (32×32 on G13; **G12 tile size to confirm**), write the tile
  pointer lists into the tiler heap.
- **S5 — Shader cores (USC). [NOT STARTED]** Interpret the AGX
  ISA as documented in Mesa (`src/asahi/compiler`,
  `docs/drivers/asahi`): variable-length instructions
  (2/4/6/8/10/12 bytes), 16/32-bit registers r0..r255 with half
  views, uniforms u0.., fmadd/iadd/icmp/bitop, device_load/
  store, texture_sample, ld_var (varyings via the coefficient
  registers), st_tile/ld_tile for the tile buffer, stop/wait.
  Run one SIMD group (32 lanes) with per-lane execution masks
  (push/pop_exec). **G12 encodings: Mesa targets G13+; assume
  the same ISA, verify against the AP's compiled shaders.** A
  JS interpreter is enough for the first triangle; JIT later
  (§10 applies to the coproc's throughput too).
- **S6 — Fragment (PDM) and end-of-tile. [NOT STARTED]** For
  each tile: run the background program, then fragment shaders
  for binned primitives (rasterize: edge functions, barycentrics
  into coefficient registers), then the end-of-tile program
  that stores the tile buffer to the render target
  (twiddled/linear, the format words in the PBE descriptor).
- **S7 — First triangle. [the stage's exam]** Target: a single
  draw from a userland Metal/GLES test, or the compositor's
  first frame (§9 makes it the compositor's). *Check:* the
  render target in RAM contains the triangle (dump and
  compare); then hand it to the display model.
- **Shortcut for early stages (from AGX-HW, endorsed):**
  capture AP-built command buffers to files and drive S4–S6
  offline with a node harness — the pipeline gets proven
  without a full boot per iteration. The captured buffers are
  Apple's compiled output; they stay local like every Apple
  binary (§3).

### 8.3 Driving the stages

- Order: §8.1 close-out → S1/S2 completion (driven by the
  firmware's own sgx register accesses — `gfx_run` prints
  unclaimed accesses; follow them) → S3 → S4–S6 (offline
  harness first) → S7.
- Every stage transition gets a log entry with the AGX-HW
  check stated BEFORE the run and the verdict after (§4
  rule 4). Update `build/AGX-HW.md`'s status as stages land —
  it is the plan of record.
- The A13 (G12) vs M1 (G13) differences recorded in AGX-HW §2
  bind: sgx at 0x204000000 (two ranges), the ADT-less GPU-local
  block at 0x206000000, gfx-asc `iop,ascwrap-v2` with
  `iop-gfx-nub` `rtbuddy-v2`, RTKit protocol 11, no
  kernel-loaded firmware (iBoot preloads). Where G12 behaviour
  is extrapolated from G13 (the ID generation byte, tile size,
  ISA encodings), the log says so until the firmware or the
  kernel's tables confirm it (§5.6 Q7).

### 8.4 "Fully utilised" — the acceptance shape

The mission is done when all of these are artifact-true:

1. AGX registered its accelerator in a default-configuration
   boot (ioreg evidence), with the real mailbox on.
2. A userland client (a Metal/GLES test, then the compositor)
   submits real work through the command path; jobs complete
   through S3's machinery with real stamps, not scripted
   answers.
3. S4–S6 execute: vertex work, tiling, fragment work and
   end-of-tile stores all run on real command buffers, and the
   render target contains the drawn objects (dump-compared).
4. Utilisation is measurable and reported honestly: jobs
   submitted/completed, GPU-core instructions executed, busy
   vs idle across a rendering run — the coproc census the
   `gfx_run` tooling already sketches, kept as a log artifact.
   "Fully utilised" means the pipeline, not a number: every
   stage the hardware has is doing its real job. Where a stage
   is modelled at reduced fidelity (instant completion in early
   S3), the log says so until the real work lands.
5. A GPU-rendered frame reaches display scanout (§9.5's
   screenshot is the joint proof).

## 9. SPRINGBOARD — the real UI, rendered by the GPU (user directive, 2026-12-09)

**The directive:** get SpringBoard done, and have the GPU
render SpringBoard. This is V5's Stage 5, which V5 explicitly
left out and the user has now explicitly brought in. The
dependency order below is your own workstream-4 order, kept,
with the GPU requirement welded in: **backboardd is the first
process that needs a working GPU, and its frames are the
compositor's — if §8's pipeline is not producing them,
SpringBoard is not "rendered by the GPU", whatever is on the
screen.**

### 9.1 The path is the GPU path

The QuartzCore CPU/software render path was offered on
2026-12-09 and **not accepted** — the user wants the GPU path.
Do not build the software renderer as a shortcut, a fallback,
or a "first" step. If the GPU path blocks, the block is the
frontier and gets the §4 treatment (hypothesis, predicted
signature, exam) — reported as a block, never routed around
with software pixels.

### 9.2 Dependency order (each step names its proof)

1. **Kernel graphics stack up.** IOMFB (display) already
   loads; AGX must reach "accelerator registered" (§8.1/§8.4).
   Then IOSurfaceRoot, IOGPU and AGXAccelerator user clients
   exist. *Check:* from the krnl11 shell,
   `ioreg -l | grep -E "IOSurfaceRoot|AGXAccelerator|IOMobileFramebuffer"`.
2. **Launchd boots the real system, not just the test shell.**
   The shell overlay must not replace launchd's normal daemons:
   find which LaunchDaemons the overlay disables, and re-enable
   them in order. Watch for daemons that crash on missing
   hardware (keybagd/SEP, mobileactivationd, baseband
   `CommCenter`, `wifid`, `locationd`, `aggregated`). This is
   §7.1 A17/A18 continued to the full set — the census method
   is the same, the list is now the whole triage table.
   - SEP keystore: the selector-101 (absinthe) fix is in commit
     `2fa1575`, unverified (§5.6 Q5). Other SEP/keystore
     failures are likely when daemons unlock or create keybags
     — each is an A14-class frontier (§7.1).
3. **backboardd** (the window server, part of
   BackBoardServices/QuartzCore) opens IOMFB (the framebuffer)
   and the GPU through IOSurface and Metal/AGX. It is the first
   process that needs a working GPU. Its log is
   `log stream --process backboardd`, or its stderr through the
   UART if piped. First expected blockers: Metal device
   creation (AGX user-client calls — i.e. firmware command
   submission, §8 S3), and the display's IOMFB swap and vsync
   interrupts (disp0 model).
4. **SpringBoard** starts from launchd (`com.apple.SpringBoard`)
   once backboardd is up. It also needs FrontBoard,
   `assertiond`/`runningboardd`, `cfprefsd`, `lsd` and
   `installd`, and the app icons on disk.
5. **Screenshot (§9.5).**

**Parallelisation (the user's instruction):** steps 2–3
(daemon bring-up) run in parallel with §8's GPU work when
usage allows — separate worktrees per agent (§4 rule 12).

### 9.3 What "done" looks like at each step

Daemon bring-up is census work, not vibes: the A17 table
extended to every daemon the full boot reaches, each marked
started / crashed-with-reason / not-yet-reached, from the
boot's own log. A daemon that cannot run gets its reason in
the log (missing hardware model, SEP demand, entitlement,
file state) — never a silent skip, never a stub that pretends
to be it (rule 2).

### 9.4 Activation — never faked

A fresh device boots into Setup, not SpringBoard. Note what
MobileActivation and purplebuddy state the rootfs has. **Do
NOT fake activation records.** If activation/Setup state
blocks SpringBoard, treat the finding as a blocker and report
it to the user as such — what the state is, what a real device
would do next, and what the options are. Forging activation
state to get past it is faking a result (rule 2) and is out.

### 9.5 The proof: a screenshot of real composited pixels

The IOMFB-composited frame reaches the emulator's Screen panel
through the disp0 framebuffer model (the kernel video console
already renders there, §5.3; check how `docs/index.html` draws
disp0 scanout). Capture the frame from the page or from a
framebuffer dump. **It must show real composited pixels** —
SpringBoard's own surface, composited through the GPU path
(§9.1), presented by IOMFB. A frame produced any other way
does not meet this section, and the log entry for the
screenshot states the path the pixels took.

### 9.6 SpringBoard acceptance

- The full-daemon boot reaches backboardd with a Metal device
  created against the AGX user client (log evidence).
- `com.apple.SpringBoard` is running (launchd job state +
  its own log lines).
- The §9.5 screenshot exists as an artifact and shows the
  SpringBoard surface.
- The activation state (§9.4) is on the record either way:
  passed through honestly, or reported as the blocker it is.

## 10. SPEED — maximise instructions per second (user directive, 2026-12-09)

**The directive:** aim to increase the instructions per second
to its maximum. The owner's target is **~500 MIPS**. Speed is
a standing requirement on every mission above — a SpringBoard
that boots in geological time is not done — and it is worked
with the same honesty rules as everything else: **no padded
numbers** (§10.1).

### 10.1 The honest numbers (know which host, which engine, which workload)

| Engine | Host | Workload | Rate | Source |
|---|---|---|---|---|
| JS interpreter (emu.js) | Claude's host | kernel boot (speed.cjs 1.2e9) | **~63–70 MIPS** (A/B on frozen worktree: 66.8/72.6 new, 71.1/68.4 old) | repo log, speed entries |
| JS interpreter | Claude's host | frozen tree 35bb07e, before fast path | 46.0 → 46.8 cpu MIPS (fast path within noise on the boot) | repo log |
| Wasm core, interpreting | Claude's host | native bench example | 96.6 → 151.7 MIPS (220 in a quiet moment) | repo log |
| Wasm page JIT (KJIT=1) | Claude's host | kernel boot 1.2e9 | **52.0 MIPS** after the per-page-generation fix (was 14.0); interpreter same run ~70 | repo log |
| Wasm page JIT | Claude's host | kernel boot, pre-fix | 15–19 cpu MIPS (~2 ms compile per page) | repo log |
| Wasm core | headless Chromium (page) | boot | ~40M insn/s vs JS engine ~13M/s | 2026-12-08 (§5.3) |
| JS interpreter | Muse's VM (throttled, ~1.5 shared CPUs) | kb-overlay boot | **0.72–0.76 MIPS measured** | RUN-2026-12-09 |
| NX Wasm interpreter (Muse-side, STOPPED) | Muse's VM | 50M-insn milestone, median of 3 | ~14.23 MIPS | §5.4 |

Read the table the way the user will: the same code differs by
two orders of magnitude across hosts, so **every number you
report names its host, engine, workload, and method** (median
of ≥3, same session, versions back-to-back). A number without
those four is not a measurement, it's an advertisement — do
not write it.

**The profile (repo log, frozen worktree, prof feature,
1.2e9):** 91.4% of instructions run in predecoded interpreter
blocks averaging **4.6 instructions**; 260M block entries; 70%
of host time is the dispatch loop (`Machine::run`, blocks
inlined); AdvSIMD/simdx ~10%; host calls (MMIO, devices) under
1%; NEON ~10% of instructions. Per-record dispatch is the
bottleneck — not host calls, not sysreg lookups. The
plain-record fast path (998c0fb) is in; tried and dropped (no
gain within noise): larger block cache, a self-loop shortcut,
a spin fast-forward.

### 10.2 SMP — the structural fix (your workstream 1, kept whole)

The real ADT says 6 CPUs (`#main-cpus` 6). We boot one AP core,
plus the GPU coprocessor context. Guest time runs ~1000×
faster per instruction than on a 6-core A13 — the r93 root
cause (§5.3) — and every timed-wait frontier (the mapper wait
is the first, not the last) is this fact wearing a costume.
tickDiv (r94) calibrates around it; **SMP removes it.**

The infrastructure already exists: `wasm/src/lib.rs` has
CpuCtx, `krnl_ctx_swap`, `krnl_ctx_id`, `krnl_ctx_reset` (built
for the coprocessor), and `build/wasm_machine.cjs` has swapCtx
and runCoproc. Plan:

1. Mirror the `/cpus` nodes verbatim (mkmirror.py).
2. Model the secondary-core start path: the kernel writes the
   start address through the PMGR `cpu-start` registers (or
   the IORVBAR/RVBAR mechanism for t8030); find it via
   `machine_cpu_start` / `ml_processor_register`.
3. Give each core its own MPIDR and banked sysregs (TPIDR_EL1
   etc.), and its own timer.
4. Implement AIC per-CPU delivery and IPIs (AIC v1 has IPI
   registers; the kernel uses fast-IPI sysregs on A13
   `S3_5_C15_C0_0`/`_1`, so check what it uses).
5. Run the cores round-robin in slices. Keep everything
   deterministic.

*Verify:* the kernel prints its CPU count (the `ml_` log) and
`sysctl hw.ncpu` = 6 from the shell; the boot still reaches
`krnl11#`. Then rerun the GFX_MBOX=1 boot: the mapper should
get its handle in time **without** tickDiv heroics — and the
log records whether tickDiv can then retire to a default of
1/1 or stays as a calibrated setting. (Browser consequence:
SMP inside one Wasm instance is interleaved slices, NOT
threads — it needs no SharedArrayBuffer and works in every
browser in §11. True parallel threads are a different,
browser-gated design; §11.3.)

### 10.3 The JIT — trace redesign (your workstream 3, kept whole)

State: the page JIT is **opt-in (KJIT=1)** and stays opt-in
until it is lockstep-equal AND faster. The recompile storm is
fixed (per-page generations; 3.5k compiles, 0.9 s compile time,
52 MIPS), and the remaining gap is architectural: compiled
code runs no faster than the interpreter's predecoded blocks
because guest state lives in Machine memory and every
instruction is a `br_table` entry. The redesign, from your
plan: **trace/superblock JIT for hot code only** — guest
registers in locals, many traces batched into each Wasm
module, chained traces, SIMD for bulk memory ops and NEON.
Turn it on by default only when lockstep-equal and faster,
measured per §10.1 (`build/prof_wasm.cjs` on a frozen
worktree — other work changes the boot). Two open items ride
along: the lockstep proof currently reaches 1.3e9 (§5.6 Q4 —
extend it to prompt depth ~4e9 as part of this workstream),
and Q1's H2 branch (§5.6) is a JIT-correctness question this
workstream owns if the interpreter/JIT split points at the
JIT.

### 10.4 Speed acceptance

- Every engine change reports before/after medians on the
  frozen-worktree boot benchmark, UART hash unchanged.
- SMP verified as in §10.2.
- The JIT becomes default only on the lockstep + faster
  evidence, and the log entry says which.
- Progress toward 500 MIPS is reported as the real number
  each time — the gap is information, not embarrassment.

## 11. BROWSER SUPPORT — Safari, Firefox, AND Chrome (user directive, 2026-12-09)

**The directive:** support Safari, Firefox, and Chrome — not
just Chromium. The site is the project's public face and one of
its two deliverables; "it works in the Chromium test harness"
is not browser support. This section is a requirement on the
page AND on the cores it embeds: correctness first, then
performance, **verified per browser**.

### 11.1 The matrix

| Browser | Engine | JS/Wasm notes | Status today |
|---|---|---|---|
| Chrome | Blink / V8 | The reference environment; the page's fast engine is default-on here | Verified via `verify_site.mjs` (headless Chromium) + live site |
| Safari | WebKit / JavaScriptCore | Wasm feature set, JIT tiers, and timer/precision behaviour differ from V8; iPad Safari is also the §12-adjacent surface (the user's iPad) | **Unverified** |
| Firefox | Gecko / SpiderMonkey | Wasm and worker behaviour differ; SAB policy is the strictest of the three | **Unverified** |

"Unverified" means nobody has run the boot in that browser and
recorded it — not that it is known broken. Closing that gap is
this section's first job: per browser, boot the page with a
dropped IPSW to the known frontier (root-device wait without
one; the mount-phase-1 signature with one), record engine
choice, boot milestone reached, and instructions/sec (§10.1's
method) in the log. `build/verify_site.mjs` stays the
Chromium gate; it does not speak for the other two.

### 11.2 Rules for the page and cores

- **No Chromium-only APIs without a working fallback.** Any
  API the page or a core wants that exists in only one engine
  (filesystem-access pickers, origin-private storage, Wasm
  extensions like threads/SIMD relaxations, `Atomics` paths)
  ships with a fallback that keeps the boot working, or it
  does not ship. Feature-detect; never UA-sniff.
- **The cores' Wasm stays within the portable subset** the
  three engines share, unless a wider feature is detected at
  runtime and the portable path remains the default.
- **The page currently runs the core on the main thread** (no
  Worker — noted in the repo log's speed entry). On every
  browser that means a multi-minute boot freezes the tab's UI.
  Moving the machine into a Worker is page work this section
  owns; it must not change any boot signature, and the debug
  console (§13) must keep working across the boundary.
- Per-browser performance is measured and reported (§10.1),
  including the JS-interpreter fallback path — a browser where
  the Wasm core fails to load still owes the user a working,
  honestly-labelled slower boot, not a dead page.

### 11.3 The SharedArrayBuffer constraint — a decision point for the user, NOT a silent design-around

State it plainly, because it shapes what "fast in every
browser" can mean:

- True multithreading in the page (parallel cores, a GPU
  coproc on its own thread) needs `SharedArrayBuffer`, which
  needs **cross-origin isolation**: `Cross-Origin-Opener-Policy:
  same-origin` + `Cross-Origin-Embedder-Policy: require-corp`
  (or `credentialless`) response headers.
- **GitHub Pages cannot set those headers.** The site is
  served from Pages today, so on the current hosting the page
  **cannot be cross-origin isolated**, and SAB-based threading
  is blocked there — in every browser, Chrome included.
- A **service-worker isolation pattern** exists (a SW that
  re-serves the page's own responses with COOP/COEP headers
  synthesized — the coi-serviceworker pattern). It is a real
  option with real costs: a first-load reload, subresource
  CORP friction, and historically unreliable behaviour in
  Safari. It is **not** to be adopted silently, and its
  per-browser reality must be verified, not assumed.
- The alternatives are the user's call: (a) stay
  single-threaded + interleaved SMP (§10.2) + Wasm SIMD on
  Pages — works everywhere, caps the parallel ceiling; (b)
  adopt the service-worker pattern where it verifiably works,
  with the single-threaded path as the fallback elsewhere;
  (c) move the site's hosting somewhere headers can be set.
- **Your job on this item is the evidence, not the decision:**
  a short written evaluation (what each option costs, what
  each browser actually does with the SW pattern, measured)
  for the user to decide from. Until he decides, design
  nothing that REQUIRES tickDiv-style threading assumptions
  the current hosting cannot serve — and fake nothing: a page
  that claims threads it does not have is a rule-2 violation
  in spirit.

### 11.4 Browser acceptance

- Per-browser boot records in the log (Chrome, Safari,
  Firefox): milestone reached + IPS, on the live site.
- No Chromium-only dependency in the boot path (the fallbacks
  exercised at least once each, by disabling the fast path).
- The §11.3 evaluation delivered to the user; the threading
  design follows his decision, recorded in the log.

## 12. PROJECT 2 — the actual UI: the iPad shell app (V5 §7, carried)

Starts when Project 1's shell is proven (§7.2/§7.3
acceptances logged). The app already exists in skeleton (v1.2
delivered 2026-11-26; v1.3's kernel-boot gate met 2026-12-01).
This project makes it the shell's home. Sources: repo
`native/`, canonical `~/workspace/fakedevice-native/`
(**deleted 2026-12-09 at the user's order** with the old repo
copies; the five unique files are preserved on Muse's side at
`~/workspace/fakedevice-preserved/`: `SYNC-DELTA.md` and the
`ipad-staging/` Swift files — ask via the user).

### 12.1 Swift core sync (V3 C1)

The JS core is canonical. The Swift core was audited
2026-11-30 as current only through frontier 34. Port, in
dependency order, everything since:

- **P1 — Pack first.** The pack JSON hard-fails
  `TranslatorPack.load` until the Swift structs match the
  current (merged, §6 R4) pack. Port the merged pack's schema;
  fix the app's pack-download source, which has served a stale
  pre-F35 snapshot. *Proof:* the app loads the merged pack
  with no schema failure.
- **P2 — Storage IOP + overlay writes.** The ASCWrap/NVMe
  model, byte-verified reads, COW overlay writes, GPT
  synthesis (r11), MDTS 8 (r12).
- **P3 — APFS authoring support.** The merged tree's
  volume-authoring state (the overlay seeds / authored
  volumes) loads and verifies identically in Swift.
- **P4 — Device models since F34.** PMGR reset values and DVFM
  data, the real AIC, the AES FIFO model (r9/r10), SMC answers
  (r7), RTKit ping (r6), the power-ack ordering (r4) — and
  everything the r78–r94 work added since V5: the PMP model,
  the MCC model, the display path, the GPU coprocessor +
  mailbox (the app is where §8/§9's GPU SpringBoard ultimately
  has to run — port with that in mind, and keep a notes list
  of what the sync defers).
- **P5 — The SEP model, whole.** The mailbox transport, SEPFW
  preload + placement, discovery advertisements, the SEPROM
  bootstrap, the control-endpoint replies, the sks transport +
  codec, and the keybag service with its persistent state
  (§7.1 A3–A14 as implemented on the merged JS core). The
  keybag state format must match the JS model's byte-for-byte:
  **a keybag made in the web stage opens in the app, and vice
  versa** — that cross-implementation open is a required test,
  not a hope.
- **P6 — Shell-era state.** The seed lineage / overlay with
  the shell + toolset placed (§7.2 S6), sshd's host keys, and
  the networking device model (§7.3) behind the toggle.
- **P7 — Parity, per frontier.** For each ported frontier, the
  Swift core reproduces the JS boot's UART output on the same
  seed up to the same instruction milestone. Keep a parity
  table in the log (frontier / seed / milestone / match). Work
  from `SYNC-DELTA.md`, updating it as you go. *Proof:* the
  parity table complete through the §7.1 acceptance boot.
- **P8 — The engine decision, flagged not taken.** The repo
  line also has the Rust/Wasm core (§5.3), lockstep-proven
  against emu.js, and Claude's earlier V4 proposed compiling
  that core natively for the app instead of completing the
  Swift sync. **The standing instruction is Swift** (the
  user's, 2026-11-26: the native core is Swift; JS stays the
  web version + reference). Do not silently switch engines.
  If the Swift sync stalls on evidence, present the parity
  data and ask; the decision is the user's.

### 12.2 First-open acquisition (V3 C2 — settled design, do not redesign)

On first open the app imports TWO things, separately: (1) the
XNU kernelcache, (2) the iPhone 11 translator pack.
Acquisition is FULLY AUTONOMOUS:

- **Q1** — Fetch the pack from the repo; validate it against
  the app's schema (P1).
- **Q2** — Resolve the iOS 14.8 IPSW via the ipsw.me API.
- **Q3** — Range-request ONLY the ~16 MB kernelcache entry out
  of Apple's IPSW (not the ~6 GB file).
- **Q4** — Inflate the entry; unwrap the IM4P; LZFSE-decompress.
- **Q5** — Verify size 46,748,272, Mach-O magic, and the §3
  SHA-256. File the kernel ONLY after all three match.
- **Q6** — Manual import remains available as the fallback
  only. Apple's binary travels Apple → device directly; it is
  never hosted by us.

*Proof:* a fresh install (no prior state) completes Q1–Q5
unattended on the device (§12.5's verdict covers it).

### 12.3 The shell surface (V3 C3 — the product UI for this phase)

- **U1** — A terminal surface bound to the emulated
  /dev/console: the boot log streams, then the `krnl11#`
  prompt is live; the user types real commands and gets real
  output.
- **U2** — Hardware-keyboard support (the user's iPad has
  one), plus an on-screen keyboard that does not cover the
  prompt line.
- **U3** — Design constraints (the user's, hard): high
  contrast, low clutter, minimal tiny text — with NATURAL
  proportions that respect the device text-size setting, never
  artificially inflated UI. The settled panel: iPad Air M3
  11-inch, 1180×820 pt, DPR 2, native 2360×1640.
- **U4** — Controls on the shell surface, minimal:
  boot/pause/reset, the networking toggle (§7.3 — bound to the
  real device model), and a Files hand-off for the overlay
  image (import/export). Nothing else — the test surface is
  §12.6.

### 12.4 The rename pass (folds in here)

One pass, so nothing leans on GitHub redirects:

- **N-a** — Repo `a-user-of-python/fakedevice` →
  `a-user-of-python/krnl11`.
- **N-b** — Pages slug updated with the repo.
- **N-c** — Bundle id `com.user.fakedevice` →
  `com.user.krnl11`.
- **N-d** — The app's pack-download URL updated to the renamed
  repo in the same pass.
- **N-e** — README, badges, and the site's own links updated;
  the old URLs' redirect behaviour verified, not assumed.

### 12.5 Delivery and acceptance (V3 C3)

- **V-a** — Build the unsigned IPA, named
  `Krnl11* v<version>.ipa`, delivered as a chat attachment with
  the label ending in .ipa.
- **V-b** — The user sideloads it on the iPad. On the device:
  first-open acquisition completes (Q1–Q5), the machine boots
  to the shell prompt, and the user runs the §7.2 acceptance
  commands by hand.
- **V-c** — **THE DEVICE VERDICT is the acceptance** — a
  host/CI pass is not.

### 12.6 Part D — experimental UI (TESTING ONLY)

An experimental UI whose only job is to make the emulator and
the shell testable. It is explicitly **for testing only**: not
the product UI, no product promises, impossible to mistake for
one (label it EXPERIMENTAL / TEST ONLY on its face). Build it
AFTER Project 1 is proven (it can start during §12.1–§12.3,
reusing the same hooks).

Where it lives:

- **T1 — Web stage panel (primary):** the stage page gains a
  test console beside the existing stage — the public face
  unchanged, the test console behind an explicit "Experimental
  test UI" entry point. (The debug-console redesign, §5.4,
  already provides much of this surface on the page; T1 is
  about the test-specific controls below, not a second
  redesign.)
- **T2 — In-app debug screen:** the same surface inside the
  iPad app, behind a settings toggle that defaults OFF.

What it must expose:

- **T3** — Boot controls: boot / pause / resume / reset, seed
  picker (the f-seed lineage), instruction-cap setting,
  snapshot save/load.
- **T4** — Live UART console with input (a second shell
  surface for testing serial RX under load).
- **T5** — Device inspector: per-device traffic views — the
  SEP mailbox log, NVMe read/write counters, PMGR reset values
  in effect, mounted-volume list as the boot sees it.
- **T6** — Keybag/SEP state panel: session state (HELLO/
  HELLO_REPLY/EPMAP seen or not — or, on the merged SEP path,
  the SEPROM/discovery/sks states of §7.1), endpoint registry
  as modelled, keybag created/opened status per boot. (This is
  the product surface for §13 D7's data.)
- **T7** — Networking toggle + NAT connection table (§7.3's
  test surface).
- **T8** — One-tap acceptance runner: executes the §7.2 S2–S4
  command set against the running machine and saves the
  transcript next to the boot artifacts.

Rules for the test UI:

- **T9** — Testing only: no polish pass, no onboarding, no
  product copy. If a control would be dangerous in a product
  (raw memory peek, forced EPMAP, HELLO injection — the
  f576/f577 diagnostics), it belongs HERE, clearly labelled as
  a diagnostic, and never in §12.3's surface.
- **T10** — Every diagnostic action the UI can take must also
  be loggable as a log entry with its predicted signature —
  the UI is a harness front-end, not a new source of truth.

**Part D acceptance:** the user can, from the test UI alone:
boot to the shell, watch the SEP session establish, run the
acceptance set, toggle networking off/on and see `ifconfig`
change, and save a snapshot — all without touching a terminal
on the host.

## 13. Supporting track — the debug-core APIs (V5 §6.5, carried)

From HANDOFF-DEBUG-CORE.md (repo root; the full spec, field
shapes, and per-item console probes live there). The page
already feature-detects every item; each lands independently,
in this priority order, whenever it does not distract from
§6–§11. After each: regenerate the page
(`node build/build_site.mjs`), flip its assertion in
`build/verify_site.mjs` from "placeholder shown" to "panel
populated", run the full site verification, push. Note §11.2:
every item must work in all three browsers' engines, not only
the Chromium harness's.

- **D1 — `machine.mmuStats`** (JS engine first): TLB hit /
  miss, walks, walk faults, invalidations, counted in the
  translation path. *Acceptance:* the HANDOFF-DEBUG-CORE §1
  console probe (`tlbHits + tlbMisses > 0`, `walks > 0` after
  a boot); the RAM tab renders the counters + hit rate.
- **D2 — `machine.dev.nvme.totals`**: lifetime command totals
  counted at submission in the NVMe model (total / admin /
  reads / writes / flushes / other, bytesRead / bytesWritten,
  byOpcode) — replacing the page's truncated-log floor
  numbers. *Acceptance:* the §3 probe (total ≥ the
  retained-log count and growing past 6,000; bytesWritten > 0
  after guest writes).
- **D3 — `machine.lastTrace(n)`** (JS engine): the
  execution-time trace ring (PC + instruction word captured in
  the step loop, capacity exposed as `machine.traceCapacity`).
  *Acceptance:* the §6 probe — single-step a known sequence;
  ring words match the words at those PCs as of execution,
  including after a `patch`.
- **D4 — Wasm trace parity**: `machine.lastPcs(n)` +
  `machine.caps` on the Wasm machine. *Acceptance:* the §7
  probe (`caps.lastPcs === true`, ring non-empty after a boot;
  the Trace tab shows the full view on the fast engine).
- **D5 — `machine.jitHot(n)`**: per-block execution counts in
  the JS JIT, top-n by execs. *Acceptance:* the §2 probe
  (non-empty, sorted array after a few hundred million
  instructions with the JIT on).
- **D6 — `machine.dev.volumes`**: the disk layer's device-view
  of volumes (per GPT partition / authored volume: name, role,
  sizeBytes, reads, writes, lastAccessIc) — labelled device
  view; guest mount state stays UART truth. *Acceptance:* the
  §4 probe (System volume reads growing during boot).
- **D7 — `machine.dev.sep.state`**: the SEP model's own state
  snapshot (booted; endpoints with
  down/discovered/session/active; session established/kind;
  keybag status in the model's vocabulary). Update on the
  events that change it. *Acceptance:* the §5 probe at the SEP
  frontier. NOTE: this item's vocabulary grows teeth during
  §7.1 — land it alongside A9–A14's re-proof, when the model
  HAS session and keybag state to report.
- **D8 — Wasm snapshot/restore + `excTrace`**: the same
  snapshot object shape as the JS engine (a snapshot taken on
  one engine restores on the other), and
  `WasmCore.createMachine.excTrace` with the JS core's record
  shape. *Acceptance:* the §7 probe (save on the fast engine,
  reset, load, resume from the snapshot's instruction count).
- **D9 — `onPanic` / `onEvent` calls**: the page already
  assigns both on both factories; the cores call them
  (panic/fatal conditions; stage-worthy events — SEP session
  established, keybag state change, volume first served).
  *Acceptance:* the §8 probe (a core-reported panic reaches
  the Problems card; a test onEvent lands in the Events tab).

## 14. Milestones and definition of done

Do not declare early:

- **Lines reconciled:** §6 acceptance (two signatures, one
  tree).
- **SEP session live (merged tree):** §7.1 A15/A16 (keybag
  opens, re-opens next boot; boot tasks pass) — from boot
  logs, both boots.
- **Userspace up (shell configuration):** §7.1 A19 + §7.2 S12
  (launchd init completes, toolset table complete, SSH
  loopback-proven).
- **Networking:** §7.3 N8 (toggle proven in both states).
- **GPU rendering:** §8.4 (accelerator registered by default;
  real jobs through S3; S4–S6 executing on real command
  buffers; utilisation reported; a GPU frame at scanout).
- **SpringBoard:** §9.6 (backboardd on the GPU path,
  SpringBoard running, the screenshot artifact, activation on
  the record).
- **Speed:** §10.4 (SMP verified; JIT default only on
  evidence; the real number reported each time).
- **Browsers:** §11.4 (per-browser boot records; no
  Chromium-only dependency in the boot path; the SAB/hosting
  evaluation delivered and decided).
- **iPad shell app:** §12.5 — the user's device verdict.
- **Experimental test UI:** §12.6 acceptance — the user's
  run-through.

**Project 1 is done** when a boot of the merged tree reaches a
working root shell running real commands — launchd through
MKB_INIT, the keybag created in one boot and re-opened in the
next, the must-run daemons up, the §7.2 acceptance transcript
on file, the toolset table complete, SSH proven over loopback,
and networking proven in both toggle states — **reproducible
from the logged recipe** (assets per §3, seeds and overlays per
the log and Appendix A, no step that exists only in someone's
memory).

**The GPU + SpringBoard mission is done** when §8.4 and §9.6
both hold on the same tree: the GPU pipeline renders, the
compositor's frames are GPU frames, SpringBoard is up on them,
and the screenshot artifact proves it — with speed (§10) and
browser support (§11) at their §10.4/§11.4 acceptances on the
same tree.

**Project 2 is done** when the app on the user's iPad boots to
that shell (§12.5's device verdict), with the rename pass
(§12.4) landed and the test UI (§12.6) available and labelled.

**Until all of it is done, keep going.** Stage to stage,
frontier to frontier, in the order given. A plan is not
progress; a partial stage is not a milestone; a single green
check is not a gate. When you are blocked, the block is a
frontier: diagnose it, log the hypothesis and the predicted
signature, and run the exam. That is the whole method, and it
has carried this project from an interpreter skeleton to a
booted sepOS, a working shell, a live display, and a GPU
firmware that answers its kernel — finish it.

---

## Appendix A — the 2026-12-09 asset rebuild: the reproducible recipes

From Muse's `RUN-2026-12-09.md`. These reproduce the repo-side
boot assets from Apple's IPSW in any environment. All commands
run in the repo root unless noted. `author_effaceable.py` /
`author_keybag.py` need the `cryptography` package (51.0.1 was
used; a venv is fine).

**The carve (before anything else):** the repo's
`rootfs/rootfs-18H17.img` is bytes `17408 .. +8483758080` of
the whole-disk image (§3). Verify the whole-disk image's
SHA-256 (`293bbcc9…`) BEFORE carving; verify the carve parses
(NXSB at block 0) after.

**GPU firmware:** fetch the IPSW entry
`Firmware/agx/armfw_g12p.im4p` (776,505 B; `tools/ipsw_entry.py`),
unwrap the IM4P payload → `runs/agx/armfw_g12p.bin`
(776,480 B). It is NOT in the rootfs (§3). `mkdir -p runs/agx`
first — the runners do not create it.

**Overlays + keybag + trust cache, in this exact order**
(`author_volumes.py` rewrites its OUT from scratch, so each
effaceable step must come after the final author_volumes run
for its overlay):

```bash
# (a) ksh overlay
python3 tools/author_volumes.py rootfs/rootfs-18H17.img \
  rootfs/volumes-ksh.overlay --krnl11-sh shell/out/krnl11-sh
# (b) mint the shared BAG1 effaceable keys
python3 tools/author_effaceable.py rootfs/volumes-ksh.overlay \
  --bag1-key-out runs/bag1.key
# (c) launchd-cache CDHash for the ksh overlay
node tools/author_launchd_cache.cjs rootfs/rootfs-18H17.img \
  rootfs/volumes-ksh.overlay runs/launchd-cache.cdhash
# (d) the system keybag, against the model's own BAG1 keys
python3 tools/author_keybag.py runs/bag1.key --model runs/systembag.kb
# (e) kb overlay (same as (a), plus the keybag)
python3 tools/author_volumes.py rootfs/rootfs-18H17.img \
  rootfs/volumes-kb.overlay --krnl11-sh shell/out/krnl11-sh \
  --systembag runs/systembag.kb
# (f) effaceable into the kb overlay (reuses the same keys)
python3 tools/author_effaceable.py rootfs/volumes-kb.overlay \
  --bag1-key-out runs/bag1.key
# (g) launchd-cache CDHash for the kb overlay — MUST equal (c)
node tools/author_launchd_cache.cjs rootfs/rootfs-18H17.img \
  rootfs/volumes-kb.overlay runs/launchd-cache-kb.cdhash
# (h) rebuild the trust-cache module and compare with the shipped one
cp shell/out/krnl11.tc runs/krnl11.tc.shipped
(cd shell && python3 build_tc.py out/krnl11.tc out/krnl11-sh \
  --cdhash=../runs/launchd-cache.cdhash)
cmp shell/out/krnl11.tc runs/krnl11.tc.shipped   # byte-identical (2026-12-09)
# (i) pack sanity
(cd build && node packcheck.mjs)                  # "3 copies identical"
```

**Boots:**

```bash
# (k) Run A — the shell boot (microPPL check configuration, §5.6 Q1)
OVERLAY=$PWD/rootfs/volumes-kb.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc \
  node tools/ksh_boot.cjs            # plain JS interpreter first
# (l) Run B — r94 configuration
#   (tools/r94_boot.cjs ships with /home/user/fakedevice literals in the
#    require + runs output — replace them with your checkout's path first;
#    editing the local copy of the scratch runner is expected)
OVERLAY=$PWD/rootfs/volumes-kb.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc \
  GFX_MBOX=1 TPI=1 TPD=4 node tools/r94_boot.cjs
#   verify "gfx coproc: firmware armfw_g12p.bin loaded" in the log
#   before trusting any result from (l)
```

**Cross-checks observed 2026-12-09 (the recipes are right when
these reproduce):** ksh overlay 1,617 blocks; kb overlay 1,618
blocks; launchd-cache CDHash
`f58dffb1c9fb34458172993315c4589c8f097207` identical for both
overlays; rebuilt `krnl11.tc` byte-identical to shipped
(sha256 `800ff97f…`); kernelcache SHA-256 `2bf684f4…`
verified; packcheck 3 copies identical.

**Run A on Muse's VM (for the record, no verdict):** the
stock `ksh_boot.cjs` persists nothing until it exits; the first
attempt died with a host restart at ~35 min CPU and left zero
UART. The relaunch used a scratch harness (same configuration
via `build/snap.cjs`) flushing UART every 20M instructions;
measured JS-interpreter rate 0.72–0.76 MIPS; stopped by the
user at icount ~260M (UART: early iBoot stage only). On any
host this slow, use a flushing harness from the start — and
budget boots by measured MIPS, not by hope.

## Appendix B — repo state and the commits since V5

- **V5's Appendix A** lists every commit on `main` through
  2026-12-08 (164 commits, grouped). It is not reprinted here;
  V5 stays in the repo.
- **2026-12-09 on `main`** (the r78–r94 era; subjects as
  committed, newest last within each thread): the MCC mirror +
  /pram + way-power model (`77c482df`, `c6db792c`, `3269137e`,
  `7286a374`); the GPU coprocessor (`35bb07e1`); PMP bring-up
  words, descriptor tables, type-2 replies, and the
  fire-and-forget fix (`4ac72788`, `baf5bc42`, `297c6906`,
  `83149058`); the AGX HW model + real mailbox (`fb5c1194`,
  `1de21336`); the IOUAT pack work (`63f5672d`); SEP keystore
  cmd 63 (`2fa15758`); the sgx ID + preload props
  (`736cf948`); the coproc scheduling fix (`7aad63ed`); the
  tickDiv timer (`702f4089`); the r94 runner + the SMP/GPU/
  speed/SpringBoard handoff (`0a91d156`, `056f9be54`,
  `f4087c41`, `f2c030a7`); the Wasm JIT lockstep checker +
  recompile-storm fix (`29b76c29`, `5a29804b`); Muse's kinfo
  (`baa8f71e`); the display path (`9859e78f`, `c0c30692`,
  `06580a3f`); and the three handoff-file updates that close
  the day (`c3c13da7`, `a53e24c9`, `e53a795f` — the r94 result,
  §5.3).
- **Pins:** Muse's local copy @ `5a29804b` (blob-verified,
  218 files). GitHub `main` head at this writing:
  **`e53a795feae61e469a4265fc6916e459fb61a11f`** (2026-12-09
  22:40 UTC). The only delta between them is the updated
  session handoff file (the r94 result + the microPPL report +
  the JIT status note, +5/−2 lines across the three commits).
- **Branch note:** your line works on `claude/happy-cori-8bd9d7`
  with every commit also pushed to `main` (your handoff's
  statement). The r94 "Next action" checkout in that handoff
  is superseded by §8.1 of this file.

## Appendix C — the two timelines side by side (updated)

| When | Canonical local line (f-series, local only) | Repo line (Claude; H-/r-series, on `main`) |
|---|---|---|
| 2026-11-26 | Commissioned; interpreter/boot frontiers begin | Repo created: web implementation + native apps (V5 App. A Group 1) |
| 2026-11-30 | Frontier 48 (root-device wait); Swift audit: sync through F34 | The site build of this date is the newest core the repo will hold until the rebuild |
| 2026-12-01 | **v1.3 gate: kernel → launchd** | H-series rebuild begins in-repo (GXF, SP banking, PAC, census) and re-meets the v1.3 gate on the repo core |
| 2026-12-02 | (local grind continues; log is the record) | Frontier 49 chain: PMGR/AIC mirrors, RTKit handshake, NVMe model, JIT v1 (V5 App. A Group 2); HANDOFF v2 pushed |
| 2026-12-04 | — | **History re-stamp**: 102 commits preserved, 79 re-stamped, Claude's 23 untouched |
| 2026-12-06 | **f447–f561 mount+write mission complete; f562–f566 mount-phase-2 complete (7 volumes, launchd, FIPSPOST pass); MKB stall proven hard (f567); shell staged (f569/f570/Procursus)** | (repo dormant this day) |
| 2026-12-07 | **SEP session f571–f577: manager registers, session never starts (startProcessor block); SESSION STOP; HANDOFF-V3 pushed** | **r1–r13: rebuild toward f566 — SEP-era core/pack promoted, authored volumes, AES FIFO, GPT synthesis (root mounts, launchd), MDTS 8 (dyld loads); website redesign + README refresh** |
| 2026-12-08 | **Canonical rootfs image deleted for space (re-derived 2026-12-09, §3); website debug redesign + placeholders pushed from the user's side** | **r14–r40: JIT page-boundary fix, fsck fixes, ISAR0; SEP r19–r39 — sepOS BOOTS, data protection PASSES, Data mounts (r35); mount-phase-2 (r36); OS-active (r37); sks framing (r38); wire format decoded (r39); Wasm core lockstep-proven, page default engine; page IPSW disk (r40). HANDOFF-V4 written; HANDOFF-V5 supersedes it** |
| 2026-12-09 | **Rootfs re-extracted + SHA-verified; repo assets rebuilt byte-identically (App. A); Run A stopped at ~260M insns, no verdict; Run B never ran on this side; old local repo copies deleted (unique files preserved); KiCad tree deleted after its state was saved to its own repo (not this project)** | **Keybag authored → shell at krnl11# with real tools (r60); display path live (framebuffer handover, disp0, IOMFB clock); PMP model done (r78–r90); GPU coproc + real AGX firmware (r79–r83); AGX HW model (r88); IOUAT props (r88/r91/r92); real mailbox handshake (r89/r92b); r93 root cause (mapper wait vs root mount on 1 CPU); r94 tickDiv → full run reaches krnl11# at 3.3e9, no timeout; speed profile + JIT storm fix (52 MIPS); kinfo lands (Muse's side); user's four new directives → this handoff** |
| Next | §6 reconciliation (R2's boot half, A1), then the merged line | §8.1 close-out (Q1 → Q3 → r94 log entry → defaults), then §8–§11 |

Read the table's last two rows together: the canonical line
knows everything about the shell that waits behind the keybag
and nothing about answering the keystore; the repo line has
sepOS booted, the keystore answered, a shell at a prompt, a
live display, and a GPU firmware shaking hands with its kernel
— and the user's new missions (§8–§11) are all written against
the repo line's state. The merged mission (§6 + §7) joins the
two halves; the new missions carry the joined project to a
GPU-rendered SpringBoard. Neither line's evidence may be
discarded on the way.

---

*End of Handoff V6. The logs are the truth; this file is the map.*
