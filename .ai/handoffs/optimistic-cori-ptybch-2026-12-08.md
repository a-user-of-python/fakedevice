# Handoff: claude/optimistic-cori-ptybch (2026-12-08)

## Status
- DONE: website boots from the user's dropped IPSW. The root disk is read on demand from the IPSW's
  rootfs dmg (build/udif_disk.js). Verified 2026-12-08: headless Chromium (Playwright) with test.ipsw;
  4467 reads, all volumes mount, userspace runs, 24.7G instructions, no page errors.
- DONE: deferred NVMe reads. The NVMe device calls m.hostStop() (core status -> wfi) when a read goes
  pending; the run wrapper in attachDevices resumes the core once the read lands. Verified 2026-12-08 in
  Node with every first read deferred: 492 deferred reads, root mounts. Logged as r40 in build/STAGE5-LOG.md.
- DONE: the website authors the Preboot/Data/xART/Hardware volumes. tools/make_overlay_patch.py builds
  build/volumes.fdop (65 KB, only our own bytes). build_site.mjs embeds it as VOLUMES_FDOP_B64, and the page
  applies it with applyVolumesPatch over the IPSW image. SEP img4 = our prefix + the IPSW's own IM4P +
  our IM4M suffix.
- CURRENT STOP, Node and web alike: MKB_INIT can't open /private/var/keybags/systembag.kb, then panics
  with "tears in rain". Earlier lines: "failed to negotiate, defaulting to v1" and
  "failed to create refkey -536870212".
- NOT STARTED: real sks replies; authoring systembag.kb; items 3–6 (daemons, bash in a trust cache,
  dropbear, speed: lazy flags and a JIT rebuild).

## Decisions
- Never host Apple bytes. The website rebuilds Apple-derived data from the user's IPSW: the volumes are a
  diff patch and the SEP comes from the IPSW. Why: hard rule.
- Never patch kernel state; fix only the environment. The SEP model keeps real, persistent state.
- Chromium speed ≈ Node (about 40M insn/s), so further gains need core work (item 6), not page work.

## Changes
Branch claude/optimistic-cori-ptybch = main = 8c8cac1 (both pushed). Key files: build/devices.js (sepOS,
makeNvme, attachDevices run wrapper), build/udif_disk.js, build/emu.js and build/wasm_machine.cjs
(setStatus), build/build_site.mjs, docs/index.html, tools/make_overlay_patch.py, build/volumes.fdop.

## Verification
- Chromium run: test script at /tmp/claude-0/s/109349547194/scratchpad/pgipsw2.cjs (scratch, may be gone).
  It loads docs/index.html, drops runs/ipsw/test.ipsw (gitignored) and prints status and the UART tail.
- UNVERIFIED: an IPSW other than 18H17 (applyVolumesPatch skips if the SEP IM4P size differs);
  Firefox/Safari; the JS (non-wasm) engine on the website with deferred reads.

## Blockers
- None external. Apple files live only locally in the gitignored kernelcache/, rootfs/ and runs/. A fresh
  container lacks them: the user must supply the IPSW (the kernelcache, rootfs image and SEP are extracted
  from it).

## Next action
Implement the sks (EP 8) replies in build/devices.js sepOS() `sks(...)` per the codec at kernel 0x…907b548:
reply frame = same op, tag|0x80, byte3 = status, bytes 6–7 = reply length written to the OOL out-buffer
(oolPA(8,'out')); reply items = 0x50 header, u32 status, u64 at ctx+112, buffer at ctx+120/128.
Start with op1 (negotiate) and op2/op3 (refkey). Then author /private/var/keybags/systembag.kb in
tools/author_volumes.py, regenerate rootfs/volumes.overlay and build/volumes.fdop
(tools/make_overlay_patch.py), run `node build/build_site.mjs`, and log r41.
Rules: git ls-files has no Apple binaries; grep the diff for personal info; commit footer as in prior
commits; push to the branch and main.

## Skills Review
- ⚠️ verification: the Chromium result came from a headless test, not a manual click-through.
- ✅ git: tree clean, branch == main.
- ⚠️ environment: the Playwright test scripts live only in the scratchpad. Move them into tools/ next session.
