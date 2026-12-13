# HANDOFF V7 — Krnl11*: every step from the inflate stall to a GPU-rendered SpringBoard

**The master handoff, written 2026-12-10.** You are picking up a
long-running project cold. Read this whole file first, then the
logs named in §2, before touching any code. The user asked for
this file to be **highly, highly detailed**: everything both
sides have done, and **every single small step remaining to get
to SpringBoard, in dependency order, each with what it depends
on, how to verify it worked, and the known trap** (§8 is that
step list — it is the heart of this file). If a step below
seems too small to write down, that is deliberate: work from
this file step by step and you should never have to ask what
comes next.

**This is the only master handoff. There are not two.** This
file supersedes, in order:

- **HANDOFF-V6.md** (written 2026-12-09, pushed to `main` at
  the user's explicit order that evening). V6's four directives
  from the user (GPU fully utilised + rendering objects;
  SpringBoard done, rendered by the GPU; instructions per
  second maximised; Safari + Firefox + Chrome support) are
  still the missions and are folded in whole (§8–§11). V6's
  hard rules (§4 here, with additions), asset facts (§3,
  updated), Phase 0 reconciliation (§6, carried), Project 1
  (§7), iPad app (§12), and debug-core track (§13) all carry
  forward. What V6 got overtaken by: its §8.1 close-out queue
  (the r94 question) was answered by r100; its GPU stage
  statuses (§8.2) were overtaken by the offline pipeline pieces
  landing (r101–r105); and its "next frontier" — command
  submission — turned out to be blocked one step earlier than
  anyone thought, inside the kernel, before the GPU is ever
  touched (§5.4, §8 Phase I). V6 stays in the repo for history.
- **`.ai/handoffs/MUSE-PROMPT.md`** (pushed by Claude
  2026-12-09, commit `27d2049c`, with the r107 result in
  `d17758f0`). Muse executed it on 2026-12-09/10; its step 0
  ("find what MTLCreateSystemDefaultDevice waits on") is
  answered in full (§5.4), and its steps a–c are §8 Phases
  II–IV here, expanded to small steps. Its rules are §4's;
  where its "push to main often" instruction differs from the
  user's rule for Muse's side, §4 rule 11 states both sides'
  cadences and wins.
- **`.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md`** (Claude's
  session handoff). Its CURRENT STATE section was updated
  locally by Muse with the r108–r115 results (unpushed —
  Muse's side does not push without the user's word, §4
  rule 11), so the copy on Muse's side is newer than the copy
  on `main`. Its workstreams are folded in: SMP (§10.2), GPU
  rendering (§8), speed (§10), SpringBoard userland (§8
  Phases V–VIII). Do not work from that file after reading
  this; it stays in the repo for history, and its CURRENT
  STATE section should be brought back in sync with §5/§8 of
  this file when you next touch it (§8 Phase I, step I.0).
- HANDOFF-V5.md, HANDOFF-V4.md, HANDOFF-V3.md, HANDOFF-V2.md,
  HANDOFF.md (repo history only; V5's appendices hold the
  pre-2026-12-09 commit list and the canonical f-timeline).

Where this file and a log disagree, **the log wins**. Where
the two logs disagree with each other, that is a reconciliation
item (§6), not a licence to pick the convenient one.

Your mission, in order — do not reorder, do not skip ahead:

- **The step list to SpringBoard (§8) is the critical path.**
  Phase I (the inflate stall) blocks everything after it:
  until `gputest` gets past `MTLCreateSystemDefaultDevice`,
  no GPU job is ever submitted, so job completion (Phase II),
  real command buffers through the rasterizer (Phase III),
  display output (Phase IV), backboardd (Phase VI), and
  SpringBoard (Phase VII) are all queued behind one kernel
  decompression that never finishes. Daemon bring-up
  (Phase V) can run in parallel with Phases I–IV — it does not
  need the GPU until backboardd — and the user has explicitly
  asked for that parallelisation when usage allows.
- **Phase 0 — reconcile the two development lines** (§6).
  Still owed from V5/V6, unchanged in substance. Nothing
  counts as "the merged tree's" result until Phase 0's exam
  (§6 step R6) passes on the merged tree. The repo line's own
  continued work (§8) does not wait for Phase 0 — the user's
  directives are live — but Phase 0 is owed and its steps are
  listed with the same granularity as everything else.
- **Project 1, finished** (§7): the SEP/keybag path re-proven
  on the merged tree, the shell's open items closed, the
  Procursus toolset landed, SSH proven, networking proven in
  both toggle states.
- **Speed** (§10) and **browser support** (§11) are standing
  requirements on everything above, not afterthoughts:
  maximise instructions per second (owner target ~500 MIPS)
  with honest measurement, and the site must run correctly
  and fast on **Safari, Firefox, and Chrome** — not just
  Chromium.
- **Project 2 — the iPad app** (§12): as V5/V6 specified,
  after the above. The experimental test UI (§12.6) remains
  TEST ONLY.

**Keep going stage to stage until the definitions of done
(§14) are met. Do not stop after a plan, a partial stage, or a
single green check.**

---

## 0. What changed since V6 (2026-12-09 evening → 2026-12-10)

Read this first if you know V6; the rest of the file is the
full state.

1. **The repo line finished the offline GPU pipeline and put a
   real Metal client in the shell (r100–r107).** r100: with
   pack timing ticksPerInsn 1 / tickDiv 16 (384M instructions
   per guest second, CHOSEN, now in the pack) and
   `GFX_MBOX=1`, the boot reaches `krnl11#` at ic 4,045,469,234
   with the real GPU firmware running, and `ioreg` from the
   shell shows **IOCoreSurfaceRoot and AGXAcceleratorG12P_B0
   registered** — V6's open question Q3 is answered (§5.6).
   r101: `gputest`, a real Metal client built into krnl11-sh
   (`shell/gpu.h`; `gputest clear` = a 64×64 clear pass).
   r102–r103: the AGX shader ISA decoder (555/555 Mesa
   reference cases) and the shader interpreter. r104: the
   shell is patched into the saved kb overlay in place
   (`tools/ksh_into_overlay.py`; the ≤50,320-byte shell limit
   and the 2-entry trust cache both come from this entry).
   r105: tiler + fragment + end-of-tile core draws its **first
   triangle offline** (`docs/agx-first-triangle.png`). Then
   the genxml state-struct unpacker and the texture sampler
   landed (`c0e16bb8`). r106: `gputest` in a forked child
   aborts in dyld. r107: `gputest` runs in-process, passes
   dyld, prints `gt: dev` — and **`MTLCreateSystemDefaultDevice`
   never returns** (3e9 instructions on Claude's host). That
   hang is the current frontier.
2. **Muse executed Claude's MUSE-PROMPT and found the hang is
   not in the GPU at all (r108–r115, local records, unpushed
   per the user's rule for Muse's side).** Device creation
   never submits anything to the GPU: during the hang the GPU
   firmware sits in WFI, the AGX register census delta is
   zero, and the mailbox counts are frozen. The AP thread is
   stuck in the **kernel**, inside an in-kernel zlib
   decompressor (decmpfs-style, 64 KiB chunks) reading a
   compressed file during device creation. The compressed
   input is **valid** (dumped from guest memory; host zlib
   decompresses it cleanly to exactly 65,536 bytes of ARM64
   code; the stream occurs exactly once in the base
   container, at offset `0x1a64f786d`). The decoder's state
   moves but at a pathologically slow/repetitive rate, and
   never finishes the file. The JS-interpreter comparison
   (r115) stalls identically — **a Wasm-core semantics
   divergence is refuted; the verdict is shared
   machine-model / kernel-caller behaviour.** Full evidence:
   §5.4; the fix path is §8 Phase I, step by step.
3. **Muse's side can now boot fast, and its overlay chain is
   proven equivalent.** The Wasm core built locally (cargo,
   324,749 B) runs at a **measured ~33 MIPS on Muse's
   throttled VM**; a boot to the shell is ~2 minutes there,
   and it reached `krnl11#` at ic **4,045,469,234 — identical
   to Claude's g8/g10** — so Muse's locally re-authored
   overlay chain is byte-equivalent in behaviour to the saved
   one. The JS interpreter on the same VM measures 0.72–0.81
   MIPS: **never boot it for a probe on a slow host** (a
   shell boot is ~67–90 minutes; it was run exactly once,
   for the r115 comparison, which is the only reason to).
   Snapshot workflow is now proven on both sides: restore
   costs 0.4 s; never re-boot from zero for a probe.
4. **Two authoring traps are now on the record** (both cost a
   boot each; both are in Appendix A's recipes so they never
   cost another): (a) `author_volumes.py` places the
   personalized SEP image into Preboot **only if
   `rootfs/sep/sep-firmware.img4` already exists** — author it
   with `tools/author_sepimg4.py` first, or the boot panics
   in data-protection (r109); (b) a fresh overlay whose
   launchd job-cache CDHash is missing from `krnl11.tc` never
   starts the shell (r104 correction) — the trust cache
   carries **two** entries (shell + launchd cache), always.
5. **One more commit landed on `main` after the r107 result:**
   `9053c030` (2026-12-10 13:00 UTC), a merged PR (#8) adding
   `docs/phone.html` — a large phone display page mirroring
   the live screen — plus a small `docs/index.html` change.
   Website surface, not emulator core; §8 Phase IV's display
   work should know it exists (it is a second consumer of the
   disp0 scanout path).
6. **What did NOT change:** the user's four directives; the
   no-faking rule in all its forms (activation never faked,
   frames only from the GPU pipeline, decompression progress
   never faked either — §8 Phase I); Phase 0 still owed; the
   microPPL report still open (§5.6 Q1 — read the updated
   note there before citing the recent clean boots either
   way); Muse's Programs section still built, verified, and
   **not pushed**, awaiting the user's word (§5.4); Muse's
   side still does not push without the user's explicit
   say-so for that push (§4 rule 11).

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
  core; §10 is its story. **Engine asymmetries that now
  matter (r115):** `emu.js` has NO second CPU context
  (`build/coproc.js:96`), so a JS-core boot runs without the
  GPU firmware coprocessor regardless of `GFX_MBOX=1`, and it
  has no `setTickDiv`, so its timer ticks 16× faster per
  instruction than the pack's tpi1/tpd16. Any cross-core
  comparison must record both asymmetries before the run.
- A GPU coprocessor context (`build/coproc.js` + `build/agx_hw.js`)
  runs Apple's real AGX firmware on a second emulated CPU sharing
  RAM with the AP. §8 is its story. The offline rendering
  pipeline pieces live beside it: `build/agx_isa.js` (shader
  decoder/encoder), `build/agx_usc.js` (shader interpreter),
  `build/agx_raster.js` (tiler/fragment/end-of-tile),
  `build/agx_genxml.js` (state-struct unpacker),
  `build/agx_tex.js` (texture sampler) — all tested offline,
  none yet fed a real iOS command buffer (§8 Phase III).
- A native Swift port exists for the iPad app (`native/`, and on
  the canonical side `~/workspace/fakedevice-native/` — deleted
  2026-12-09 at the user's order; the unique staging files are
  preserved on Muse's side, §12.1). It syncs in Project 2 — do
  not work on it during the missions above except to keep notes
  of core changes it will need.
- Deliverables are the **website** (GitHub Pages, `docs/` —
  including `docs/phone.html`, the large phone display page
  added 2026-12-10) and the **iPad app** (§12). Mac builds were
  scrapped as products; do not revive them.
- Roadmap: `~/workspace/xnu-browser/ROADMAP.md` (Stages 0–7).
  Project 1 completes Stage 4; §8 Phases V–VIII are Stage 5
  (SpringBoard), brought into scope by the user on 2026-12-09;
  §12 is Stage 6 plus the shell surface.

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
  and **rNN** for the 2026-12-07 onward sessions). On `main` it
  records through **r107** (the gputest in-process result).
  **Entries r108–r115 exist only in Muse's local copy of the
  repo** (the MUSE-PROMPT execution: the inflate-stall
  diagnosis and the interpreter comparison — §5.4). They are
  written in the same format, hypothesis before run, and are
  the primary evidence for the current blocker. When they are
  pushed (the user's word governs Muse-side pushes, §4
  rule 11), they land as-is; until then, this file's §5.4 and
  §8 Phase I carry their substance, and the next merged-log
  entry is **r116**. Note the r94 correction on the record:
  the first r94 "result" was invalid (the runner did not set
  `CORE=wasm`, so it ran emu.js, which has no coprocessor and
  no tickDiv); r100 is the entry that actually closed the
  mapper-wait question, at tickDiv 16.
- **Muse's working records** (on Muse's side, ask via the user
  if you need them): `START-2026-12-09.md` (the microPPL
  static analysis, §5.6 Q1), `RUN-2026-12-09.md` (the asset
  rebuild; recipes in Appendix A), `RUN2-2026-12-09.md` (the
  MUSE-PROMPT round: shell build, r109 fix, the probe),
  `RUN3-2026-12-10.md` (the r114/r115 comparison: converter
  failure, JS boot, verdict).
- **Claude's session handoff**
  `.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md` — the copy on
  `main` ends at the r107 state; Muse's local copy carries
  the r108–r115 CURRENT STATE update. `.ai/handoffs/MUSE-PROMPT.md`
  is the prompt Muse executed; its steps a–c are §8
  Phases II–IV.
- **The translator pack** exists in copies that must agree:
  canonical side — `build/`, `site/`, and the app staging copy,
  guarded by its `packcheck`; repo side — build JSON, docs JSON,
  and the `BUILTIN_PACK` line in `build/boot.js`, guarded by
  `build/packcheck.mjs`. Reconciliation (§6) leaves ONE pack
  format and ONE check that covers every copy. Current pack
  timing: **ticksPerInsn 1, tickDiv 16** (CHOSEN, r100; Muse
  verified it is in the pack — no pack edit was needed for
  the r108 boot). `gfxCoproc.realMailbox` is still opt-in via
  `GFX_MBOX=1`; the defaults flip V6 §8.1 contemplated has NOT
  happened and now waits on §8 Phase I (a default boot that
  hangs in device creation is not a default to ship).
- `~/workspace/xnu-browser/build/devicetree-n104ap.bin` — the
  real N104AP device tree the ADT is mirrored from (also
  extracted on the repo side; r1). Mirror nodes VERBATIM (the
  mkmirror tool); never hand-invent ADT properties.
- `build/AGX-HW.md` — the AGX G12P hardware model status and the
  S0–S7 rendering plan. §8 follows it; its stage statuses are
  updated in §8's phase headers, and the file itself should be
  brought current as stages land (its S3–S6 text predates the
  offline pieces).
- **HANDOFF-DEBUG-CORE.md** (repo root) — the website's
  debug-API spec; the supporting track in §13 is built from it.
- Lane reports (finished, read-only reference):
  `~/workspace/xnu-browser/rootfs/ROOTFS-PREP.md` (rootfs),
  `~/workspace/xnu-browser/sep/SEP-PREP.md` (SEP),
  `~/workspace/xnu-browser/build/USERSPACE-TRIAGE.md` (the
  412-daemon census: 22 must-run / 201 likely / 51 needs-model /
  138 exception; 8 hard SEP-gated, incl. keybagd — §8 Phase V
  works from this list),
  `~/workspace/xnu-browser/build/DRIVERS-RESEARCH.md`
  (real-hardware driver references),
  `~/workspace/xnu-browser/build/F42-ANALYSIS.md`, and the
  deep-research report on SEP key extraction
  (`~/workspace/research_notes/a13-sep-uid-gid-key-extraction-20261205-0617/report.md`).
- `shell/README.md` — krnl11-sh's design, placement recipe, and
  status (boots to `krnl11#`, real tools run, r60; open items
  §5.6 Q6). `shell/gpu.h` — the gputest builtin (r101/r107).
- This file. The goal file on Muse's side
  (`~/workspace/goals/fakedevice-xnu-kernel-in-a-browser-tab/GOAL.md`)
  carries the standing summary.

**Pin state, stated plainly:** GitHub `main` head at this
writing is **`9053c03002355eff05b7455cc4f2d53bac185879`**
(2026-12-10 13:00 UTC, the phone-display PR merge; verified
via the API while writing this file). Muse's local copy of
the repo (`~/workspace/fakedevice-repo`) is at `d17758f0`
(the r107 result) **plus Muse's unpushed r108–r115 records**
(STAGE5-LOG entries, the handoff CURRENT STATE update, probe
scripts under `runs/`, snapshots, and the rebuilt shell/
overlay/trust-cache artifacts of §3). The only delta between
Muse's copy and `main` on tracked files is the phone-display
commit (website only) in one direction and the r108–r115
records in the other. When you read Muse-side records, that
is the pin they were written against.

---

## 3. Assets — facts, hashes, handling, and the reproducible rebuild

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
- **Rootfs — standing asset, verified.** The whole-disk image
  (`~/workspace/xnu-browser/rootfs/rootfs-18H17.img`,
  8,483,792,384 B, SHA-256
  `293bbcc9250f69e8f52f59d7b28a26ea24a5e3ca7dddb54c0b5415c6e39d1a9f`)
  was re-extracted from Apple's iOS 14.8 (18H17) iPhone12,1 IPSW
  on 2026-12-09 (entry `018-61920-016.dmg`, UDIF, keyless
  LZFSE; extractor in `~/workspace/xnu-browser/rootfs/work/`)
  and **SHA-256 verified EXACT against the recorded original**.
  Do not delete it in any cleanup.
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
  - **The V5 rootfs discrepancy is arithmetically solved:**
    the repo line's r1 extraction was 8,483,758,080 B —
    **exactly the carve's byte count** (8,483,792,384 −
    8,483,758,080 = 34,304 = 17,408 bytes of GPT head + 16,896
    bytes of tail). The two lines were never looking at
    different filesystems: one kept the whole disk, the other
    kept the container partition. §6 step R3 still owes the
    formal verdict and the merged tree's single authoritative
    base, but it starts from this arithmetic, not a mystery.
  - The image is pristine — NEVER open it writable; all writes
    go through the emulator's copy-on-write overlay. Re-verify
    the SHA after any boot series you report on.
  - The COW overlay and authored-volume state from the
    canonical line survive in `~/workspace/xnu-browser/build/`
    (the f-seed lineage f559 → f569 and the overlay artifacts).
    An overlay is only meaningful against its pristine base.
  - `rootfs/sysrecs.pkl` (authoring-side dump of System-volume
    file extents) is **incomplete evidence**: the inflate
    stall's compressed chunk lives at container block
    `0x1a64f78`, which is covered by NO System extent in that
    dump, and the extent parse itself was validated against
    the dyld cache (the parse is correct; the block is
    genuinely absent — possibly a snapshot-tree extent).
    §8 Phase I identifies the file by a live-tree walk, not
    by this dump.
- **Repo-side authored state (Appendix A reproduces it;
  cross-checked 2026-12-09 and again 2026-12-09/10):**
  `rootfs/volumes-ksh.overlay` (1,617 blocks) and
  `rootfs/volumes-kb.overlay` (1,618 blocks) authored from the
  carved image with the repo's own tools; effaceable ns6
  (BAG1/Dkey/EMF!/DONE, gen 1) minted into both, sharing
  `runs/bag1.key`; `runs/systembag.kb` (SEP-model format)
  placed in the kb overlay only; the launchd-cache CDHash
  `f58dffb1c9fb34458172993315c4589c8f097207` is **identical for
  both overlays** (it derives from stock files only — Muse
  recomputed it from base image + kb overlay on 2026-12-09
  and it matched; do not trust it from this note, recompute);
  packcheck: **3 copies identical**.
  - **`rootfs/volumes-kb.overlay` on Claude's side is a SAVED
    overlay** (`makeCowDisk.saveOverlay` after a boot, past
    the first-boot launchd tasks) — r104 established that
    fresh `author_volumes` output stalls after "Early boot
    complete" in the g9/gA configuration, and the r104
    correction pinned the actual cause: the launchd-cache
    CDHash missing from the trust cache. Both facts bind:
    patch new shells into a copy of the saved kb overlay
    (`tools/ksh_into_overlay.py` swaps both shell copies —
    System `/usr/libexec/ksh` at lba 0x40be, Data copy at
    0x40cc, 13 blocks each, same blocks and inode size), and
    never ship a trust cache without the launchd-cache entry.
  - **`rootfs/volumes-kbgpu.overlay`** = kb overlay + the
    current gputest shell swapped in (r104 recipe; Muse
    re-authored it 2026-12-09: shell 49,968 B, cdhash
    `25d384f3fad2fddfe939cb6c4cf653a9ee0326a7`, swapped at
    lba 0x40be + 0x40cc, old shell matched `f45cc0d`'s
    50,320 B padded binary at both copies). This is the
    overlay every §8 probe boots.
  - **`rootfs/sep/sep-firmware.img4` must exist before
    authoring** (r109): `author_volumes.py` places the
    personalized SEP image into Preboot only if that file is
    present (`tools/author_sepimg4.py` output; Muse's is
    8,161,067 B). Without it the boot panics in
    data-protection: `init_data_protection` cannot open
    `/private/preboot/<BMH>/usr/standalone/firmware/sep-firmware.img4`
    (errno 2), "rejecting zero-byte firmware". It is an
    authoring omission, not a keybag problem — effaceable
    INIT and Gigalocker init complete either way. Appendix A
    sequences it first.
  - **The shell binary is size-capped:** ≤ **50,320 bytes**
    (`tools/ksh_into_overlay.py` swaps same-size blocks).
    `shell/build.sh` achieves it with -Oz, no unwind tables,
    `-no_data_const`, stripped symbols, and gputest calling
    dlopen/dlsym through the GOT (no lazy-bind segment):
    current build **49,968 B**, zero-padded to the slot.
    Every shell change re-checks the size before it is
    swapped in; a shell that grows past the cap does not fit
    the overlay and the swap must refuse, not truncate.
  - **`shell/out/krnl11.tc` carries exactly 2 entries:** the
    current shell's CDHash + the launchd job-cache CDHash
    (`f58dffb1…`). `shell/build.sh` adds
    `--cdhash=runs/launchd-cache.cdhash` when present. A
    1-entry cache is the r104 boot failure; check the entry
    count after every rebuild.
  - **System-volume directory leaves are full** (r101): a
    standalone binary cannot be added to the System volume —
    `sys_insert` does not split b-tree leaves. New guest code
    goes in as a shell builtin (gputest's route), replaces an
    unused file in place (same blocks), or waits for the
    inserter to learn leaf splits. This constrains kinfo's
    placement too (§5.6 Q2).
- **Snapshots (git-ignored, per-environment, never pushed):**
  Claude's side: `runs/ckpt/g8.shell.snap` (r100 shell),
  `g10.shell.snap` (gputest shell), `g11.shell.snap` (r107
  in-process gputest). Muse's side: `runs/ckpt/m13.shell.snap`
  (216 MB; shell at ic 4,045,469,234 on the kbgpu overlay)
  and `runs/ckpt/js1.shell.snap` (JS-core shell, ic
  3,275,000,000). **Snapshots do not transfer between cores:**
  emu.js cannot restore a Wasm snapshot (format mismatch,
  `build/emu.js:2474`), and a built converter failed
  verification — PAC/JOP state does not transfer (converted
  state panics in emu.js within 2e6 instructions: "JOP Hash
  Mismatch Detected"; `gxfBank` and `cntvDeadline` also have
  no Wasm export). Do not rebuild the converter; boot the
  core you need. Regenerate a shell snapshot with
  `GFX_MBOX=1 node tools/checkpoints.cjs runs/ckpt/<name> 2e8 6e9`
  plus OVERLAY/EXTRA_TC env (Claude's host ~1 h; Muse's VM
  ~2 min at 33 MIPS — host rates in §10.1).
- **The Wasm core binary is a local build:** Muse's side had
  to build it (`cargo build --release --target
  wasm32-unknown-unknown`, 324,749 B, ~8 s) before the r108
  boot. If `CORE=wasm` fails to load in a fresh checkout,
  build it; do not fall back to the JS interpreter for a
  probe and call it the same test.
- **GPU firmware:** `runs/agx/armfw_g12p.bin` — **776,480 B**,
  the unwrapped payload of the IPSW entry
  `Firmware/agx/armfw_g12p.im4p` (776,505 B). `rkosftab` at
  +0x20, entry b000 = Mach-O `0xfeedfacf` — exactly what
  `coproc.js` parses. **It is NOT a rootfs file** (no armfw /
  g12p name exists among the System volume's ~328k directory
  records). Git-ignored, local only. Without it `coproc.js`
  silently skips the coprocessor and a "GPU run" tests
  nothing — verify the boot log line `gfx coproc: firmware
  armfw_g12p.bin loaded` before trusting any GPU result.
  `mkdir -p runs/agx` first; the runners do not create it.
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
  own module beside it (§7.2). Our module (`shell/out/krnl11.tc`)
  carries the shell CDHash + the launchd-cache CDHash;
  `programs/kinfo`'s CDHash joins it per §5.6 Q2.
- Repo-side extracted userspace (local only, git-ignored):
  `rootfs/dsc/` (the dyld shared cache, ~2.2 GB) and
  `rootfs/bin/` (extracted `seputil`, `launchd`) — the
  disassembly references for the SEP/keybag work, and for
  §8 Phase I's caller identification.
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
   to §8: activation is never faked (Phase V), a rendered frame
   is real only if the GPU pipeline produced it (Phases
   II–IV), and decompression progress is never faked to get
   past the inflate stall (Phase I) — the environment answer
   the kernel caller waits on is modelled, or the stall stands
   as a reported blocker.**
   **Labelled exception (owner, 2026-12-12):** the GPU shortcut
   (build/agx_shortcut.js, r133) finishes queued GPU jobs in the
   emulator without running them. It is NOT GPU-drawn, is a page
   checkbox (on by default), and must be removed once the command
   processor is real. Never present its output as rendering.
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
   (`build/STAGE5-LOG.md`, rNN entries; next entry **r116**).
   An instruction counter climbing is NOT progress — sample
   the PC, read the queues, prove what the CPU is actually
   doing (the r110–r113 sequence is the worked example:
   histogram, paired idle-vs-hang histogram, breakpoint,
   state-diff — each step's hypothesis logged before its
   run). Do not single-step windows where it perturbs
   interrupt delivery. Run boots in the background; budget
   them by measured MIPS on the host you are on (§10.1), and
   use snapshots: restore costs 0.4 s, never re-boot from
   zero for a probe.
5. **When two lines of evidence disagree, STOP and reconcile
   before building on either.** The two logs in §2 disagree in
   places. A disagreement is a frontier, not an inconvenience.
6. **Gates:** during a fix loop run only the suites covering
   what changed; run the FULL gate suite ONCE per milestone on
   the final state (canonical suite: test_emu, simd, single,
   keytest, adtcheck, packcheck, test_jit — the f561 close had
   all green incl. test_jit 55,715 cases / 0 mismatches; repo
   suite adds test_wasm, test_wasm_progs, test_smc, wasm_diff,
   the 100M lockstep, and the AGX offline tests
   `tools/agx_isa_test.cjs`, `tools/agx_usc_test.cjs`,
   `tools/agx_raster_test.cjs` — the r35 close had all green).
   State in your report which suites ran.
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
   binaries. `gputest` is a builtin because the System
   volume's directory leaves are full, §3 — it dlopens the
   real Metal framework; it is a test client, not a
   replacement command.)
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
    staged Programs section (§5.4) and the r108–r115 records
    wait for that word. Your line's cadence is the one the user
    has set with you (work on `claude/*` branches; every commit
    also pushed to `main` per his instruction to you; keep the
    session handoff's CURRENT STATE updated every time, per
    your own MUSE-PROMPT). **Running this repo's own code is
    always fine** (user, 2026-12-09, standing permission —
    granted after a safety check paused Muse's boot runs for
    want of it). Never commit Apple binaries; `runs/` and
    `rootfs/` are git-ignored, including
    `runs/agx/armfw_g12p.*`; check `git ls-files` before
    committing.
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
13. **Boot-configuration discipline (new in V7, from r104/
    r109/r115):** every boot you report names its full
    configuration — overlay, EXTRA_TC (and its entry count),
    core (Wasm vs emu.js), `GFX_MBOX`, pack timing — because
    three of the last eight frontiers were configuration, not
    code. A result without its configuration is not evidence.
    Probes run from snapshots; the snapshot's icount and
    configuration are part of the result.

---

## 5. Where the project stands — proven state (2026-12-10)

Everything below is artifact-backed in one of the two logs or in
Muse's records. Frontier numbers are log entries: **fNNN** =
canonical local log, **rNN / H-\*** = repo log (r108–r115 are
Muse's local entries, §2).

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
- **The wall both lines hit, and how it fell:** launchd stalled
  in **MKB_INIT** (MobileKeyBag initialization); f567 proved to
  4.34B instructions that there is NO timeout and NO no-SEP
  fallback — the SEP is a hard dependency. The repo line went
  through the wall by authoring the system keybag the restore
  way and answering the keystore (§5.3); the canonical line's
  question (why its AP never releases the SEP CPU) is still
  open and is §6 step A1 / §7.1 step A1. The shell boots on
  the repo line (r60) and, since r100, boots with the real GPU
  firmware running and the accelerator registered (§5.3).

### 5.2 The canonical local line (Muse's tree; NOT in the repo)

Tree: `~/workspace/xnu-browser/build/`. Log: the f-series. This
line was never pushed during the SEP/shell phase — the repo's
code state predates it (SESSION STOP checkpoint, §(3) of the
log's final entry, lists the uncommitted files). Nothing on
this line has moved since V6; it is carried whole because
Phase 0 (§6) still owes its reconciliation.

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

**The single next step (still queued on this line; it is §7.1
step A1):** find what startProcessor waits on before CPU
release. Prime suspect: the nub's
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
  krnl11-sh (§5.3) — and the repo shell is the one that boots,
  runs real tools, and now hosts gputest. They are different
  code. Phase 0 step R7 (§6) settles which one the merged tree
  carries — by the acceptance transcripts, not by seniority —
  but the repo shell starts that comparison with a running
  system behind it and the canonical shell starts it
  host-verified only. Record that asymmetry honestly in the
  R7 verdict.**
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
  panics. And authoring the file is a precondition, not a
  detail — r109, §3.)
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
  and Muse's rebuilds reproduced the whole chain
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
  the website's default engine (commit `4e617751`). On Muse's
  throttled VM it measures ~33 MIPS against the JS
  interpreter's 0.72–0.81 (§10.1) — which is why every probe
  boots the Wasm core. (Page rates are 2026-12-08
  headless-Chromium numbers; §10.1 has the current host numbers
  and §11 the per-browser requirement.)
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
  `blxref.py`, `apfs_cat.py` (decmpfs-aware — §8 Phase I needs
  it), `author_volumes.py`, `author_sepimg4.py`,
  `udif_extract.py`, `ipsw_entry.py`; later: `wbp.cjs`
  (breakpoint boots; `DUMP=`, `BT=1`), `gfx_run.cjs` (GPU
  firmware alone), `ksh_boot.cjs`, `r94_boot.cjs`,
  `checkpoints.cjs` (snapshot every N instructions),
  `rbp.cjs` (restore + breakpoint, one PC at a time),
  `snaptest.cjs`, `ksh_into_overlay.py`. Probe pitfalls from
  his log, carried forward: read guest memory in probes with
  `peekQuiet`, never `readMem` (a readMem on an unmapped page
  traps the machine); breakpoints on mid-block PCs can miss
  under the JIT (use JIT=0 or block starts); breakpoints at
  pure return sites look unreliable (prefer branch targets);
  never resume from a post-panic snapshot.

**The display path (2026-12-09/10):** real framebuffer
handover — the kernel's video console renders on the site's
live Screen panel (commit `9859e78f`); the real disp0 path
mirrored, AppleCLCD through power-on (`c0c30692`);
IOMobileFramebuffer gets a video clock and starts (iBoot-filled
arm-io clock table, CHOSEN, `06580a3f`); r73's display-clock
findings in the log. 2026-12-10: `docs/phone.html`, a large
phone display page mirroring the live screen (PR #8,
`9053c030`). This is the scanout end of §8: the framebuffer the
compositor will swap into already reaches two page surfaces.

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

**The GPU coprocessor and AGX (r79–r100):**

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
  Structural cause: guest time runs ~1000× faster per
  instruction than on a 6-core A13, and only one CPU is
  emulated. SMP (§10.2) is the structural fix; tickDiv is the
  calibrated workaround.
- r94: fractional timer rate — the counter advances tpi/tpd
  ticks per instruction (`pack.timing.tickDiv`, env TPI/TPD).
  **Correction on the record:** the first r94 result was
  invalid (the runner did not set `CORE=wasm`; emu.js has no
  coprocessor and no tickDiv), and with the Wasm core at
  TPD=4 the mapper still timed out (panic at 9.35e8) — WFI
  idle-skip jumps guest time straight to the 20 s deadline
  whatever the rate. V6's "r94 full run reached the prompt"
  summary is superseded by r100 below; do not cite r94 as the
  closing evidence.
- **r100: the mapper wait closed.** Pack timing ticksPerInsn 1 /
  tickDiv 16 (384M instructions per guest second, CHOSEN,
  noted in the pack) + `GFX_MBOX=1`: no waitForAccelerator
  panic; RTBuddy(GFX) resumes; root mounts; launchd finishes
  early boot; **shell at ic 4,045,469,234 with the real GPU
  firmware running**. From that shell, `ioreg -r -d 1 -c
  IOSurfaceRoot` / `-c IOGPU` / `-n sgx`: **IOCoreSurfaceRoot
  and AGXAcceleratorG12P_B0 are registered**
  (sgx@4000000 → AGXAcceleratorG12P_B0). The kernel graphics
  stack is up on the real GPU firmware. Snapshot:
  `runs/ckpt/g8.shell.snap`. (r98/r99's "handoff clobbered"
  was a script bug — STAGE5-LOG r99 CORRECTION; ignore it.)

**The offline GPU pipeline + the Metal client (r101–r107):**

- r101: `gputest` — a real Metal client as a krnl11-sh builtin
  (`shell/gpu.h`, Darwin only): dlopens libobjc and Metal, then
  MTLCreateSystemDefaultDevice → newCommandQueue →
  commandBuffer → commit → waitUntilCompleted; `gputest clear`
  adds a 64×64 clear render pass. A standalone binary could not
  be added: every System directory b-tree leaf is full and
  `sys_insert` does not split leaves (§3). Hypothesis logged:
  device + queue created, commit reaches the firmware as a
  submission and hangs in waitUntilCompleted because the
  hardware model never completes work. **That hypothesis is
  still untested — device creation itself hangs first (§5.4).**
- r102: `build/agx_isa.js` — AGX shader ISA decoder from Mesa's
  AGX2.xml (MIT, copied to `build/agx/` with its README, read
  as data; no Mesa code is run). `tools/agx_isa_test.cjs`:
  **555/555** Mesa disassembler cases match name and length;
  spot-checked operands match. G12 vs G13 encoding differences
  unverified until real device shaders are captured.
- r103: `build/agx_usc.js` — shader interpreter, one 32-lane
  SIMD group over agx_isa decodes: integer/float ALU, bit ops,
  shifts, bitfield extract/insert, conversions, icsel/fcsel,
  the r0l nesting-counter control flow (if/else/while/pop_exec,
  jmp_none/any; semantics from Mesa agx_opt_empty_else.c),
  device load/store, caller hooks for iter/ldcf (varyings) and
  ld_tile/st_tile (tile buffer). Unmodelled opcodes throw
  `AgxUnimplemented` with the name. `tools/agx_usc_test.cjs`
  covers iadd/fmul/ffma with uniforms and live-lane masking on
  Mesa encodings. **Missing: texture sampling (smpf/smpi),
  atomics, G12 encoding check, memory index scaling, while_*
  edge cases.**
- r104: fresh overlays never reach the shell — patch the shell
  into the saved kb overlay instead (§3: `ksh_into_overlay.py`,
  ≤50,320 B, -Oz build at 49,968 B). **r104 correction:** the
  g10 panic "boot task failure: launchd_cache_loader -
  SIGABRT" was the authored launchd job cache's CDHash missing
  from the rebuilt trust cache — that, not first-boot tasks,
  is why g9/gA never started the shell. `shell/build.sh` now
  adds `--cdhash=runs/launchd-cache.cdhash` when present
  (2 entries). Full fresh-overlay recipe: author_volumes.py →
  author_effaceable.py → author_launchd_cache.cjs → build.sh
  (Appendix A, with the r109 sepimg4 precondition in front).
- r105: `build/agx_raster.js` — bins triangles into 32×32
  tiles, rasterizes with edge functions (top-left rule), runs
  the fragment shader on agx_usc per 32-pixel row (live mask =
  coverage), iter/ldcf read cf plane equations, st_tile/ld_tile
  use the tile buffer, end-of-tile stores RGBA8/BGRA8.
  `agx_isa.js` gained `encode()` (inverse of decode) to build
  test shaders. `tools/agx_raster_test.cjs` draws one triangle
  with a real AGX shader (iter 4×f16 → st_tile u8norm): clear
  outside, vertex colours at corners, mixed centroid — all ok.
  Image: `docs/agx-first-triangle.png`. **This is the hardware
  model drawing from a hand-built draw, NOT yet from an iOS
  command buffer: the VDM/PDM front end still needs captured
  G12 command streams.**
- End of that session (`c0e16bb8`): `build/agx_genxml.js`
  unpacks Mesa cmdbuf.xml structs (`build/agx/cmdbuf.xml`,
  MIT); `build/agx_tex.js` samples Texture descriptors
  (linear/twiddled, nearest/bilinear; tested on an 8×8 twiddled
  image). **smpf/smpi are NOT yet wired into agx_usc.js** — the
  named missing piece is a `sample` hook like `tile`/`varyings`
  (§8 Phase III, step III.2).
- r106: first `gputest` run (g10 shell): the forked child
  aborts in dyld ("dyld: Assertion failed", exit 134) before
  any Metal call prints. Cause: dlopen from a binary linked
  -nostdlib with no libSystem initialisation.
- r107: `gputest` runs **in-process** (shell_builtins), not in
  a forked child. Result (g11 shell): passes dyld, prints
  `gt: dev`, no assertion — r106 was the fork-without-exec.
  **`MTLCreateSystemDefaultDevice` does not return after 3e9
  more instructions.** Claude's prompt to Muse
  (`.ai/handoffs/MUSE-PROMPT.md`, `27d2049c`; result
  `d17758f0`) assigned exactly this question. §5.4 is the
  answer.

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

### 5.4 Muse's work (the user's side; what is and isn't in the repo)

**Carried from V6 (still the record):**

- **Website debug redesign — DELIVERED and live (2026-12-08).**
  Two page-side commits on `main`, both with the embedded core
  script **byte-identical** before/after: `ef9f875d` (the debug
  console: live registers + system registers, CPU / RAM /
  storage panels, per-IOP mailbox panel, instruction trace with
  mini-disassembler, breakpoints with hit counts, memory
  inspector, exception/interrupt log, ADT viewer, boot
  timeline, problems watch, snapshot save/load, debug-log
  export — Claude's earlier site features preserved and
  exercised) and `1841daa8` (placeholder panels for debug state
  the cores do not yet keep: blank, labelled `WAITING ON CORE`,
  each **feature-detecting the exact API in
  HANDOFF-DEBUG-CORE.md**; the moment a core provides the API,
  the panel fills in live with no page change; plus watchpoint
  hits in the trace tab and a CORE DEBUG API presence list in
  the debug-log export). Verification: `build/verify_site.mjs`
  36/36 at the redesign's close. §13 is the core side of this.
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
  Programs section below is the general mechanism. Note the
  §3 leaf-full constraint on placing it.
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
  cleanly onto Claude's newer core when he pushed mid-work;
  the in-page CDHash computation for kinfo produces exactly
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
  lands it will arrive as those three files.** (The
  phone-display commit `9053c030` touched `docs/index.html`
  after staging; the staged page will need one more clean
  rebase check before it lands — flagged here so nobody is
  surprised.)
- **FakeDevice NX — delivered, then STOPPED by the user
  (2026-12-08).** A separate repo (`a-user-of-python/fakedevice-nx`)
  where only the ARM64 CPU core crossed into Wasm (C,
  freestanding, clang → wasm32); the page shell, IPSW/kernelcache
  extraction, pack loading and device models stayed JavaScript.
  Benchmarks (median of 3, fixed 50M-instruction milestone):
  JS interpreter ~1.05 MIPS, JS JIT ~2.02, NX Wasm interpreter
  ~14.23, NX Wasm JIT ~13.27 (the JIT did not beat the Wasm
  interpreter) — all on Muse's throttled VM (§10.1). The user
  ordered all Muse-side Wasm work stopped; the repo and site
  stay as delivered. **This stop does not extend to the
  repo-line Wasm core or page JIT** — different code, Claude's
  line, §10.
- **The 2026-12-09 asset rebuild** (record:
  `RUN-2026-12-09.md`; recipes Appendix A): rootfs re-extracted
  + SHA-verified (§3); repo assets staged (kernelcache
  SHA-verified; SEP release image copied); both overlays
  authored; systembag placed; trust cache rebuilt
  **byte-identical** to the shipped one; GPU firmware extracted
  from the IPSW (§3). The boot runs that day produced no
  verdicts (Run A stopped by the user at ~260M instructions on
  the JS interpreter; Run B never ran on Muse's side) — do not
  cite them as evidence for or against anything except the
  asset recipes. The two rounds below supersede them as
  Muse's boot evidence.
- **The 2026-12-04 history rewrite** (from V5, still the
  record): 102 commits preserved, 79 re-stamped to the user's
  GitHub account identity, Claude's 23 commits untouched, tip
  tree identical. Backup + old→new SHA map live on Muse's
  side. Verify pushes by TREE, never by commit SHA alone.
- **HANDOFF-V5 and HANDOFF-V6** are Muse-side deliveries; V6
  was pushed to `main` at the user's explicit order on
  2026-12-09 (main `e53a795f` → `b81e81f3`, fetched back
  byte-identical). V7 is written the same way; the user's word
  governs any push of it.

**Since V6 — round 1: executing MUSE-PROMPT (2026-12-09
evening; record `RUN2-2026-12-09.md`; log r108–r114, local):**

Setup, all verified: local copy refreshed to `d17758f0` by the
tarball route (assets intact); pack timing confirmed already
ticksPerInsn 1 / tickDiv 16 (no pack edit needed); r108
hypothesis + prediction logged BEFORE the probe (the wait is a
firmware round trip; census will show one SGX register polled);
shell built **49,968 B** (≤50,320), cdhash
`25d384f3fad2fddfe939cb6c4cf653a9ee0326a7`; `krnl11.tc` rebuilt
with **2 entries** (shell + launchd-cache `f58dffb1…`, the
latter **recomputed** from base image + kb overlay via
`author_launchd_cache.cjs` and matched, not trusted from the
note); `volumes-kbgpu.overlay` authored by swapping the shell
into the kb overlay at lba 0x40be + 0x40cc (old shell matched
`f45cc0d`'s padded binary at both copies). The Wasm core was
built locally first (cargo, 324,749 B, ~8 s); the JS
interpreter was never used for a boot in this round.

- **r109 — a real bug found and fixed on the way:** the first
  boot panicked at ic 2,075,469,234, data-protection exit(5):
  `init_data_protection` could not open
  `/private/preboot/<BMH>/usr/standalone/firmware/sep-firmware.img4`
  (errno 2) because `rootfs/sep/sep-firmware.img4` had never
  been authored locally and `author_volumes.py` only places it
  if it exists (§3). Fixed with `tools/author_sepimg4.py`
  (8,161,067 B); kb overlay re-authored
  (author_volumes → author_effaceable with the existing
  `runs/bag1.key` **reused byte-identical**, so
  `runs/systembag.kb` stayed valid → author_launchd_cache,
  cdhash still `f58dffb1…`); shell re-swapped into
  `volumes-kbgpu.overlay`. Prediction logged before the fix
  boot; data-protection passed.
- **Shell reached at ic 4,045,469,234 — identical to g8/g10.**
  Determinism check passed: Muse's locally re-authored overlay
  chain is equivalent to Claude's saved one. (A host service
  restart killed the boot at ~3e9, past the r109 panic point;
  resumed from checkpoint `m12.3000000000.snap` to
  `runs/ckpt/m13.shell.snap`, the local shell snapshot every
  probe in this round restored from.) **Wasm core rate
  measured ~33 MIPS on Muse's VM** (1.5e9 instructions in
  ~45 s); boot to shell ~2 minutes there.
- **r108 result — the hang is NOT a firmware round trip.**
  Probe from `m13.shell.snap` (restore, queue `gputest`, 6e8
  instructions): UART prints `gt: dev` and nothing after — hang
  reproduced. But the firmware side is completely quiet: gfx
  PC pinned at WFI `0xffffff8000030b50`, gfx icount +1 per 2e7
  AP instructions (wake checks only), **AGX census delta ZERO
  registers, mailbox a2i 9→9 / i2a 8→8** (no new messages).
  The AP stays runnable with idleSkip frozen; PCs sample across
  kernel and userspace (dyld-cache range). No submission ever
  reaches the firmware. r108's firmware-poll hypothesis is
  REFUTED by its own predicted signature.
- **r110/r111 — naming the AP-side wait.** First histogram: no
  tight spin; top kernel PCs are bzero (`0x…995caa0`, dc zva
  loop) and memcmp (`0x…81c1c40`, NEON loop), each <0.5% of
  samples, plus steady NVMe command traffic and one repeating
  userspace PC (`0x1de5d3144`, lr `0x1de5d3130`). The paired
  histogram (idle shell vs gputest hang, same snapshot)
  separated the signal: idle = userspace idle loops only;
  hang = **one kernel function family at
  `0x…953e50c–540` / `0x…953f5a4–5b0` taking ~14% of all
  samples**, with bzero/memcmp support and steady NVMe reads.
  Disassembly: a Huffman table builder (`953f5xx`) + a
  bitstream/FSE decoder state machine (`953e4xx`) — an
  in-kernel decompressor (LZFSE-family), entered from a kext
  via the syscall path during device creation.
- **r112 — the inner cycle.** Breakpoint at `0x…953e50c` hits
  every **exactly 26 instructions** with identical
  registers/backtrace — a tight inner cycle in the symbol
  loop.
- **r113 — the input is valid; the decode crawls.** The
  decoder's input, dumped from guest memory
  (`runs/stream.bin`), is a **valid zlib stream** (`78 5e…`):
  host Python zlib decompresses it cleanly to **exactly 65,536
  bytes of ARM64 code** (`runs/stream.out`) — one 64 KiB chunk
  of a compressed (decmpfs-style) file. The stream's byte
  pattern occurs **exactly once** in the base container, at
  offset `0x1a64f786d`. Progress test: decoder state caught
  twice, 2e8 instructions apart — the state **moves**
  (+0x20: 0x30b08→0x3b680; +0x28: 0x390→0x231d0; output
  cursor +~38.5 KB; bit-state fields all change) while the
  input cursor (+0x18) stays on the same chunk start.
  **Verdict: not a true fixed point, not corrupt input — the
  kernel inflate progresses at a pathologically
  slow/repetitive rate under emulation and never finishes the
  file** (6e8 instructions here; 3e9 on Claude's r107 host —
  so it is in the shared emulator/kernel interaction, not
  Muse's overlay). The compressed file's name is unresolved:
  its container block (`0x1a64f78`) is covered by **no**
  System-volume file extent in `rootfs/sysrecs.pkl` (the
  extent parse was validated against the dyld cache via
  `tools/apfs_cat.py` — the parse is correct; the block is
  genuinely absent from that dump, possibly a snapshot-tree
  extent).
- **r114 — the discriminating test named, blocked:** run the
  same probe under the JS interpreter to separate a Wasm-core
  semantics divergence from shared machine-model behaviour.
  Blocked because emu.js cannot restore Wasm-core snapshots
  (`build/emu.js:2474` TypeError). Needs a snapshot converter
  or a full JS boot.
- **No GPU-model fix was implemented, deliberately:** there is
  no missing GPU behaviour to model — no job is ever
  submitted. Steps a–c of Claude's handoff (job completion,
  cmdbuf dump, display) are premature until Phase I lands.
  Faking decompression progress would violate rule 2.
- Records: STAGE5-LOG r108 (+result), r109 (+result), r110,
  r111, r112, r113 (+result), r114 — local; handoff CURRENT
  STATE updated locally; probe scripts `runs/probe*.cjs`
  (local); artifacts `runs/ckpt/m13.shell.snap`,
  `runs/stream.bin` / `stream.out`, `volumes-kbgpu.overlay`,
  2-entry `krnl11.tc`.

**Since V6 — round 2: the interpreter comparison (2026-12-10;
record `RUN3-2026-12-10.md`; log r115, local):**

The user ordered the r114 test run. Two routes raced to a
JS-interpreter shell state; the full JS boot won because the
converter failed verification:

- **Converter (`runs/convert_snap.cjs`): abandoned.** Live
  extraction from the Wasm machine worked mechanically
  (139,835 nonzero DRAM pages / 546 MiB, 78 sysregs, all 80
  devices aligned by name between cores, `m13.js.snap` saved),
  but the converted state panics in emu.js within 2e6
  instructions — *"JOP Hash Mismatch Detected (PC, CPSR, or LR
  corruption)"*. PAC/JOP state does not transfer between cores
  (keys are in sysregs; signing/auth semantics differ), and
  `gxfBank`/`cntvDeadline` have no Wasm export. Deep
  divergence; do not rebuild it (§3).
- **JS boot (`runs/jsboot_probe.cjs`, detached, progress
  markers every 20M instructions, JS snapshots every 5e8):**
  engine confirmed emu.js (core selection verified in
  `build/snap.cjs:12` — `CORE=wasm` → wasm_machine.cjs, else
  emu.js; `tools/checkpoints.cjs` forces CORE=wasm, so the JS
  boot used the custom harness). Asymmetries recorded before
  the run: emu.js has no GPU firmware coprocessor
  (`build/coproc.js:96`) and no `setTickDiv` (timer 16× faster
  per instruction) — acceptable for this question because r108
  proved the firmware idle throughout the hang; the stall is
  entirely AP-side. **Shell reached: `krnl11#` at ic
  3,275,000,000** (5e6 slice boundary), boot wall 4037.7 s,
  **0.811 MIPS**, idleSkip 1,640,542,205. The icount gap vs
  Wasm's 4,045,469,234 is explained by the two asymmetries.
  The run survived on flushed progress/snapshots; a host
  restart killed only the progress-probe rerun, which
  reproduced deterministically.
- **Probe (6e8 instructions, 0.805 MIPS):** UART stops at
  `gt: dev` — identical to Wasm r108. Decoder-family PCs
  21/300 samples (7.0%, coarse 2e6 slices; Wasm histogram
  ~14%).
- **Decoder progress, r113-style catches 2.008e8 instructions
  apart** (identical x19; byte-identical rerun after the host
  restart):

  | Field | JS interpreter (r115) | Wasm (r113) |
  |---|---|---|
  | +0x20 | 0x48578 → 0x48578 (frozen) | 0x30b08 → 0x3b680 |
  | +0x28 | 0x32c → 0x32c (frozen) | 0x390 → 0x231d0 |
  | +0x18 input cursor | pinned on chunk start | pinned on chunk start |
  | Output fill | 0 → 0 nonzero qwords | output cursor +~38.5 KB |
  | Other movement | only +0x8 0x10000→0x8000, +0x38 | bit-state fields all change |

- **VERDICT (B) — shared machine-model / kernel-caller
  behaviour.** The JS interpreter stalls in the same
  in-kernel decompressor, with even less counter progress
  than the Wasm core. A Wasm-core semantics divergence
  (hypothesis A) is **refuted**. The one moving clue: decoder
  field **+0x8 halves (0x10000→0x8000)** between catches — a
  retry with a smaller chunk? — which is §8 Phase I's
  caller/wrapper investigation. No fix implemented (none
  trivially modelable without faking). Records: r115
  hypothesis/prediction logged before any run + r115 result
  with full evidence; handoff CURRENT STATE updated locally;
  artifacts `runs/ckpt/js1.shell.snap`, `runs/jsboot_probe.cjs`,
  `runs/probe_js_progress.cjs`, progress logs — all local,
  nothing pushed.

### 5.5 The divergence, stated plainly (updated from V6)

Two lines exist. Neither contains the other's work. Read this
before Phase 0:

1. **The f571–f577 SEP work and the canonical shell staging
   (§5.2) live ONLY in the canonical local tree.** The repo has
   never seen them. Conversely, **the r19–r107 SEP path, the
   keybag + repo shell, the Wasm core, GPT synthesis, the AES
   FIFO model, the display path, the PMP model, the GPU
   coprocessor, the offline GPU pipeline, gputest, and the
   diagnostic tools (§5.3) live ONLY in the repo.** The
   canonical tree has never seen them. Muse's r108–r115
   records live only in Muse's local repo copy until the user
   releases them (§4 rule 11) — a third, smaller divergence of
   exactly the same kind, closed by one push when he says so.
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
   display live, GPU firmware handshaking (r92b–r100),
   accelerator registered (r100), Metal client in the shell
   hanging in kernel decompression (r107–r115). A merged tree
   must reproduce BOTH signatures (§6 step R6) before anything
   new is built on it.
4. **The packs have diverged in format and in content** (two
   packcheck systems, §2; the repo pack carries fields the
   canonical pack lacks and vice versa — e.g. the repo's
   `idleLoop`, `sepFirmware`, `chosenEnv` ECID, `timing`
   (now tpi1/tpd16), `gfxCoproc`, `mccModel`, iBootAddedProps
   for SEP vs the canonical pack's f571-era `sepModel` /
   dart-sep windowResets lineage). One pack, one check (§6
   step R4).
5. **The rootfs base images differ in framing, not in content
   — evidence now, verdict still owed** (§3): whole disk
   8,483,792,384 B / `293bbcc9…` (canonical) vs container-only
   8,483,758,080 B / `3daf5221…` (repo r1 extraction), and the
   carve of the canonical image is exactly 8,483,758,080 B.
   R3 settles the merged tree's authoritative base with this
   arithmetic on the record.
6. **Numbering:** fNNN (canonical) and rNN/H-* (repo) are
   separate series in separate logs. The repo series stands at
   **r107 on `main`, r115 in Muse's local copy**; the merged
   line logs in the repo log continuing the r-series (**next
   entry: r116**), cross-referencing f-numbers when it touches
   canonical material. Never renumber either series. Whoever
   pushes r108–r115 (Muse, on the user's word) pushes them
   as written; whoever writes r116 first owns the number —
   check both copies before numbering a new entry.

### 5.6 Open questions register (each with its discriminating test)

- **Q1 — The microPPL panic report. STILL OPEN.** Reported
  2026-12-09 by the JIT agent, unverified by anyone: a normal
  boot (`tools/ksh_boot.cjs`, kb overlay) reaches `krnl11#`,
  then panics `UAT PPL: Invalid microPPL magic`. Suspect named
  in the report: the r91/r92 IOUAT props / GUAT
  pmap-io-ranges. The report appears in NO log; the panic
  string is real (byte-found in the canonical kernelcache at
  file offset 3628348, inside the AGX UAT PPL's `UAT PPL`
  string cluster, ~offsets 3627862–3628440). Muse's static
  analysis (`START-2026-12-09.md`) established: the r88/r91/r92
  pack data is exactly as logged and packcheck-clean; the PPL
  itself writes the magic (0x4B1D000000000002) into the
  handoff page at init and requires only handoff+17 == 0 at
  entry; the r91/r92 boots executed IOUAT init successfully
  and continued into RTBuddy; both cores back 0x91200C000 as
  ordinary sparse RAM (writes persist; no MMIO window claims
  it; no carveout/DRAM overlap). A later static lead (Claude's
  handoff, 2026-12-10): the panic string is used in
  __PPLTEXT at 0x…9979dfc; every later UAT PPL call checks
  handoff+8 == 0x4b1d000000000002 (the magic the PPL writes
  into gfx-handoff-base during IOUAT init, 0x…9979470) — so
  either init never wrote it (check init returned success) or
  something later overwrote the handoff page at 0x91200C000
  (candidates: the coproc/GPU firmware loader, or a firmware
  write through a wrong UAT mapping; first check: a
  watchpoint/breakpoint on PA 0x91200c008 writes). Ranked
  hypotheses (Muse's analysis): **H1** real panic on
  post-prompt UAT *use*, checking firmware-side state never
  established because the GPU firmware does not run in a
  normal boot (most likely — timing and configuration fit);
  **H2** JIT-only artefact (the reporter was the JIT agent;
  lockstep is clean only to 1.3e9, the prompt is at ~4e9);
  **H3** the GXF/GL2 write path lands the PPL's magic at a
  different PA than the validator reads; **H4** the r91/r92
  pack data is wrong (largely refuted statically); **H5** the
  page is unbacked (refuted statically). **What the r100–r115
  boots do and do not settle:** the kbgpu configuration
  (GFX_MBOX=1, Wasm core, tickDiv 16) has now reached the
  shell repeatedly on two hosts and run gputest for 6e8–3e9
  instructions past the prompt with no microPPL panic — so
  the panic is not a property of every post-prompt boot. The
  reported configuration was different (`ksh_boot.cjs`, kb
  overlay, no GPU mailbox — i.e. H1's exact conditions, and
  possibly KJIT, H2's). **Discriminating test (unchanged):**
  in the failing configuration, breakpoint the IOUAT
  map-success return **0xFFFFFFF008164D8C** (`tools/wbp.cjs`,
  hit 1) and dump the handoff page (PA 0x91200C000; qwords at
  +0 and +0x10; kernel VA global 0xFFFFFFF009B58D20): +0 ≠
  magic right after init → the write never landed (H3, or H2
  under KJIT); +0 == magic after init but the panic still
  occurs later → re-dump at the panic (page changed → find the
  writer; page intact → the validator checks firmware-side
  state → H1). Run the identical boot on the plain
  interpreter FIRST: reproduction there kills H2 in one run;
  non-reproduction there + reproduction under KJIT confirms
  H2. **This affects the default boot** — it is step I.0's
  companion check in §8, and it gates any defaults flip
  (realMailbox on by default) until answered or run clean
  past the prompt on both cores in the reported
  configuration.
- **Q2 — The AMFI/CoreTrust ksh refusal, and kinfo's wiring.
  NARROWED, not closed.** A 2026-12-09 boot screenshot showed
  AMFI/CoreTrust refusing `/usr/libexec/ksh` ("has no CMS
  blob?", "Unrecoverable CT signature issue"), launchd
  retrying endlessly, no prompt. Since then the repo shell
  has booted and run repeatedly on both hosts (g10/g11 on
  Claude's, m13/js1 on Muse's) with the 2-entry trust cache —
  so the refusal is configuration-specific, not a property of
  the shell or the cache format. What remains: (i) if it ever
  recurs, record the exact configuration (overlay, EXTRA_TC
  entry count, page vs harness) and compare the placed ksh's
  CDHash against the `krnl11.tc` entry — that comparison is
  still the discriminating test between "cache not injected"
  and "placed binary not byte-identical"; (ii) **kinfo's
  wiring is still open**: before claiming kinfo runs, its
  CDHash (`dd83fe21…`) must be in the boot trust cache (via
  `programs/kinfo/out/kinfo.tc` merged by `build_tc.py`, or
  via the Programs section when the user releases it), the
  placed binary byte-identical to `programs/kinfo/out/kinfo`,
  and placement must respect the full-directory-leaves
  constraint (§3).
- **Q3 — r94's two unverified sub-questions. ANSWERED by
  r100.** (a) The crashlog/mapper wait: closed — at tickDiv 16
  there is no waitForAccelerator panic and RTBuddy(GFX)
  resumes (r100). (b) AGX registration: **IOCoreSurfaceRoot
  and AGXAcceleratorG12P_B0 are registered**, ioreg-verified
  from the g8 shell (r100 check). The defaults decision V6
  §8.1 queued is half-landed: pack timing is tpi1/tpd16 in
  the pack; `gfxCoproc.realMailbox` is still opt-in
  (`GFX_MBOX=1`) and its flip now waits on Q1 + §8 Phase I,
  not on Q3.
- **Q4 — JIT UART divergence.** The page JIT's UART hash
  differed from the interpreter's at 1.2e9 in an early speed
  run (15,057 vs 15,066 chars). The later lockstep work
  (`build/lockstep_jit.cjs`) is clean to 1.3e9 in 100k chunks
  and plain-runTo UART hashes match on HEAD — so the current
  evidence says RESOLVED at ≤1.3e9, and the session handoff's
  Unverified list still carries it. Both statements are on the
  record; the honest status is: **no reproduction on current
  HEAD to 1.3e9; unproven past 1.3e9** (the prompt is at ~4e9).
  A lockstep extension to prompt depth closes it (§10.3). Note
  r115's lesson for any such comparison: cross-core snapshot
  transfer is dead (PAC/JOP); lockstep means two live boots,
  not a converted state.
- **Q5 — SEP keystore selector-101 fix** (commit `2fa1575`,
  §5.3): trigger never reproduced in fresh boots to 1e10/2e10;
  verified for syntax + no boot regressions only. It closes
  when a boot actually calls selector 101 and the log shows
  "sks-reply 63 status 0 absinthe 32" with no sel-101 error —
  or when the trigger is identified and driven deliberately.
  §8 Phase V's daemon bring-up is the most likely place the
  trigger finally fires.
- **Q6 — Shell open items (repo line):** `/bin/ps` lists no
  rows; `/sbin/mount` hangs (both from `shell/README.md`).
  These block the §7.2 acceptance transcript (rule 7 names
  both tools). Diagnose as frontiers: hypothesis + predicted
  signature in the log before the run, per §4 rule 4. Note
  for Phase V: whatever makes `ps` empty and `mount` hang may
  be the same class of environment gap the daemon census will
  hit — solve them as machine-model frontiers, not shell
  bugs, until evidence says otherwise.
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
  `xart_shtdwn_vol_unmount` (the session handoff's Unverified
  list). Whether it predates the r-series changes is unknown.
  It matters because the ksh overlay is the shell-acceptance
  configuration (§7.2). Discriminating work: same boot, both
  overlays, on the merged tree; the panic's first differing
  SEP traffic is the frontier.
- **Q9 — The inflate stall (NEW, the current frontier).**
  Everything proven is in §5.4; the open parts are: (a) the
  compressed file's identity (block `0x1a64f78` in no
  System extent in `sysrecs.pkl`; live-tree walk owed);
  (b) the kernel caller/wrapper: who requests the chunk, on
  what path (decmpfs read? which vnode/file), what it does
  with a short/slow result, why the chunk size halves
  (+0x8 0x10000→0x8000), and what environment answer —
  device, filesystem, or timing — it waits on between
  retries; (c) why decode progress is pathological rather
  than merely slow (the 26-instruction inner cycle making no
  bit progress for long stretches; Wasm creeps, JS freezes —
  same stall, different creep, which itself is evidence
  about where the repetition lives). §8 Phase I is the
  step-by-step closure of Q9; nothing in Phases II–IV starts
  until Q9's acceptance (UART past `gt: dev`) holds.

---

## 6. Phase 0 — reconcile the two lines (step zero, carried from V5/V6 unchanged in substance)

Dependency: the user's go-ahead for the merged mission (this
handoff is it). Assets: §3. Phase 0 does not gate §8's repo-line
work; it gates calling anything "the merged tree's" result.

- **R1 — Inventory both trees.** List, file by file, what the
  canonical tree (`~/workspace/xnu-browser/build/`) holds that
  the repo lacks (the f571–f577 SEP pack fields and harnesses,
  `krnl11-sh/`, the f-seed lineage, `f570_boot.cjs`,
  `procursus/`, `build_tc.py`, the mkmirror tool, the SESSION
  STOP §(3) file list is the starting manifest) and what the
  repo holds that the canonical tree lacks (all of §5.3, plus
  Muse's r108–r115 records when released). *Proof:* the
  inventory is committed as a reconciliation note in the repo
  log (first entry of the merged series).
- **R2 — Re-derive and verify the canonical rootfs.** DONE on
  Muse's side 2026-12-09 (§3): re-extracted, SHA-256
  `293bbcc9…` verified exact, the repo carve derived from it.
  What remains: confirm the surviving overlay + f-seeds apply
  against it (the f566 seed boots to its recorded signature:
  all 7 volumes, launchd, MKB stall). *Proof:* the hash line
  (on record) and the f566-signature boot log.
- **R3 — Settle the rootfs discrepancy.** The byte arithmetic
  is on the record (§3, §5.5 item 5): whole disk vs bare
  container, 34,304 B of GPT framing. Decide the merged tree's
  authoritative base and record WHY, with the byte evidence.
  *Proof:* a logged verdict citing both images' layouts; both
  lines' subsequent boots use the settled base (or the log
  records why each keeps its own, with the equivalence proven
  by a boot on each).
- **R4 — Unify the pack.** Merge the two pack lineages into ONE
  pack definition: every field either line consumes (canonical
  `sepModel` / dart-sep windowResets / iopRegions lineage;
  repo `idleLoop` / `sepFirmware` / `chosenEnv` / `timing`
  (tpi1/tpd16) / `gfxCoproc` / `mccModel` lineage; both lines'
  device models). Leave ONE packcheck that validates EVERY copy
  (canonical build/site/app copies and repo
  build/docs/BUILTIN_PACK copies — if the merged tree keeps
  both layouts, the check covers all of them). *Proof:* the
  unified packcheck prints all copies identical, from both
  harnesses.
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
  opened, shell prompt, GPU firmware running, accelerator
  registered, exactly as r100 recorded. *Proof:* both boot
  logs, filed; any signature that does not reproduce is Phase
  0's remaining work, not §7's.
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
  and the log records the choice and the evidence — including
  the asymmetry that the repo shell already boots a running
  system and hosts gputest, and the canonical shell is
  host-verified only. *Proof:* the merged tree contains the
  staging; a fresh checkout plus the audit list reproduces it.
- **R8 — One log.** The merged line logs in the repo
  `build/STAGE5-LOG.md`, continuing the r-series (**next entry
  r116**; r108–r115 land as written when the user releases
  Muse's records), in the established format (hypothesis +
  predicted signature BEFORE the run, verdict after, artifacts
  cited). The canonical log stays as the f-series record; the
  merged series cross-references the SESSION STOP checkpoint
  it resumes from. *Proof:* the entries exist and R1–R7 cite
  them.

**Phase 0 acceptance:** R6's two signatures reproduced on one
tree, one pack, one packcheck, both gate suites green, the
rootfs question settled in the log. Only then do §7's
re-proofs count as merged-tree work.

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
- **A7 — The personalized SEP IMG4. [repo: DONE r32–r33;
  authoring precondition r109]** Author
  `<Preboot>/<bmh>/usr/standalone/firmware/sep-firmware.img4`
  (Apple's IM4P unchanged + IM4M issued by the model's signing
  root; ECID/CHIP/BNCH from the pack; sepi DGST =
  SHA-384(IM4P); `tools/author_sepimg4.py` — and author it
  BEFORE `author_volumes.py` runs, §3). Do NOT preset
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
  mailbox traffic log. §8 Phase V's daemon bring-up will demand
  more of these (keybagd, §5.6 Q5's selector 101 among them) —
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
  full census is §8 Phase V's work]** launchd completes its
  initialization and starts the must-run set from
  USERSPACE-TRIAGE.md (22 daemons). Census the UART log
  against the triage list: each must-run daemon is marked
  started / crashed-with-reason / not-yet-reached. *Proof:*
  the census table, from the boot's log.
- **A18 — Work the needs-model set as it blocks. [open —
  continues into §8 Phase V]** The 51 needs-model daemons and
  the remaining SEP-gated set (8 hard SEP-gated incl. keybagd,
  which A11–A16 unblock) are triaged one at a time, in the
  order the boot reaches them: each gets a device model, a
  behavioural model, or a logged "cannot run, why" — never a
  silent skip. *Proof:* the triage table's final state for
  every daemon the boot reaches.
- **A19 — launchd init completes. [repo: DONE for the shell
  configuration; §8 Phase V re-opens it for the FULL daemon
  set]** A full boot in which launchd finishes initialization
  and the machine settles — no boot-task panic, no MKB stall.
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

The repo line's shell already boots (r60, §5.3) and hosts the
GPU test client (r101/r107). This phase is the acceptance, the
open items, the toolset, and SSH — on the merged tree, with
the R7 shell choice made first.

- **S1 — First prompt.** Boot the merged lineage under the
  harness. launchd completes init, spawns the shell job, and
  the `krnl11#` prompt appears on /dev/console. The shell runs
  as ROOT with the whole filesystem in reach — the device's
  full root access point, by design. *Proof:* the UART
  transcript showing the prompt. **[repo: DONE — r60, and
  repeatedly since (g10/g11/m13/js1); re-prove on the merged
  tree, and close §5.6 Q2/Q8 on the way.]**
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

---

## 8. THE STEP LIST TO SPRINGBOARD — every small step, in dependency order

**The directives this section executes** (user, 2026-12-09):
get the GPU fully utilising and rendering objects; get
SpringBoard done and have the GPU render SpringBoard. The
QuartzCore CPU/software render path was offered and **not
accepted** — do not build it as a shortcut, a fallback, or a
"first" step. If the GPU path blocks, the block is the
frontier and gets the §4 treatment (hypothesis, predicted
signature, exam) — reported as a block, never routed around
with software pixels.

How to read the phases: each numbered step states **what to
do**, **depends on**, **verify** (the artifact that proves
it), and **trap** (the known way this step goes wrong, where
one is known). Steps within a phase are sequential unless
marked parallel. Every run logs its hypothesis + predicted
signature in `build/STAGE5-LOG.md` BEFORE it runs (§4 rule 4;
next entry **r116**), and every boot you report names its full
configuration (§4 rule 13). Probes run from snapshots —
restore is 0.4 s; never re-boot from zero for a probe. The
standard probe configuration until Phase I lands:
`GFX_MBOX=1`, `OVERLAY=rootfs/volumes-kbgpu.overlay`,
`EXTRA_TC=shell/out/krnl11.tc` (2 entries), Wasm core
(`CORE=wasm`), pack timing tpi1/tpd16, restore the shell
snapshot, `m.queueUartRx('gputest\n')`, run, read UART +
`g.hw.census()`.

Phase map (dependencies):

- **Phase I — the inflate stall** (§5.6 Q9). Blocks II, III,
  IV, VI, VII. Phase V can run parallel to it.
- **Phase II — GPU job completion** (AGX-HW S3; Claude's
  handoff step a). Depends on I.
- **Phase III — real command buffers through the rasterizer**
  (AGX-HW S4–S7 on real data; step b). Depends on II.
- **Phase IV — display output** (step c). Depends on III
  (a real frame to present) and the existing disp0 scanout.
- **Phase V — daemon bring-up.** Parallel with I–IV; depends
  on §7.1 A17/A18 census method. Blocks VI.
- **Phase VI — backboardd.** Depends on I–IV (Metal device
  creation through the working GPU path) and V.
- **Phase VII — SpringBoard.** Depends on VI.
- **Phase VIII — proof.** Depends on VII. The definition of
  done for the whole mission (§14).

### Phase I — the inflate stall: unblock Metal device creation

State entering this phase (§5.4, r108–r115): `gputest` prints
`gt: dev`, then `MTLCreateSystemDefaultDevice` never returns.
Nothing reaches the GPU. The AP thread is in an in-kernel
zlib decompressor (Huffman builder `0x…953f5xx` + bitstream/
FSE decoder `0x…953e4xx`, inner cycle 26 instructions at
`0x…953e50c`), reading one 64 KiB chunk of a compressed file;
the input is valid (host-verified, exactly 65,536 bytes of
ARM64 code out); decode progress is pathological (Wasm
creeps, JS freezes; input cursor pinned on the chunk start;
chunk-size field +0x8 halves 0x10000→0x8000 between catches);
the file is unnamed (chunk at container offset `0x1a64f786d`,
block `0x1a64f78`, in no System extent in `sysrecs.pkl`).
**Acceptance for the whole phase: from the shell snapshot,
`gputest` gets past `MTLCreateSystemDefaultDevice` — UART
advances past `gt: dev` to the device line (and as far beyond
as the then-current model allows) — with the fix in the
environment/machine model, decompression progress never
faked, logged as r-entries with hypotheses before runs.**

- **I.0 — Re-sync the records and re-confirm the stall on
  your tree.** *Do:* bring `.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md`'s
  CURRENT STATE on `main` up to the r108–r115 substance (§5.4
  of this file is the text to fold in); confirm your shell
  snapshot (g11 or a fresh checkpoints boot on the kbgpu
  overlay, Appendix A) reproduces the stall: queue `gputest`,
  run 6e8, UART stops at `gt: dev`, census delta zero.
  *Depends on:* nothing. *Verify:* the reproduction log entry
  (r116) with full configuration (§4 rule 13) — every later
  Phase I claim compares against this baseline. *Trap:* if
  your tree does NOT reproduce it, STOP — the trees differ;
  reconcile before diagnosing (rule 5). Also run Q1's
  companion check here if you are changing any default
  (§5.6 Q1); otherwise Q1 stays queued behind Phase I.
- **I.1 — Identify the compressed file by live-tree extent
  walk.** *Do:* walk the APFS trees as the guest sees them
  (the live filesystem, including snapshot trees — not the
  `sysrecs.pkl` authoring dump, which provably lacks this
  block) and find which file's extent covers container block
  `0x1a64f78` / offset `0x1a64f786d`. `tools/apfs_cat.py` is
  decmpfs-aware and its extent parse was validated against
  the dyld cache (r113); extend it (or write the walk beside
  it) to enumerate snapshot-tree extents and every volume's
  file extents, then match the block. *Depends on:* I.0.
  *Verify:* a named path + volume + the file's decmpfs
  attributes (compression type, chunk table) whose chunk
  bytes at the matching offset equal the dumped stream's
  head (`78 5e b4 7c…`). *Trap:* the chunk decompresses to
  ARM64 code — expect a framework/binary (the AGX Metal
  driver stack is the obvious suspect class, but prove it;
  do not write the suspect down as the answer). If the block
  belongs to no live file (free space / a deleted-but-open
  file), that is itself the finding — log it and go to I.2
  with the vnode question sharpened.
- **I.2 — Name the kernel caller and the call path.** *Do:*
  breakpoint the decoder entry (the Huffman builder /
  decoder family, `0x…953e50c` region; start each disassembly
  read at a function entry, `tools/dis.py` drifts) from the
  shell snapshot with `gputest` queued; capture the full
  backtrace and the arguments (input pointer/length, output
  pointer/length, the state struct whose fields r113/r115
  diffed). Walk the caller chain up to the subsystem that
  owns the loop: is this decmpfs serving a file read (which
  vnode, which process — the gputest thread itself, or a
  daemon on its behalf)? A kext decompressing a driver blob?
  The r111 paired histogram says the work is gputest-specific
  (absent at idle shell); the backtrace says whose.
  *Depends on:* I.0 (I.1 in parallel). *Verify:* a logged
  caller chain with addresses, the requesting process/thread,
  and the exact request (file offset, chunk index, expected
  output size). *Trap:* breakpoints on mid-block PCs can miss
  under the JIT — probe on the Wasm interpreter core (not
  KJIT) or at block starts; read guest memory with
  `peekQuiet`, never `readMem`.
- **I.3 — Characterise the retry.** *Do:* catch the decoder
  state at three or more points across a long probe (the
  r113/r115 catch method: same x19, diff every field) and
  answer, with numbers: does the caller re-issue the same
  chunk request repeatedly (input cursor pinned because the
  request restarts), or is one inflate call grinding? What
  does +0x8 halving (0x10000→0x8000) correspond to — a retry
  with a smaller output window, a chunk-size fallback, a
  second file? Count chunk requests per 1e8 instructions
  (breakpoint hit rate at the decoder entry vs the 26-insn
  inner cycle) and NVMe reads serving them (r111 saw steady
  NVMe traffic — is the same block re-read from disk each
  retry, i.e. is nothing being cached?). *Depends on:* I.2.
  *Verify:* a logged table — requests issued, bytes consumed
  per request, output produced per request, disk reads per
  request — that distinguishes "one slow inflate" from
  "infinite retry loop". *Trap:* Wasm creeps and JS freezes
  (r113 vs r115) — measure on ONE core (Wasm, the probe
  standard) and say which; do not average the two behaviours
  into one number.
- **I.4 — Find what the caller waits on between retries.**
  *Do:* from I.2/I.3, form the specific hypothesis: the
  environment answer the caller never gets. Candidate
  classes, in the order the evidence suggests checking:
  (a) a filesystem answer — the chunk read returns short,
  an error, or a size the caller rejects, so it retries
  smaller (+0x8 halving fits); check what the NVMe/APFS path
  actually returns for this block vs what decmpfs expects
  (extent length, compressed-size attribute, xattr
  `com.apple.decmpfs` contents as authored vs as stock);
  (b) a timing answer — a deadline computed from the guest
  timer that tickDiv 16 / single-CPU time distortion makes
  unreachable or instantly expired (the r93 class of bug);
  check any timeout in the caller against both timer rates;
  (c) a device answer — the caller polls a device/status the
  model never changes (the r108 shape, but AP-side this
  time); the census method applies: diff device logs
  idle-vs-hang. *Depends on:* I.1–I.3. *Verify:* the
  hypothesis is logged with its predicted signature BEFORE
  the run that tests it (§4 rule 4) — e.g. "if (a), the read
  for block 0x1a64f78 returns N bytes where the attribute
  promises M". *Trap:* do not "fix" by making the decoder
  faster, skipping the chunk, or returning success — rule 2.
  The fix is the missing environment behaviour, modelled
  faithfully.
- **I.5 — Model the missing behaviour.** *Do:* implement the
  I.4 finding in the environment (authored file state
  produced the restore way, device model, pack data with
  CHOSEN noted, or emulator semantics — whichever the
  evidence indicts), smallest change first, one hypothesis
  per change. *Depends on:* I.4. *Verify:* the probe from
  the same snapshot: UART past `gt: dev`; decoder catches
  show the chunk completing (input cursor advances past the
  chunk start; output buffer fills to 65,536 bytes); census
  still zero until the first real submission (Phase II's
  territory). *Trap:* if device creation then hangs at the
  NEXT chunk/file, that is progress, not failure — loop
  I.1–I.5 per chunk class, logging each; a systematic cause
  (every decmpfs chunk) vs a one-file cause (this file's
  authored state) is decided by whether chunk two behaves.
- **I.6 — Phase I acceptance + regression.** *Do:* full
  `gputest` run from snapshot and from a cold boot (kbgpu
  overlay, GFX_MBOX=1): device creation returns; record how
  far it then gets (queue creation? commit? the r101
  waitUntilCompleted hang is Phase II's expected next wall —
  reaching it is Phase I success, not a new mystery). Run
  the gate suites covering what changed (§4 rule 6); confirm
  the shell boot icount and UART hash are unchanged where
  they should be. *Depends on:* I.5. *Verify:* log entry with
  both transcripts' relevant lines + suites named. *Trap:*
  a fix that only works from the snapshot (state the snapshot
  happened to carry) is not a fix — the cold boot is the
  exam.

### Phase II — GPU job completion (AGX-HW S3; handoff step a)

State entering: device creation returns (Phase I); the
firmware runs, handshake complete, accelerator registered
(r100); the offline pipeline exists; **no job has ever been
submitted** — the first submission happens in this phase.
AGX-HW S0 is done in substance (mailbox routed; syslog/
ioreport endpoints finish as they surface); S1 (UAT/initdata)
is started (AP reached IOUAT init r91/r92; firmware-side
initdata consumption unproven); S2 (GPU power/status
registers) is partial (PMP path modelled; the GPU's own
power-state registers are not). This phase works S1/S2 as the
firmware's accesses demand them, then S3.

- **II.1 — First submission census.** *Do:* from the shell
  snapshot (post-Phase-I), queue `gputest`, run, and dump
  `g.hw.census()` + the mailbox log across the run: which
  sgx registers does the firmware poke when the AP submits,
  what mailbox messages flow (a2i/i2a counts move for the
  first time — baseline 9/8), where does it stop?
  *Depends on:* Phase I. *Verify:* a logged census delta —
  the first nonzero AGX census delta in the project's
  history — with the submission's register writes named.
  *Trap:* verify the `gfx coproc: firmware armfw_g12p.bin
  loaded` line first (§3); a census of a skipped coprocessor
  is a census of nothing.
- **II.2 — S1 completion as demanded: UAT/initdata.** *Do:*
  follow the firmware's sgx accesses (`tools/gfx_run.cjs`
  prints unclaimed accesses for the firmware-alone case; the
  census does it in-boot): model ID/core-mask/power/clock
  reads the firmware actually makes; derive the G12 initdata
  layout from the AP kext where the firmware consumes it
  (asahi `fw/initdata.rs` is the M1 reference; G12 differs —
  log every extrapolation, §5.6 Q7). *Depends on:* II.1.
  *Verify (AGX-HW S1 check):* the firmware reaches its
  scheduler loop and acknowledges the kick on the KICK
  doorbell. *Trap:* Q1 lives here — the UAT handoff page is
  the microPPL suspect; if a UAT PPL panic appears in this
  phase, it is Q1 reproducing with evidence at last: dump
  the handoff page per §5.6 Q1's test before changing
  anything.
- **II.3 — S2 completion as demanded: power/status.** *Do:*
  model the GPU power states the firmware drives:
  power-on request → ack bits, per-core idle, DVFS p-state
  writes that read back. Hardware behaviour: a request
  register reflects into the status register after a bounded
  delay; idle bits set while no work is queued.
  *Depends on:* II.1 (parallel with II.2 as accesses demand).
  *Verify (AGX-HW S2 check):* the firmware reports the GPU
  powered and idle to the AP (ioreport / status ring).
  *Trap:* instant reflection vs bounded delay is a timing
  behaviour the firmware may poll with a deadline — if it
  times out, the delay model is the frontier, logged as
  such; do not just make everything instant and call it
  hardware.
- **II.4 — S3 first version: complete every job instantly.**
  *Do:* model the command processor's completion contract
  (AGX-HW S3): (1) a pending-job register file per pipe
  (CDM compute / VDM vertex / PDM fragment), busy bit set on
  start, cleared at completion; (2) a GPU-side interrupt
  into the coprocessor (gfx-asc mini-AIC source — one of the
  bits unmasked at init; identify it from the init census,
  AGX-HW §1); (3) completion stamps written to memory (the
  event/stamp addresses in the command structure — read them
  from the submitted structure, do not invent addresses).
  First version completes instantly with no output.
  *Depends on:* II.1–II.3. *Verify (AGX-HW S3 check):* the
  firmware returns completions to the AP; `gputest` prints
  its done line; no hang in waitUntilCompleted. *Trap:*
  instant completion is a labelled reduced-fidelity stage
  (§9's acceptance shape) — the log says so until Phase III
  does the real work; a stamp written to a wrong address
  corrupts guest memory silently, so the stamp address is
  evidence-checked against the command structure every time
  the structure layout is in doubt.
- **II.5 — Phase II acceptance.** *Do:* `gputest` end-to-end
  from snapshot AND cold boot: device → queue → command
  buffer → commit → waitUntilCompleted returns → done line.
  Census + mailbox log filed. Gate suites for what changed.
  *Depends on:* II.4. *Verify:* both transcripts. *Trap:*
  `gputest clear` will also "complete" at this stage with no
  pixels drawn — that is expected; do not claim the clear
  worked until Phase III checks the texture bytes.

### Phase III — real command buffers through the rasterizer (AGX-HW S4–S7; handoff step b)

State entering: jobs complete (Phase II, instantly); the
offline pipeline (agx_isa/agx_usc/agx_raster/agx_genxml/
agx_tex) is tested on hand-built draws; **no iOS command
buffer has ever been parsed or executed.**

- **III.1 — Capture the command buffer.** *Do:* dump the
  command buffer the firmware hands the hardware on a
  `gputest clear` submission (the pointers written to the sgx
  start registers in II.1/II.4 are the addresses; capture
  the full structures they point at, plus the shader
  binaries and state structs they reference). Save captures
  to files for the offline harness (AGX-HW's endorsed
  shortcut). *Depends on:* Phase II. *Verify:* a captured
  clear-pass cmdbuf whose words parse (III.3) — capture
  completeness is proven by the parse, not by byte count.
  *Trap:* captured buffers are Apple's compiled output; they
  stay local like every Apple binary (§3) — never committed.
- **III.2 — Wire texture sampling into the shader
  interpreter.** *Do:* add the `sample` hook to
  `build/agx_usc.js` (like the existing `tile`/`varyings`
  hooks) executing smpf/smpi through `build/agx_tex.js`
  (linear/twiddled, nearest/bilinear; tested on an 8×8
  twiddled image). Extend `tools/agx_usc_test.cjs` with
  sampler cases on Mesa encodings; atomics and the G12
  encoding check ride along as they surface. This step is
  host-only and can run parallel with Phase I/II — it is
  listed here because Phase III is where it is first
  needed. *Depends on:* nothing in-guest. *Verify:* usc
  tests green including the new sampler cases; unmodelled
  opcodes still throw `AgxUnimplemented` by name (no silent
  wrong answers). *Trap:* texture descriptor layout is
  G13-documented; G12 differences are unverified until a
  captured cmdbuf's descriptors are sampled correctly —
  III.4 is that check.
- **III.3 — VDM/PDM/CDM front end.** *Do:* parse the captured
  command stream with `build/agx_genxml.js` (Mesa cmdbuf.xml
  structs): PPP state, VDM state, index list, draw words for
  the vertex/tiler path (AGX-HW S4); PDM words for fragment;
  CDM for compute. Build the front end that turns parsed
  state into `agx_raster.js` calls: vertex shader per vertex
  (agx_usc), clip, cull, bin into tiles (32×32 on G13; **G12
  tile size to confirm** from the captured state), tile
  pointer lists into the tiler heap; fragment per tile with
  the background program, barycentrics into coefficient
  registers, end-of-tile store (twiddled/linear per the PBE
  descriptor format words — AGX-HW S6). *Depends on:*
  III.1, III.2. *Verify:* offline harness drives the captured
  clear cmdbuf end-to-end without a boot. *Trap:* every
  G13→G12 extrapolation (tile size, struct layouts, ISA
  encodings) is logged as CHOSEN/extrapolated until the
  captured data confirms it (§5.6 Q7 discipline).
- **III.4 — The clear check (first real pixels).** *Do:* run
  `gputest clear` in-guest with completion now doing the
  Phase III work (S3's instant completion replaced by real
  execution for the pipes the clear uses); read back the
  64×64 texture. *Depends on:* III.3, Phase II. *Verify:*
  **the texture is exactly (0,128,255)** — byte-checked from
  guest memory, not eyeballed. *Trap:* a texture that is
  *close* (channel swap, twiddle error, off-by-one tile) is
  a failed check with diagnostic value — log the actual
  bytes; do not round it to success.
- **III.5 — A real triangle from an iOS command buffer.**
  *Do:* extend gputest (or add a builtin — shell size cap
  §3; a new builtin may need the shell to shed something
  else, or replace an unused file in place) to submit a
  one-triangle draw; capture, parse, execute as in
  III.1–III.4. *Depends on:* III.4. *Verify (AGX-HW S7
  check):* the render target in RAM contains the triangle —
  dump and compare against the offline rasterizer's output
  for the same draw (`tools/agx_raster_test.cjs` is the
  reference shape). *Trap:* vertex/fragment shaders here are
  Apple's compiled AGX code — the G12 encoding check (r102's
  open item) happens now, against real shaders; an
  `AgxUnimplemented` throw names the missing opcode, which
  is a frontier with a name, not a failure of method.
- **III.6 — Phase III acceptance.** *Do:* clear + triangle
  from cold boot; utilisation numbers recorded (jobs
  submitted/completed, GPU-core instructions, busy vs idle —
  §9 acceptance shape); AGX-HW.md stage statuses updated
  (S3–S7); gate suites incl. the three AGX offline tests.
  *Depends on:* III.5. *Verify:* transcripts + render-target
  dumps + updated AGX-HW.md. *Trap:* offline-only success
  does not close this phase — the in-guest cold-boot run is
  the exam.

### Phase IV — display output (handoff step c)

State entering: the pipeline renders real frames into guest
memory (Phase III); the disp0 scanout path already reaches
the page's Screen panel and `docs/phone.html` with the
kernel video console (§5.3).

- **IV.1 — Know the scanout contract.** *Do:* read how
  `docs/index.html` (and `docs/phone.html`) draw disp0
  scanout today: which framebuffer address/format IOMFB
  presents, how swaps are signalled, what vsync the model
  currently raises. Write the contract into the log before
  changing anything. *Depends on:* nothing (parallel with
  Phase I). *Verify:* a logged description citing the code
  paths. *Trap:* the console framebuffer and the compositor's
  IOSurface-backed framebuffer are different surfaces;
  conflating them produces a screenshot of the wrong thing
  in Phase VIII.
- **IV.2 — Present a known GPU frame.** *Do:* take the
  Phase III clear/triangle render target and present it
  through the display model (the IOMFB swap path the
  compositor will use — if that path needs modelling work,
  that work is this step, driven by IOMFB's register census
  the way II.1 drove the GPU's). *Depends on:* Phase III,
  IV.1. *Verify:* the presented frame, captured from the
  page or a framebuffer dump, byte-matches the render target
  (clear colour first — an exact (0,128,255) field — then
  the triangle). *Trap:* colour-space/format conversion in
  the presentation path must be explicit; a byte-mismatch
  that "looks right" is still a mismatch to explain.
- **IV.3 — Swap + vsync behaviour.** *Do:* model IOMFB swap
  completion and vsync interrupts (disp0 model) at the
  fidelity backboardd will need (Phase VI): a swap request
  completes, vsync fires at a stated guest-time cadence, and
  neither busy-waits the AP. *Depends on:* IV.2.
  *Verify:* a guest client (gputest extended, or the shell)
  performing repeated swaps with vsync waits completing —
  counted, timed in guest time, logged. *Trap:* vsync
  cadence interacts with tickDiv/single-CPU time distortion
  (the r93 class) — state the cadence in guest time and
  check the waiter against both timer rates before blaming
  the client.
- **IV.4 — Phase IV acceptance.** *Do:* cold boot → gputest
  clear + triangle → presented frames captured from BOTH
  page surfaces (Screen panel and phone.html) and
  byte-checked. *Depends on:* IV.2, IV.3. *Verify:* capture
  artifacts + log entry. *Trap:* page captures prove the
  page; the framebuffer dump proves the guest — file both,
  they answer different questions in Phase VIII.

### Phase V — daemon bring-up: launchd boots the real system

State entering: the shell configuration boots (launchd runs
the shell job; the kb/kbgpu overlay's launchd set is a subset
chosen for the shell). SpringBoard needs the full daemon set.
This phase is census work (§7.1 A17/A18 method) at full
scale, and it **runs parallel with Phases I–IV** — nothing
here needs the GPU until Phase VI. Sources:
`USERSPACE-TRIAGE.md` (412 daemons: 22 must-run / 201 likely /
51 needs-model / 138 exception; 8 hard SEP-gated incl.
keybagd).

- **V.1 — Inventory the overlay's launchd set.** *Do:* list
  exactly which LaunchDaemons the kb/kbgpu overlay enables,
  disables, or replaces vs the stock set (the shell job is
  added to `/System/Library/xpc/launchd.plist`, re-signed —
  §5.3; find every other delta the authoring makes).
  *Depends on:* nothing. *Verify:* a logged table: stock
  daemon / overlay state / delta reason. *Trap:* "disabled"
  vs "never reached because an earlier boot task stalls" are
  different states; the inventory records configuration, the
  census (V.3) records behaviour — do not merge them.
- **V.2 — Build the full-set boot configuration.** *Do:* a
  new overlay variant (authored per Appendix A, sepimg4
  precondition included) that enables the stock daemon set
  in dependency order — must-run 22 first, then likely,
  then needs-model as modelled — keeping the shell job
  available for diagnosis (a shell you cannot reach is a
  census you cannot take). Keep the kbgpu overlay untouched;
  this is a sibling configuration, named as such in every
  report (§4 rule 13). *Depends on:* V.1. *Verify:* the
  overlay authors clean, packcheck green, trust cache
  2-entry, boot reaches the shell prompt with the wider set
  enabled (or stops at a named daemon — which is V.3's first
  row, not a failure of V.2). *Trap:* enabling everything at
  once makes the first stall unattributable; enable in
  triage-order batches small enough that a new stall names
  its batch.
- **V.3 — The census, batch by batch.** *Do:* for each batch,
  boot (snapshot-assisted where possible) and mark every
  daemon the boot reaches: **started / crashed-with-reason /
  not-yet-reached**, from the boot's own log (UART; crash
  reports on the Data volume; `log stream` equivalents the
  shell can run). The table is the artifact; it grows until
  it covers the full triage list. *Depends on:* V.2.
  *Verify:* the census table in the log, updated per batch,
  each crash carrying its reason (missing hardware model,
  SEP demand, entitlement, file state). *Trap:* a daemon
  that starts and then respawn-loops is crashed-with-reason,
  not started; launchd job state, not process existence at
  one instant, is the evidence.
- **V.4 — Work the blockers in boot order.** *Do:* each
  crashed-with-reason daemon gets, in the order the boot
  reaches it: a device model, a behavioural model, authored
  restore-time state (rule 2's terms), or a logged "cannot
  run, why" — never a silent skip, never a stub that pretends
  to be it. Expected first wave (from the session handoff,
  verify against the census, do not assume): **keybagd/SEP**
  (A14-class sks demands; selector 101, §5.6 Q5, most likely
  fires here — its closure signature is in Q5),
  **mobileactivationd** (V.5), **CommCenter/baseband** (no
  baseband model exists; the honest outcome may be
  cannot-run-with-reason until someone models it — SpringBoard
  must not silently depend on it), **wifid** (no Wi-Fi stack;
  §7.3's assessment binds), **locationd**, **aggregated**.
  *Depends on:* V.3. *Verify:* per-daemon log entries,
  hypothesis before run; census rows flipping to started
  with boot-log evidence. *Trap:* SEP demands from daemons
  are A14 frontiers — answer them from the observed request
  in the codec with real model state; an echo reply that
  gets a daemon past one call and corrupts the next is worse
  than the crash.
- **V.5 — Activation state, on the record.** *Do:* determine
  what MobileActivation and purplebuddy state the rootfs
  carries: is this image pre-activated, in Setup, or
  somewhere between? Read it from the filesystem state and
  the daemons' own logs during V.3. *Depends on:* V.3
  (mobileactivationd reached). *Verify:* a logged finding:
  the state, the evidence, what a real device would do next.
  **Activation is never faked** (rule 2): if Setup state
  blocks SpringBoard, it is reported to the user as a
  blocker with the options — what state a restore would have
  written and whether authoring it the restore way is
  legitimate (rule 2's authored-state terms), or whether it
  needs the user's decision. *Trap:* do not discover this in
  Phase VII; V.5 is deliberately early so the decision, if
  one is needed, has time to be made.
- **V.6 — The SpringBoard dependency set, explicitly.**
  *Do:* from the census, confirm each of FrontBoard,
  `assertiond`/`runningboardd`, `cfprefsd`, `lsd`, `installd`
  reaches started (or its blocker is named and worked per
  V.4), and that the app icons SpringBoard will draw exist
  on disk in the image. *Depends on:* V.3, V.4. *Verify:*
  census rows + an on-disk icon inventory. *Trap:* `lsd`/
  `installd` failures often present as "SpringBoard up, no
  icons" two phases later; proving them here keeps Phase VII
  honest.
- **V.7 — Phase V acceptance.** *Do:* a cold boot on the
  full-set configuration: launchd completes initialization,
  the must-run + likely sets are started (census-proven),
  needs-model rows are started or cannot-run-with-reason,
  activation state is on the record (V.5), shell still
  reachable for diagnosis. *Depends on:* V.4–V.6. *Verify:*
  boot log + final census table filed. *Trap:* "launchd
  finished" with a respawn-looping daemon in the set is not
  acceptance; the census is the acceptance, the boot log is
  its evidence.

### Phase VI — backboardd: the window server on the GPU path

State entering: Metal device creation works (Phase I), jobs
complete with real rendering (Phases II–III), display
presents GPU frames with swap/vsync (Phase IV), the daemon
set is up (Phase V). backboardd is the first process that
needs a working GPU; its frames are the compositor's.

- **VI.1 — backboardd starts and stays up.** *Do:* enable/
  reach `com.apple.backboardd` in the full-set configuration;
  read its log (`log stream --process backboardd`, or its
  stderr through the UART if piped; crash reports on Data).
  *Depends on:* Phase V. *Verify:* launchd job state running
  (not respawn-looping) across a stated instruction window +
  its own log lines. *Trap:* backboardd may start before the
  GPU path is exercised and die on first use — VI.1 is
  "stays up", VI.2 is "uses the GPU"; do not merge them.
- **VI.2 — Metal device creation through the real path.**
  *Do:* confirm backboardd creates its Metal device against
  the AGX user client — the same call gputest makes, now from
  the compositor. The Phase I stall must not recur here; if
  a decompression stall appears in backboardd's path, it is
  Phase I's cause in a second caller — log it as such and
  apply the Phase I fix's general form, do not special-case
  backboardd. *Depends on:* VI.1, Phases I–III. *Verify:*
  backboardd log + census/mailbox evidence of its first
  submissions completing. *Trap:* a device created against a
  software fallback is a rule-2 failure wearing a success
  costume — the census must show real submissions.
- **VI.3 — IOMFB open, first swap.** *Do:* backboardd opens
  IOMFB (the framebuffer) and presents its first composited
  frame through the Phase IV swap path; vsync interrupts
  fire and are consumed. *Depends on:* VI.2, Phase IV.
  *Verify:* swap completions counted; the presented frame
  captured (page + framebuffer dump) and byte-checked
  against the compositor's render target. *Trap:* the first
  frame may legitimately be black/empty (no SpringBoard
  surface yet) — byte-check it against the render target
  anyway; "black" proven is worth more than "looks right".
- **VI.4 — Phase VI acceptance.** *Do:* cold boot, full-set
  configuration: backboardd up, Metal device created,
  submissions completing, swaps presenting, vsync consumed,
  sustained across a stated window with utilisation numbers
  (§9). *Depends on:* VI.3. *Verify:* boot log + census +
  capture artifacts. *Trap:* sustained matters — a compositor
  that presents three frames and wedges on the fourth is a
  frontier (log the wedge's census), not an acceptance.

### Phase VII — SpringBoard

State entering: backboardd owns the display on the GPU path
(Phase VI); FrontBoard/assertiond/runningboardd/cfprefsd/
lsd/installd proven (V.6); activation state known (V.5).

- **VII.1 — SpringBoard job starts.** *Do:* reach
  `com.apple.SpringBoard` in the full-set boot; read its log
  lines and launchd job state. *Depends on:* Phase VI, V.5,
  V.6. *Verify:* job running (not respawn-looping) + its own
  log evidence. *Trap:* if Setup.app appears instead, that
  is V.5's blocker arriving — stop, report per V.5's terms,
  never fake activation to proceed.
- **VII.2 — First surface composited.** *Do:* SpringBoard's
  first surface (lock screen / home screen, whichever the
  activation state dictates) is submitted through backboardd
  and presented. *Depends on:* VII.1. *Verify:* census shows
  the compositor's submissions for the surface; presented
  frame captured both ways (page + dump) and byte-checked
  against the render target. *Trap:* icon rendering exercises
  texture sampling (III.2) and the tiler at real scale —
  `AgxUnimplemented` throws or wrong texels here are Phase III
  frontiers resurfacing; log them there, fix them there.
- **VII.3 — Sustained SpringBoard.** *Do:* leave it running
  across a stated instruction window: vsync cadence held,
  no respawn, no wedge, utilisation reported. Inject one
  input event if the input path exists (touch model state
  permitting — if no input model exists yet, that absence is
  logged as the next frontier, not papered over).
  *Depends on:* VII.2. *Verify:* log + census + final capture.
  *Trap:* SpringBoard idle at a static frame still composites
  on vsync; a frozen census means it stopped, whatever the
  last capture shows.

### Phase VIII — proof: the screenshot

- **VIII.1 — Capture.** *Do:* capture the IOMFB-composited
  frame from the page (Screen panel and `docs/phone.html`)
  AND from a framebuffer dump, same boot, same frame if the
  tooling allows. *Depends on:* Phase VII. *Verify:* both
  artifacts filed with the boot configuration (§4 rule 13)
  and the census showing the GPU submissions that produced
  the frame. *Trap:* a page capture alone proves the page; a
  dump alone proves guest memory; together with the census
  they prove the path the pixels took — the log entry states
  that path explicitly.
- **VIII.2 — What counts.** The screenshot shows
  SpringBoard's own surface, composited through the GPU
  pipeline (Phases II–III), presented by IOMFB (Phase IV),
  with activation state honest (V.5). A frame produced any
  other way — software renderer, console framebuffer,
  hand-drawn page content — does not meet this section,
  however it looks.
- **VIII.3 — Mission gate.** Full gate suite (§4 rule 6) on
  the final tree; AGX-HW.md and the handoff CURRENT STATE
  brought current; §14's GPU + SpringBoard criteria checked
  off against artifacts, one by one, in the log.

## 9. "Fully utilised" — the GPU acceptance shape

The GPU mission is done when all of these are artifact-true
(§8 is how each is reached):

1. AGX registered its accelerator in a default-configuration
   boot (ioreg evidence — true since r100), with the real
   mailbox on. The remaining defaults question (realMailbox
   on by default) closes after Q1 + Phase I, §5.6.
2. A userland client (gputest, then the compositor) submits
   real work through the command path; jobs complete through
   Phase II's machinery with real stamps, not scripted
   answers.
3. The pipeline executes: vertex work, tiling, fragment work
   and end-of-tile stores all run on real command buffers
   (Phase III), and the render target contains the drawn
   objects (dump-compared: clear exactly (0,128,255), then
   the triangle, then SpringBoard's surface).
4. Utilisation is measurable and reported honestly: jobs
   submitted/completed, GPU-core instructions executed, busy
   vs idle across a rendering run — the coproc census the
   `gfx_run` tooling already sketches, kept as a log artifact.
   "Fully utilised" means the pipeline, not a number: every
   stage the hardware has is doing its real job. Where a stage
   is modelled at reduced fidelity (instant completion in
   early Phase II), the log says so until the real work lands.
5. A GPU-rendered frame reaches display scanout (Phase IV),
   and SpringBoard's frame is the joint proof (Phase VIII).

---

## 10. SPEED — maximise instructions per second (user directive, 2026-12-09)

**The directive:** aim to increase the instructions per second
to its maximum. The owner's target is **~500 MIPS**. Speed is
a standing requirement on every mission above — a SpringBoard
that boots in geological time is not done — and it is worked
with the same honesty rules as everything else: **no padded
numbers** (§10.1). Parallel track: nothing in §8 waits for
§10 except where a probe's wall time forces the issue, and
§10 work must never change a boot signature silently (UART
hash unchanged is part of every speed claim).

### 10.1 The honest numbers (know which host, which engine, which workload)

| Engine | Host | Workload | Rate | Source |
|---|---|---|---|---|
| JS interpreter (emu.js) | Claude's host | kernel boot (speed.cjs 1.2e9) | **~63–70 MIPS** (A/B on frozen worktree: 66.8/72.6 new, 71.1/68.4 old) | repo log, speed entries |
| JS interpreter | Claude's host | frozen tree 35bb07e, before fast path | 46.0 → 46.8 cpu MIPS (fast path within noise on the boot) | repo log |
| Wasm core, interpreting | Claude's host | native bench example | 96.6 → 151.7 MIPS (220 in a quiet moment) | repo log |
| Wasm page JIT (KJIT=1) | Claude's host | kernel boot 1.2e9 | **52.0 MIPS** after the per-page-generation fix (was 14.0); interpreter same run ~70 | repo log |
| Wasm page JIT | Claude's host | kernel boot, pre-fix | 15–19 cpu MIPS (~2 ms compile per page) | repo log |
| Wasm core | headless Chromium (page) | boot | ~40M insn/s vs JS engine ~13M/s | 2026-12-08 (§5.3) |
| Wasm core | Muse's VM (throttled, ~1.5 shared CPUs) | kbgpu boot to shell | **~33 MIPS measured** (1.5e9 insns in ~45 s); boot to shell ~2 min | RUN2 (r108 round) |
| JS interpreter | Muse's VM | kb/kbgpu boot | **0.72–0.81 MIPS measured** (0.72–0.76 Run A; 0.811 full boot, 0.805 probe) | RUN-2026-12-09; RUN3 (r115) |
| NX Wasm interpreter (Muse-side, STOPPED) | Muse's VM | 50M-insn milestone, median of 3 | ~14.23 MIPS | §5.4 |

Read the table the way the user will: the same code differs by
two orders of magnitude across hosts, so **every number you
report names its host, engine, workload, and method** (median
of ≥3, same session, versions back-to-back). A number without
those four is not a measurement, it's an advertisement — do
not write it. Practical consequence already in force: probes
boot the Wasm core from snapshots; the JS interpreter is
booted only when the comparison itself is the test (r115).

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

### 10.2 SMP — the structural fix (small steps)

The real ADT says 6 CPUs (`#main-cpus` 6). We boot one AP core,
plus the GPU coprocessor context. Guest time runs ~1000×
faster per instruction than on a 6-core A13 — the r93 root
cause (§5.3) — and every timed-wait frontier (the mapper wait
was the first, not the last; Phase I's I.4 candidate (b) is
the same shape) is this fact wearing a costume. tickDiv 16
(r100) calibrates around it; **SMP removes it.** The
infrastructure already exists: `wasm/src/lib.rs` has CpuCtx,
`krnl_ctx_swap`, `krnl_ctx_id`, `krnl_ctx_reset` (built for
the coprocessor), and `build/wasm_machine.cjs` has swapCtx and
runCoproc.

- **SMP.1 — Mirror the `/cpus` nodes verbatim** (mkmirror.py;
  never hand-invent ADT properties). *Verify:* packcheck
  green; boot unchanged (UART hash) with the nodes present
  but secondary cores not yet started.
- **SMP.2 — Find the secondary-core start path.** The kernel
  writes the start address through the PMGR `cpu-start`
  registers (or the IORVBAR/RVBAR mechanism for t8030); find
  it via `machine_cpu_start` / `ml_processor_register`
  disassembly + a register census of a boot that would start
  core 2. *Verify:* the start mechanism named with addresses,
  logged before implementing. *Trap:* the canonical line's
  A1 lesson applies — a CPU that never gets released looks
  like a hang everywhere else; census first.
- **SMP.3 — Per-core state.** Each core its own MPIDR and
  banked sysregs (TPIDR_EL1 etc.), its own timer, its own
  TLB/VA epoch handling on swap (the coproc swap machinery
  is the template). *Verify:* two cores execute disjoint
  test code in a harness boot without corrupting each
  other's state; lockstep vs single-core where the workload
  is single-threaded.
- **SMP.4 — AIC per-CPU delivery and IPIs.** AIC v1 has IPI
  registers; the kernel uses fast-IPI sysregs on A13
  (`S3_5_C15_C0_0`/`_1`) — check what it actually uses from
  the census/disassembly, model that. *Verify:* a core can
  IPI another and the target takes the interrupt; timer
  interrupts deliver per-core.
- **SMP.5 — Deterministic round-robin.** Run the cores in
  slices; keep everything deterministic (same icount
  milestones boot to boot — the r100/m13 identical-icount
  property is worth keeping). *Verify:* two identical boots,
  identical UART + shell icount.
- **SMP.6 — Acceptance.** The kernel prints its CPU count
  (the `ml_` log) and `sysctl hw.ncpu` = 6 from the shell;
  the boot still reaches `krnl11#`; then rerun the
  GFX_MBOX=1 boot: the mapper should get its handle in time
  **without** tickDiv heroics — and the log records whether
  tickDiv can then retire toward 1/1 or stays as a calibrated
  setting. (Browser consequence: SMP inside one Wasm instance
  is interleaved slices, NOT threads — it needs no
  SharedArrayBuffer and works in every browser in §11. True
  parallel threads are a different, browser-gated design;
  §11.3.)

### 10.3 The JIT — trace redesign (small steps)

State: the page JIT is **opt-in (KJIT=1)** and stays opt-in
until it is lockstep-equal AND faster. The recompile storm is
fixed (per-page generations; 3.5k compiles, 0.9 s compile
time, 52 MIPS), and the remaining gap is architectural:
compiled code runs no faster than the interpreter's predecoded
blocks because guest state lives in Machine memory and every
instruction is a `br_table` entry.

- **JIT.1 — Hot-trace identification.** From the profile
  (§10.1) and `machine.jitHot` when it lands (§13 D5), name
  the hot traces the redesign targets; log the list before
  building. *Verify:* the list covers a stated majority of
  executed instructions on the frozen-worktree benchmark.
- **JIT.2 — Trace compiler.** Guest registers in locals, many
  traces batched into each Wasm module, chained traces, SIMD
  for bulk memory ops and NEON. *Verify:* per-trace
  differential vs the interpreter on the benchmark workload;
  `AgxUnimplemented`-style loud failure for anything
  unmodelled — never a silent wrong trace.
- **JIT.3 — Lockstep gate to prompt depth.** Extend
  `build/lockstep_jit.cjs` from 1.3e9 to prompt depth (~4e9),
  closing §5.6 Q4; if Q1's H2 branch points at the JIT, this
  step owns that correctness question too. *Verify:*
  lockstep-equal to the prompt, UART hashes matching.
  *Trap:* cross-core snapshot transfer is dead (r115) —
  lockstep is two live boots compared in chunks, not a
  converted state.
- **JIT.4 — Default-on decision.** Turn it on by default only
  when lockstep-equal AND faster, measured per §10.1
  (`build/prof_wasm.cjs` on a frozen worktree — other work
  changes the boot). *Verify:* the log entry states both
  evidences; per-browser numbers follow in §11.

### 10.4 Speed acceptance

- Every engine change reports before/after medians on the
  frozen-worktree boot benchmark, UART hash unchanged.
- SMP verified as in §10.2 (SMP.6).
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
performance, **verified per browser**. Parallel track; the
phone-display page (`docs/phone.html`, `9053c030`) is part of
the surface now and gets the same matrix.

### 11.1 The matrix

| Browser | Engine | JS/Wasm notes | Status today |
|---|---|---|---|
| Chrome | Blink / V8 | The reference environment; the page's fast engine is default-on here | Verified via `verify_site.mjs` (headless Chromium) + live site |
| Safari | WebKit / JavaScriptCore | Wasm feature set, JIT tiers, and timer/precision behaviour differ from V8; iPad Safari is also the §12-adjacent surface (the user's iPad) | **Unverified** |
| Firefox | Gecko / SpiderMonkey | Wasm and worker behaviour differ; SAB policy is the strictest of the three | **Unverified** |

"Unverified" means nobody has run the boot in that browser and
recorded it — not that it is known broken.

- **B.1 — Per-browser boot records.** For each browser: boot
  the live page with a dropped IPSW to the known frontier
  (root-device wait without one; the mount-phase-1 signature
  with one), record engine choice, milestone reached, and
  instructions/sec (§10.1's method) in the log. Repeat for
  `docs/phone.html` (does the mirrored display update in each
  engine?). `build/verify_site.mjs` stays the Chromium gate;
  it does not speak for the other two. *Verify:* three boot
  records in the log, one per browser, on the live site.
- **B.2 — Fallback exercise.** Disable the fast path in each
  browser once: the JS-interpreter fallback boots, honestly
  labelled slower, not a dead page. *Verify:* logged per
  browser. *Trap:* a fallback that has never run is a
  hypothesis, not a fallback.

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
  owns (B.3); it must not change any boot signature, and the
  debug console (§13) must keep working across the boundary.
- Per-browser performance is measured and reported (§10.1),
  including the JS-interpreter fallback path.

- **B.3 — Worker migration.** Move the machine into a Worker;
  debug console and both display surfaces keep working across
  the boundary; boot signatures unchanged in all three
  browsers. *Verify:* B.1 records re-taken post-migration,
  milestones identical. *Trap:* structured-clone boundaries
  tempt silent copies of machine state — the snapshot
  discipline (§3) applies: one owner of the state, messages
  for everything else.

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
- **B.4 — Your job on this item is the evidence, not the
  decision:** a short written evaluation (what each option
  costs, what each browser actually does with the SW pattern,
  measured) for the user to decide from. Until he decides,
  design nothing that REQUIRES threading assumptions the
  current hosting cannot serve — and fake nothing: a page
  that claims threads it does not have is a rule-2 violation
  in spirit.

### 11.4 Browser acceptance

- Per-browser boot records in the log (Chrome, Safari,
  Firefox): milestone reached + IPS, on the live site (B.1),
  for both display surfaces.
- No Chromium-only dependency in the boot path (the fallbacks
  exercised at least once each, B.2).
- The §11.3 evaluation delivered to the user (B.4); the
  threading design follows his decision, recorded in the log.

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
  volumes) loads and verifies identically in Swift — including
  the r109 sepimg4 precondition and the 2-entry trust cache.
- **P4 — Device models since F34.** PMGR reset values and DVFM
  data, the real AIC, the AES FIFO model (r9/r10), SMC answers
  (r7), RTKit ping (r6), the power-ack ordering (r4) — and
  everything the r78–r107 work added since: the PMP model, the
  MCC model, the display path, the GPU coprocessor + mailbox,
  the AGX hardware model and offline pipeline (the app is
  where §8's GPU SpringBoard ultimately has to run — port
  with that in mind, and keep a notes list of what the sync
  defers).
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
  after guest writes). (Phase I's I.3 read-counting wants
  exactly this data — land D2 early if Phase I is active.)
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
  instructions with the JIT on). (§10.3 JIT.1 consumes this.)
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
  **Reality check from r115:** cross-core snapshot transfer is
  NOT a format mapping — PAC/JOP state does not transfer
  between cores and a converted snapshot panics. D8's
  cross-engine clause needs a design that accounts for that
  (re-signing on restore, or same-engine-only snapshots with
  the limitation labelled); do not promise the probe as
  written until that design exists.
- **D9 — `onPanic` / `onEvent` calls**: the page already
  assigns both on both factories; the cores call them
  (panic/fatal conditions; stage-worthy events — SEP session
  established, keybag state change, volume first served).
  *Acceptance:* the §8 probe (a core-reported panic reaches
  the Problems card; a test onEvent lands in the Events tab).

## 14. Milestones and definition of done

Do not declare early:

- **Inflate stall closed:** §8 Phase I acceptance (UART past
  `gt: dev` from snapshot and cold boot; the environment fix
  logged; no faked progress).
- **GPU jobs complete:** §8 Phase II acceptance (gputest done
  line; real stamps; census filed).
- **Real rendering:** §8 Phase III acceptance (clear exactly
  (0,128,255); triangle from an iOS cmdbuf dump-compared;
  AGX-HW.md current).
- **Display:** §8 Phase IV acceptance (GPU frames presented
  and byte-checked on both page surfaces).
- **Daemons up:** §8 Phase V acceptance (census complete;
  activation state on the record).
- **backboardd:** §8 Phase VI acceptance (Metal device on the
  GPU path; swaps presenting; sustained).
- **SpringBoard:** §8 Phases VII–VIII (running; screenshot
  artifact; activation honest).
- **Lines reconciled:** §6 acceptance (two signatures, one
  tree).
- **SEP session live (merged tree):** §7.1 A15/A16 (keybag
  opens, re-opens next boot; boot tasks pass) — from boot
  logs, both boots.
- **Userspace up (shell configuration):** §7.1 A19 + §7.2 S12
  (launchd init completes, toolset table complete, SSH
  loopback-proven).
- **Networking:** §7.3 N8 (toggle proven in both states).
- **GPU rendering:** §9 (accelerator registered; real jobs
  through Phase II; pipeline executing on real command
  buffers; utilisation reported; a GPU frame at scanout).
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

**The GPU + SpringBoard mission is done** when §9 and §8
Phase VIII both hold on the same tree: the GPU pipeline
renders, the compositor's frames are GPU frames, SpringBoard
is up on them, and the screenshot artifact proves it — with
speed (§10) and browser support (§11) at their §10.4/§11.4
acceptances on the same tree.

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
booted sepOS, a working shell, a live display, a GPU firmware
that answers its kernel, an offline pipeline that draws, and a
Metal client stopped by one kernel decompression — finish it.

---

## Appendix A — the reproducible recipes (assets, overlays, shell, boots, probes)

These reproduce the repo-side boot assets from Apple's IPSW in
any environment. All commands run in the repo root unless
noted. `author_effaceable.py` / `author_keybag.py` need the
`cryptography` package (51.0.1 was used; a venv is fine).
Order matters everywhere below; the traps that taught the
order are cited inline.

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

**The Wasm core (before any Wasm boot in a fresh checkout):**

```bash
(cd wasm && cargo build --release --target wasm32-unknown-unknown)
# 324,749 B when Muse built it 2026-12-09; ~8 s.
# CORE=wasm selects it (build/snap.cjs:12); tools/checkpoints.cjs
# forces CORE=wasm. Without CORE=wasm you are on emu.js:
# no GPU coprocessor, no tickDiv, ~40x slower on Muse's VM.
```

**SEP image first (r109 — skip this and the boot panics in
data-protection):**

```bash
# (0) the personalized SEP image MUST exist before author_volumes runs
python3 tools/author_sepimg4.py   # -> rootfs/sep/sep-firmware.img4
                                  #    (8,161,067 B on Muse's side)
ls -la rootfs/sep/sep-firmware.img4   # verify present + nonzero
```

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
# (f) effaceable into the kb overlay (reuses the same keys;
#     re-authoring later must reuse runs/bag1.key byte-identical
#     or runs/systembag.kb stops opening)
python3 tools/author_effaceable.py rootfs/volumes-kb.overlay \
  --bag1-key-out runs/bag1.key
# (g) launchd-cache CDHash for the kb overlay — MUST equal (c)
node tools/author_launchd_cache.cjs rootfs/rootfs-18H17.img \
  rootfs/volumes-kb.overlay runs/launchd-cache-kb.cdhash
# (h) rebuild the trust-cache module: TWO entries, always
#     (shell CDHash + launchd-cache CDHash; 1 entry = r104 failure)
(cd shell && python3 build_tc.py out/krnl11.tc out/krnl11-sh \
  --cdhash=../runs/launchd-cache.cdhash)
# (i) pack sanity
(cd build && node packcheck.mjs)                  # "3 copies identical"
```

**The gputest shell + kbgpu overlay (r104 recipe):**

```bash
# (j) build the shell; CHECK THE SIZE before swapping (cap 50320)
(cd shell && ./build.sh)         # 49,968 B at r104/r108; -Oz build
wc -c shell/out/krnl11-sh        # must be <= 50320
# (k) patch it into a copy of the SAVED kb overlay, in place
#     (swaps System /usr/libexec/ksh @ lba 0x40be and the Data
#      copy @ 0x40cc, 13 blocks each, same inode size)
python3 tools/ksh_into_overlay.py rootfs/volumes-kb.overlay \
  <old-ksh> shell/out/krnl11-sh rootfs/volumes-kbgpu.overlay
#     <old-ksh> is the shell currently in the overlay
#     (f45cc0d:shell/out/krnl11-sh, 50320 B padded, at r104/r108);
#     the tool verifies both copies match it before swapping.
# (l) rebuild the trust cache for the NEW shell (still 2 entries)
(cd shell && python3 build_tc.py out/krnl11.tc out/krnl11-sh \
  --cdhash=../runs/launchd-cache.cdhash)
```

**Boots and probes:**

```bash
# (m) shell snapshot (the probe base; ~1 h on Claude's host,
#     ~2 min on Muse's VM at 33 MIPS — budget by measured MIPS)
OVERLAY=$PWD/rootfs/volumes-kbgpu.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc \
  GFX_MBOX=1 node tools/checkpoints.cjs runs/ckpt/<name> 2e8 6e9
#     expect krnl11# at ic 4045469234; verify the boot log line
#     "gfx coproc: firmware armfw_g12p.bin loaded" before
#     trusting any GPU result. Pack timing tpi1/tpd16 is in
#     the pack (r100); no TPI/TPD env needed.
# (n) the gputest probe (Phase I baseline): restore the shell
#     snapshot, m.queueUartRx('gputest\n'), run 6e8, read UART
#     + g.hw.census(). Current expected result: "gt: dev", then
#     the inflate stall (census delta zero, mailbox 9/8).
# (o) breakpoint probes: tools/rbp.cjs (restore + breakpoint,
#     one pc at a time); tools/wbp.cjs <hexva> <hits> <maxic>
#     for fresh-boot breakpoints (DUMP=x19:0x40, BT=1).
#     Read guest memory with peekQuiet, never readMem.
# (p) GPU firmware alone: GFX_START=1 GFX_ONLY=3e6 \
#       node tools/gfx_run.cjs   (census + unclaimed MMIO)
```

**Cross-checks observed (the recipes are right when these
reproduce):** ksh overlay 1,617 blocks; kb overlay 1,618
blocks; launchd-cache CDHash
`f58dffb1c9fb34458172993315c4589c8f097207` identical for both
overlays (recompute, don't trust); shell 49,968 B, cdhash
`25d384f3fad2fddfe939cb6c4cf653a9ee0326a7` (Muse's r108
build); trust cache 2 entries; kernelcache SHA-256
`2bf684f4…` verified; packcheck 3 copies identical; shell
prompt at ic 4,045,469,234 (Wasm core, kbgpu overlay,
GFX_MBOX=1) on both hosts; JS-core shell at ic 3,275,000,000
(emu.js asymmetries, §1 — a different number for a stated
reason, not a discrepancy).

**Restart resilience (learned twice):** host service restarts
killed boots at ~35 min CPU (2026-12-09, zero UART persisted —
`ksh_boot.cjs` prints nothing until it exits) and at ~3e9
instructions (the m12 boot; checkpoints saved it). Any boot
longer than a few minutes runs detached with UART flushed
periodically and progress markers (icount + rate) appended to
a log file; checkpoint snapshots at intervals the host's MIPS
makes cheap. A boot whose evidence dies with the process is
not evidence.

## Appendix B — repo state and the commits since V6

- **V6's Appendix B** lists the 2026-12-09 commits (the
  r78–r94 era) and the pins at that writing (Muse's copy
  @ `5a29804b`; `main` @ `e53a795f`). V5's Appendix A lists
  everything through 2026-12-08. Neither is reprinted; both
  stay in the repo.
- **2026-12-09 evening → 2026-12-10 on `main`** (subjects as
  committed, oldest first): HANDOFF-V6 itself (`b81e81f3`,
  pushed at the user's explicit order, fetched back
  byte-identical); the r100 tickDiv-16 boot + AGX
  registration check (milestone commit `59ff7c0` per the
  session handoff); `gputest` the Metal client (r101); AGX
  shader ISA decoder (r102) and interpreter (r103); shell
  patched into the saved kb overlay + trust-cache fix (r104,
  `89077f9e`); tiler/fragment/end-of-tile first triangle
  offline (r105, `320bd418`); handoff items 2–4 status
  (`0593545c`); AGX genxml unpacker + texture sampler
  (`c0e16bb8`); g10 reached the shell with the gputest build
  (`a713543c`); r106 gputest dyld abort (`175a8763`); r107
  gputest in-process (`a1368ebf`); the prompt for Muse
  (`27d2049c`); r107 result — Metal device creation hangs
  (`d17758f0`); large phone display page mirroring the live
  screen, PR #8 (`9053c030`).
- **Muse's unpushed records** (local copy only, §4 rule 11):
  STAGE5-LOG r108–r115; the session handoff's CURRENT STATE
  update; probe scripts and snapshots under `runs/`; the
  rebuilt shell (49,968 B), `volumes-kbgpu.overlay`, 2-entry
  `krnl11.tc`; `RUN2-2026-12-09.md` / `RUN3-2026-12-10.md`
  on Muse's side. They land as written when the user says so.
- **Pins:** GitHub `main` head at this writing:
  **`9053c03002355eff05b7455cc4f2d53bac185879`** (2026-12-10
  13:00 UTC, verified via the API while writing). Muse's
  local copy: `d17758f0` + the unpushed records above. The
  tracked-file delta between them is exactly the
  phone-display commit (website only) one way and r108–r115
  the other.
- **Branch note:** Claude's line works on
  `claude/happy-cori-8bd9d7` with every commit also pushed to
  `main` (his handoff's statement). The r94-era "Next action"
  checkout in that handoff is superseded by §8 Phase I.

## Appendix C — the two timelines side by side (updated)

| When | Canonical local line (f-series, local only) | Repo line (Claude; H-/r-series, on `main`) + Muse's rounds |
|---|---|---|
| 2026-11-26 | Commissioned; interpreter/boot frontiers begin | Repo created: web implementation + native apps (V5 App. A Group 1) |
| 2026-11-30 | Frontier 48 (root-device wait); Swift audit: sync through F34 | The site build of this date is the newest core the repo will hold until the rebuild |
| 2026-12-01 | **v1.3 gate: kernel → launchd** | H-series rebuild begins in-repo (GXF, SP banking, PAC, census) and re-meets the v1.3 gate on the repo core |
| 2026-12-02 | (local grind continues; log is the record) | Frontier 49 chain: PMGR/AIC mirrors, RTKit handshake, NVMe model, JIT v1 (V5 App. A Group 2); HANDOFF v2 pushed |
| 2026-12-04 | — | **History re-stamp**: 102 commits preserved, 79 re-stamped, Claude's 23 untouched |
| 2026-12-06 | **f447–f561 mount+write mission complete; f562–f566 mount-phase-2 complete (7 volumes, launchd, FIPSPOST pass); MKB stall proven hard (f567); shell staged (f569/f570/Procursus)** | (repo dormant this day) |
| 2026-12-07 | **SEP session f571–f577: manager registers, session never starts (startProcessor block); SESSION STOP; HANDOFF-V3 pushed** | **r1–r13: rebuild toward f566 — SEP-era core/pack promoted, authored volumes, AES FIFO, GPT synthesis (root mounts, launchd), MDTS 8 (dyld loads); website redesign + README refresh** |
| 2026-12-08 | **Canonical rootfs image deleted for space (re-derived 2026-12-09, §3); website debug redesign + placeholders pushed from the user's side** | **r14–r40: JIT page-boundary fix, fsck fixes, ISAR0; SEP r19–r39 — sepOS BOOTS, data protection PASSES, Data mounts (r35); mount-phase-2 (r36); OS-active (r37); sks framing (r38); wire format decoded (r39); Wasm core lockstep-proven, page default engine; page IPSW disk (r40). HANDOFF-V4 written; HANDOFF-V5 supersedes it** |
| 2026-12-09 | **Rootfs re-extracted + SHA-verified; repo assets rebuilt byte-identically (App. A); Run A stopped at ~260M insns, no verdict; old local repo copies deleted (unique files preserved)** | **Keybag authored → shell at krnl11# with real tools (r60); display path live (framebuffer handover, disp0, IOMFB clock); PMP model done (r78–r90); GPU coproc + real AGX firmware (r79–r83); AGX HW model (r88); IOUAT props (r88/r91/r92); real mailbox handshake (r89/r92b); r93 root cause (mapper wait vs root mount on 1 CPU); r94 tickDiv (first result invalid — wrong engine); speed profile + JIT storm fix (52 MIPS); kinfo lands (Muse's side); user's four directives → HANDOFF-V6, pushed at his order** |
| 2026-12-09 eve → 2026-12-10 | (canonical line unchanged; Phase 0 still owed) | **r100: shell WITH GPU firmware at ic 4,045,469,234, AGXAccelerator + IOSurfaceRoot registered; r101 gputest Metal client; r102/r103 shader ISA + interpreter; r104 shell-in-overlay + 2-entry trust cache; r105 first triangle offline; genxml + texture sampler; r106 dyld abort → r107 in-process → MTLCreateSystemDefaultDevice hangs; MUSE-PROMPT pushed. Muse executes it: r108 hang is NOT the GPU (firmware idle, census zero); r109 sepimg4 authoring gap found+fixed; local shell ic identical to g8/g10; r110–r113 in-kernel zlib decompressor named, input proven valid, decode pathological; r114/r115 JS comparison — verdict (B) shared machine-model/kernel-caller behaviour, Wasm divergence refuted, converter dead (PAC/JOP). Phone display page merged (`9053c030`). This handoff** |
| Next | §6 reconciliation (R2's boot half, A1), then the merged line | §8 Phase I (identify the file, trace the caller, model the missing answer), then Phases II–VIII to the screenshot; Phase V in parallel |

Read the last two rows together: the repo line now has sepOS
booted, the keystore answered, a shell at a prompt, a live
display, a GPU firmware shaking hands with its kernel, an
accelerator registered, an offline pipeline that draws, and a
real Metal client — stopped by one kernel decompression that
never finishes, with the evidence for exactly where it stops
logged on both sides. §8 is the ordered path from that stall
to SpringBoard's screenshot. Neither line's evidence may be
discarded on the way.

---

*End of Handoff V7. The logs are the truth; this file is the map.*
