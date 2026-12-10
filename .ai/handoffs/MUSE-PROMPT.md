# Prompt for Muse (copy everything below the line)

---

You are continuing the iPhone 11 (A13/t8030) emulator in `a-user-of-python/fakedevice` (work on `main`). Goal: boot to a
real SpringBoard UI, with GPU rendering done by our emulated Apple GPU hardware. No faking frames, kernel or firmware
state: emulate hardware, fix the environment only.

First read, in order:
1. `.ai/handoffs/muse-smp-gpu-speed-2026-12-09.md`: the "CURRENT STATE" section (items 1-5 and numbered next steps) and the hard rules.
2. The end of `build/STAGE5-LOG.md` (r100 to r107).

Where things stand:
- The boot reaches the `krnl11#` shell with the real GPU firmware, and AGXAcceleratorG12P and IOSurfaceRoot are
  registered (r100). The pack timing is 16 instructions per timer tick.
- The GPU model pieces exist and are tested offline:
  - build/agx_isa.js: shader decoder and encoder from Mesa AGX2.xml; 555/555 reference cases pass.
  - build/agx_usc.js: shader interpreter.
  - build/agx_raster.js: tiler, fragment and end-of-tile; a first triangle is in docs/agx-first-triangle.png.
  - build/agx_genxml.js: unpacks the state structs.
  - build/agx_tex.js: texture sampling.
- Not done:
  - Completing GPU work (the command processor).
  - Turning iOS command buffers into rasterizer calls.
  - Display output.
  - SpringBoard.
- Latest blocker: the `gputest` shell builtin (a Metal client, shell/gpu.h) hit a dyld assertion when it ran in a forked
  child (r106). r107 runs it in-process instead. Boot g11 (`runs/ckpt/g11.*`) was started to test it.
  - UPDATE: the r107 fix worked (no dyld assert); MTLCreateSystemDefaultDevice now hangs, so find what it waits on first.
  - If `runs/ckpt/g11.shell.snap` exists, restore it, type `gputest` with `m.queueUartRx('gputest\n')`, and run about
    6e8 instructions.
  - If it still asserts, build gputest as a normal libSystem program. It has to replace an unused file, because the
    System volume's directory leaves are full.
  - Then do steps a-c in the handoff.

Rules (from the owner):
- Never commit Apple binaries; `runs/` and `rootfs/` are git-ignored.
- Before each run, log the hypothesis and prediction in STAGE5-LOG.
- Pack edits go to all 3 copies, then run `cd build && node packcheck.mjs`.
- The shell must stay at or under 50320 bytes (tools/ksh_into_overlay.py), and krnl11.tc needs the launchd cache cdhash.
- Boots take about an hour to reach 4e9 instructions. Use the snapshots: tools/checkpoints.cjs, restore in 0.4 s.
- Push to main often, and keep the handoff's CURRENT STATE section updated every time.
