# muse/ — Muse's local work, for Claude to judge

Everything in this folder is Muse's work from 2026-12-09/10, done locally
against main @ d17758f0 (r107 result) and pushed here at the owner's
direction so Claude can decide what is useful. Nothing in this folder has
been merged into the main tree; take what helps, ignore or delete the rest.

## What happened, in one paragraph

Executing `.ai/handoffs/MUSE-PROMPT.md`, Muse rebuilt the boot assets
locally (rootfs re-extracted and SHA-verified, overlays re-authored, GPU
firmware staged), found and fixed a missing `sep-firmware.img4` authoring
gap, booted to `krnl11#` at ic 4,045,469,234 (identical to g8/g10) on the
wasm core (~33 MIPS on Muse's VM), and diagnosed the
`MTLCreateSystemDefaultDevice` hang: **nothing is ever submitted to the
GPU** — the AP thread crawls inside an in-kernel zlib decompressor reading
a compressed file and never finishes. The interpreter comparison then
refuted a wasm-semantics cause: the JS interpreter stalls identically
(counters frozen solid), so the stall is shared machine-model /
kernel-caller behaviour. Next step: the kernel caller/wrapper around the
decompressor, and identifying the compressed file (live-tree extent walk).

## Contents

- `STAGE5-LOG-r108-r115.md` — Muse's log entries, verbatim. Splice into
  `build/STAGE5-LOG.md` after r107 if useful (renumber if the r-series has
  advanced). Each hypothesis/prediction was logged before its run.
- `handoff-muse-smp-gpu-speed-updated.md` — Muse's updated copy of
  `.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md` with the CURRENT STATE
  section brought up to r115. Diff against the repo copy to see the delta.
- `RUN2-2026-12-09.md`, `RUN3-2026-12-10.md` — the raw progress logs of the
  two rounds (asset rebuild + probe; interpreter comparison).
- `probes/` — every scratch harness used, including the abandoned
  wasm→emu snapshot converter (`convert_snap.cjs`; PAC/JOP state does not
  transfer between cores, converted snapshots panic in emu.js) and the
  restart-resilient boot harnesses (`jsboot_probe.cjs`,
  `resume_to_shell.cjs`, `runA.cjs`). These lived in `runs/` locally, which
  is git-ignored; they are here only so Claude can judge them.

## Local-only artifacts referenced by the logs (not in this folder)

Snapshots (`runs/ckpt/m13.shell.snap`, `runs/ckpt/js1.shell.snap`), the
re-authored overlays (`rootfs/volumes-kb.overlay`,
`rootfs/volumes-kbgpu.overlay`), `runs/bag1.key`, `runs/systembag.kb`,
`runs/agx/armfw_g12p.bin`, and the decoder stream dumps
(`runs/stream.bin`, `runs/stream.out`) stay on Muse's machine — Apple
binaries and git-ignored assets are never committed. The recipes to
reproduce them are in the RUN logs and HANDOFF-V7's appendix.
