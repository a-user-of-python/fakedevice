# Handoff: iPhone 11 emulator — more CPU cores, GPU rendering, speed (2026-12-09)

Repo `a-user-of-python/fakedevice`, branch `claude/happy-cori-8bd9d7`. Every commit is also pushed to `main`.
HEAD is `702f408` (as of 2026-12-09; re-verify with `git fetch && git log --oneline -3 origin/main`).
Goal from the owner: boot to a real SpringBoard UI. No faking: emulate hardware and fix the environment, never patch kernel or firmware state.

## CURRENT STATE (updated 2026-12-10, keep this section current)
- HEAD: see `git log --oneline -3 origin/main`. Latest milestone commit 59ff7c0 (r100).
- r100: with pack timing ticksPerInsn 1, tickDiv 16 (384M insn per guest second) and GFX_MBOX=1, the boot reaches
  krnl11# (ic 4.05e9) with the REAL GPU firmware running on the emulated gfx coprocessor. The 20 s
  waitForAccelerator panic is gone. Snapshot: runs/ckpt/g8.shell.snap (git-ignored; regenerate with
  `GFX_MBOX=1 node tools/checkpoints.cjs runs/ckpt/g8 2e8 6e9` plus OVERLAY/EXTRA_TC env, ~1 h).
- r98/r99 "handoff clobbered" was a script bug (see STAGE5-LOG r99 CORRECTION). Ignore it.
- Owner's ordered TODO (items 1-5), status:
  0. DONE: from the g8 shell, IOCoreSurfaceRoot and AGXAcceleratorG12P_B0 are registered (ioreg -r -d 1 -c IOGPU).
  1. GPU command queue, completing each job straight away so nothing hangs: IN PROGRESS (r101).
     Test client: `gputest` builtin in krnl11-sh (shell/gpu.h, Metal via dlopen; `gputest clear` = 64x64 clear pass).
     Boot for it: overlay rootfs/volumes-kbgpu.overlay = `python3 tools/ksh_into_overlay.py rootfs/volumes-kb.overlay <f45cc0d ksh: git show f45cc0d:shell/out/krnl11-sh> shell/out/krnl11-sh rootfs/volumes-kbgpu.overlay` (a fresh overlay also works if made with author_volumes -> author_effaceable -> author_launchd_cache.cjs, and shell/build.sh then puts that cdhash in krnl11.tc; the old recipe was `python3 tools/author_volumes.py rootfs/rootfs-18H17.img
     rootfs/volumes-gpu.overlay --systembag runs/systembag.kb --krnl11-sh shell/out/krnl11-sh` then `python3 tools/author_effaceable.py rootfs/volumes-gpu.overlay --bag1-key-out runs/bag1.key`, else MKB_INIT reboots to recovery), EXTRA_TC shell/out/krnl11.tc,
     GFX_MBOX=1; checkpoints runs/ckpt/g9.*. Type with scratch-style script: restore g9.shell.snap, m.queueUartRx('gputest\n'),
     run, print UART; then dump g.hw.census() (build/agx_hw.js) to see which sgx registers the firmware pokes on submit. Earlier check from the g8 shell:
     `ioreg -l | grep -E "AGXAccelerator|IOSurfaceRoot"` (type with m.queueUartRx, see build/wasm_machine.cjs:210).
  2. Tiler: CORE DONE offline (build/agx_raster.js, r105). Missing: the VDM command-stream front end (needs captured G12 cmdbufs).
  3. Shader ISA interpreter: DONE for ALU/control flow/memory/tile/varyings (build/agx_isa.js decoder+encoder from Mesa AGX2.xml, 555/555 cases; build/agx_usc.js interpreter; tests tools/agx_isa_test.cjs, tools/agx_usc_test.cjs). Missing: texture sampling (smpf/smpi), atomics, G12 encoding check.
  4. Per-tile output / first triangle: DONE offline (tools/agx_raster_test.cjs -> docs/agx-first-triangle.png). Missing: hook to real PDM/end-of-tile programs from iOS command buffers.
  5. backboardd + SpringBoard: NOT STARTED (workstream 4 below).
- NEW (end of session 2026-12-10): build/agx_genxml.js unpacks Mesa cmdbuf.xml structs (build/agx/cmdbuf.xml, MIT);
  build/agx_tex.js samples Texture descriptors (linear/twiddled, nearest/bilinear; tested on an 8x8 twiddled image).
  smpf/smpi are NOT yet wired into agx_usc.js: add a `sample` hook like `tile`/`varyings`.
- g10 REACHED krnl11# at ic 4045469234 (runs/ckpt/g10.shell.snap saved, local only). Boot g10 (`runs/ckpt/g10.*`, overlay rootfs/volumes-kbgpu.overlay, EXTRA_TC
  shell/out/krnl11.tc with 2 entries, GFX_MBOX=1). If runs/ckpt/g10.shell.snap exists: restore it, type `gputest`
  (m.queueUartRx('gputest\n')), run ~1e9, read UART and g.hw.census() (dev gfxCpu .hw). Expected: hang in
  waitUntilCompleted. Then NEXT STEPS in order:
  0. r107 FIXED the dyld assertion (gputest runs in-process). Now MTLCreateSystemDefaultDevice never returns (3e9 insns): find what it waits on, from g11.shell.snap (STAGE5-LOG r107 result).
  a. From the census/mailbox log, find how the firmware starts work on the GPU (sgx register writes) and model
     completion (busy bit clear + IRQ to the coprocessor + stamp write) so gputest prints "gt: done". (item 1)
  b. Dump the command buffer the firmware hands the hardware; parse with agx_genxml (VDM/PDM/CDM words) and feed
     agx_raster.js. Run `gputest clear` and check the 64x64 texture becomes (0,128,255). (items 2-4 on real data)
  c. Display: send the composited framebuffer to the screen model; then backboardd/SpringBoard (item 5).
- UPDATE (Muse, 2026-12-09 evening, LOCAL ONLY -- not pushed, per owner's no-push rule for Muse):
  step 0's question is answered -- MTLCreateSystemDefaultDevice does NOT wait on the GPU at all.
  - r108: hang reproduced from a fresh local shell snapshot (runs/ckpt/m13.shell.snap; krnl11# at ic
    4,045,469,234, IDENTICAL to g8/g10, so the locally re-authored overlay chain is equivalent). During
    the hang the gfx coproc sits at WFI (pc 0xffffff8000030b50), the AGX census delta is ZERO registers,
    mailbox a2i/i2a counts frozen (9/8). No submission ever reaches the firmware. Steps a-c are premature:
    there is nothing to model completion for yet.
  - r109: the local boot first panicked in data-protection (exit 5): the personalized SEP image was
    missing from Preboot because rootfs/sep/sep-firmware.img4 had never been authored locally
    (author_volumes only places it if that file exists). Fixed with tools/author_sepimg4.py; the
    effaceable key file was reused unchanged, so runs/systembag.kb stayed valid.
  - r110-r113: the AP thread is in the KERNEL, in an in-kernel Huffman/FSE decompressor
    (0xfffffff00953e50c family), called from a kext via the syscall path during device creation. Its
    input is a VALID zlib stream (78 5e ...): dumped from guest memory, host zlib decompresses it cleanly
    to exactly 65536 bytes of ARM64 code -- one 64 KiB chunk of a compressed (decmpfs-style) file; the
    stream's byte pattern occurs exactly once in the base container (offset 0x1a64f786d). The decoder is
    not a true fixed point (state counters grow between catches 2e8 insns apart) but progresses at a
    pathologically slow/repetitive rate and never finishes the file in 6e8 insns here (3e9 on r107's
    host). Not corrupt input, not the GPU model, not the overlay.
  - r114/r115 DONE (2026-12-10, Muse local): the JS-interpreter comparison ran. A wasm->emu snapshot
    converter was built and abandoned (converted state panics in emu.js: "JOP Hash Mismatch" -- PAC/JOP
    state does not transfer between cores), so a full JS boot ran instead: krnl11# at ic 3275000000,
    0.811 MIPS (shell ic differs from wasm's 4045469234: emu.js has no GPU coprocessor and no
    setTickDiv, so its timer ticks 16x faster per insn). The 6e8-insn gputest probe stalls
    identically ("gt: dev", then nothing); r113-style decoder catches 2.008e8 insns apart show the
    counters FROZEN (+0x20 0x48578->0x48578, +0x28 0x32c->0x32c, input cursor pinned, output fill
    0->0) -- even less progress than the wasm core's creep. VERDICT: (B) shared machine-model /
    kernel-caller behaviour; a wasm-core semantics divergence is REFUTED. Next: the kernel
    caller/wrapper around the decompressor (note +0x8 halving 0x10000->0x8000 between catches --
    a retry with a smaller chunk?) and identifying the compressed file by live-tree extent walk.
  - Also open: the chunk's container block (0x1a64f78) is covered by NO System-volume file extent in
    rootfs/sysrecs.pkl, so the compressed file's name is still unresolved from the authoring-side dump.
  - STAGE5-LOG r108-r114 (local) hold the full evidence; probe scripts are runs/probe*.cjs (local).
- Quick tools: tools/checkpoints.cjs (save .snap every N insns), tools/rbp.cjs (restore + breakpoint, one pc at a time),
  tools/snaptest.cjs. Restore costs 0.4 s; never re-boot from zero for a probe.

## Hard rules (owner's, standing)
- Never commit Apple binaries. `runs/` is git-ignored, including the GPU firmware `runs/agx/armfw_g12p.*`. Check `git ls-files` before committing.
- Device-tree data is mirrored verbatim through `mkmirror.py`. Values iBoot would fill in are added as CHOSEN, each with a note. Never invent ADT data.
- Before every run, log the hypothesis and prediction in `build/STAGE5-LOG.md` (entries rNN; the latest is r94).
- Pack edits: never put Apple data in the pack (build/PACK.md, `fromIpsw`); keep 3 copies identical (`build/translator-pack-iphone11.json`, `docs/translator-pack-iphone11.json`, and the `BUILTIN_PACK` line 25 of `build/boot.js`), then run `cd build && node packcheck.mjs`.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01228W8aRh2p4PmvyTS7Y4Kg`. Never put model names in commits.
- The owner is watching usage: use sub-agents sparingly.

## Tools
- `tools/dis.py <hexva> <n>` disassembles the kernelcache. It drifts over long ranges, so start each read at a function's entry.
- `tools/wbp.cjs <hexva> <hits> <maxic>` runs a fresh boot to a breakpoint. Set `DUMP=x19:0x40` to dump memory and `BT=1` for a backtrace. First run `export OVERLAY=$PWD/rootfs/volumes-kb.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc`.
- `tools/gfx_run.cjs`: runs the GPU firmware alone (`GFX_START=1`).
- A boot takes about 15–40 minutes of wall time per 1e9 instructions, so run boots in the background.

## Status
- DONE, verified by full boots this session:
  - The power-management coprocessor model (PMP: READY/ACK, descriptor tables, type-2 command replies, with cmds 14–16 fire-and-forget) gets the display driver (IOMFB) past `power_up_ctrl_cpu`. The boot reaches launchd. The rNN entries r78–r90 hold the details.
  - The memory-cache-controller way model, the `/pram` node, and the mcc device mirror.
  - The AGX (GPU) driver now probes and starts:
    - The SGX ID registers come from the kernel's own supported-chip table (G12P B0) (r91).
    - iop-gfx-nub has `pre-loaded`/`region-*` (CHOSEN) (r92).
    - The IOUAT iBoot properties and the GUAT pmap-io-ranges are added.
  - The real GPU firmware runs on a second emulated CPU context (`build/coproc.js`) with a hardware model (`build/agx_hw.js`, plan in `build/AGX-HW.md`). A real two-way mailbox (`wireMailbox`, opt-in with `GFX_MBOX=1` or `gfxCoproc.realMailbox`) carries the full RTKit handshake with the kernel's RTBuddy(GFX): HELLO v11 → EPMAP → STARTEP ep1 (r93).
  - The normal boot (without GFX_MBOX) reaches `krnl11#` at about 4.03e9 instructions (the agent's run, r93).
- BLOCKER (r93): with GFX_MBOX=1 the firmware asks for its crashlog buffer (ep1 `0x0010_2000_0000_0000`). The AP answers through AGXArmFirmwareMapper, which waits up to 20 s of guest time for the accelerator handle (0x…93222a0). AGX start publishes that handle only after IOSurfaceRoot starts, and IOSurfaceRoot needs root mounted. At 4 ticks per instruction, 20 s is about 120M instructions, and the wait times out about 8M instructions too early. Cause: guest time runs about 1000× faster per instruction than on a 6-core A13, and only one CPU is emulated.
- IN PROGRESS (r94): a fractional timer rate was added. The counter advances tpi/tpd ticks per instruction; set `pack.timing.tickDiv`, or the env vars `TPI`/`TPD`. The default is unchanged. Test run: `GFX_MBOX=1 TPI=1 TPD=4 node <scratch>/r94.cjs`, which writes `runs/r94.uart.txt`. Its result was UNKNOWN at handoff and the run may have died with the old container. Re-run it.
- NOT STARTED: SMP (more CPU cores), GPU rendering (command processor, tiler, shader ISA), and the faster JIT.

## Workstreams for the next session

### 1. More CPU cores (SMP): the structural fix for the timing blocker
- The real ADT says 6 CPUs (`#main-cpus` 6). We currently boot one AP core, plus the GPU coprocessor context.
- The infrastructure already exists: `wasm/src/lib.rs` has CpuCtx, `krnl_ctx_swap`, `krnl_ctx_id` and `krnl_ctx_reset` (built for the coprocessor), and `build/wasm_machine.cjs` has swapCtx and runCoproc.
- Plan:
  1. Mirror the `/cpus` nodes verbatim (mkmirror.py).
  2. Model the secondary-core start path: the kernel writes the start address through the PMGR `cpu-start` registers (or the IORVBAR/RVBAR mechanism for t8030); find it via `machine_cpu_start` / `ml_processor_register`.
  3. Give each core its own MPIDR and banked sysregs (TPIDR_EL1 etc.), and its own timer.
  4. Implement AIC per-CPU delivery and IPIs (AIC v1 has IPI registers; the kernel uses fast-IPI sysregs on A13 `S3_5_C15_C0_0`/`_1`, so check what it uses).
  5. Run the cores round-robin in slices. Keep everything deterministic.
- Verify: the kernel prints its CPU count (the `ml_` log) and `sysctl hw.ncpu` = 6 from the shell. The boot still reaches `krnl11#`. Then rerun the GFX_MBOX=1 boot: the mapper should get its handle in time.

### 2. GPU rendering
- Read `build/AGX-HW.md` first. It holds the staged plan S0–S7: mailbox done, page tables and init data, power states, the command processor (complete jobs instantly first), the tiler, the shader interpreter (the AGX ISA from Mesa's asahi docs; A13 is an older generation than M1, so verify encodings), the fragment and end-of-tile stores, and a first triangle checked by dumping the render target.
- Order: clear the r93 blocker (workstream 1 or r94), then follow the firmware's SGX register accesses (`gfx_run` prints unclaimed accesses) to drive S2/S3.
- The no-faking rule applies. The owner also rejected using QuartzCore's software renderer as the path (it was offered on 2026-12-09 and not accepted).

### 3. Speed (target from the owner: about 500 MIPS; a boot runs at about 63 MIPS today)
- The profile (in STAGE5-LOG, by the speed agent): 91% of instructions run in predecoded blocks averaging 4.6 instructions; 70% of time is the dispatch loop; host calls take under 1%; NEON is about 10%.
- The existing per-page JIT is slower (15–19 MIPS) because compiling costs about 2 ms per page. `build/lockstep_jit.cjs` showed JIT and interpreter stay lockstep-equal to 1.3e9 in 100k chunks, so the earlier UART difference may come from how runs are sliced. That still needs checking.
- Plan: trace/superblock JIT for hot code only, batching many traces into each wasm module, guest registers in locals, chained traces, SIMD for bulk memory ops and NEON. Turn it on by default only when lockstep-equal and faster. Measure with `build/prof_wasm.cjs` on a frozen worktree (other work changes the boot).

### 4. SpringBoard (userland), the end goal
Order of dependencies, from boot to pixels:
1. **Kernel graphics stack up.** IOMFB (display) already loads. AGX must reach "accelerator registered" (workstreams 1 and 2). Then IOSurfaceRoot, IOGPU and AGXAccelerator user clients exist. Check with `ioreg -l | grep -E "IOSurfaceRoot|AGXAccelerator|IOMobileFramebuffer"` from the krnl11 shell.
2. **Launchd boots the real system, not just the test shell.** Today boot reaches `krnl11#` (the kb overlay, `shell/out/krnl11.tc`). SpringBoard needs the full launchd job set: the shell overlay must not replace launchd's normal daemons. Find which LaunchDaemons the overlay disables, and re-enable them in order. Watch for daemons that crash on missing hardware (keybagd/SEP, mobileactivationd, baseband `CommCenter`, `wifid`, `locationd`, `aggregated`).
   - SEP keystore: the selector 101 (absinthe) fix is in commit 2fa1575, unverified. Other SEP/keystore failures are likely when daemons unlock or create keybags.
   - Activation / Setup.app: a fresh device boots into Setup, not SpringBoard. Note what MobileActivation and purplebuddy state the rootfs has. Do NOT fake activation records; treat the finding as a blocker and report it to the owner.
3. **backboardd** (the window server, part of BackBoardServices/QuartzCore) opens IOMFB (the framebuffer) and the GPU through IOSurface and Metal/AGX. It is the first process that needs a working GPU. Its log is `log stream --process backboardd`, or its stderr through the UART if piped. The first expected blockers: Metal device creation (AGX user client calls, i.e. firmware command submission in workstream 2, S3), and the display's IOMFB swap and vsync interrupts (disp0 model).
4. **SpringBoard** starts from launchd (`com.apple.SpringBoard`) once backboardd is up. It also needs FrontBoard, `assertiond`/`runningboardd`, `cfprefsd`, `lsd` and `installd`, and the app icons on disk.
5. **Screenshot.** The IOMFB-composited frame reaches the emulator's Screen panel through the disp0 framebuffer model (check how docs/index.html draws disp0 scanout). Capture it from the page or from a framebuffer dump. It must show real composited pixels.

Decisions already made by the owner: no faking anything (activation, frames, kernel state). The QuartzCore CPU/software render path was offered on 2026-12-09 and not accepted (the owner wants the GPU path). The owner wants SpringBoard as fast as possible: parallelise steps 2–3 (daemon bring-up) with GPU work when usage allows.

## Next action
```bash
cd /home/user/fakedevice && git fetch && git checkout claude/happy-cori-8bd9d7 && git pull
export OVERLAY=$PWD/rootfs/volumes-kb.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc GFX_MBOX=1 TPI=1 TPD=4
node tools/r94_boot.cjs   # MAX=6e9 default; stops on panic or krnl11#; writes runs/r94.uart.txt
```
Then: if r94 passes (no "Timed out waiting", no panic, the crashlog request is answered), record r94 in STAGE5-LOG and decide on the `tickDiv` default. Otherwise start workstream 1 (SMP).

## Unverified
- NEW (2026-12-09, reported by the JIT agent, unverified by me): a normal boot with ksh_boot.cjs and the kb overlay reaches krnl11#, then panics with "UAT PPL: Invalid microPPL magic". Suspect: the IOUAT iBoot props and GUAT pmap-io-ranges added in r91/r92 (the handoff page at 0x91200c000 starts zeroed; the PPL may expect iBoot-written magic). Check this FIRST, because it affects the default boot.
  - Static lead (2026-12-10): the panic string is used in __PPLTEXT at 0x…9979dfc. Every later UAT PPL call checks that handoff+8 == 0x4b1d000000000002 (the magic the PPL writes into gfx-handoff-base during IOUAT init, 0x…9979470). So either the init never wrote it (check that the init returned success), or something later overwrote the handoff page at 0x91200c000. Candidates: the coproc/GPU firmware loader, or a firmware write through a wrong UAT mapping. First check: a watchpoint or breakpoint on PA 0x91200c008 writes.
- JIT (commit 5a29804): lockstep-equal with the interpreter to 1.3e9. Per-page generations stopped a recompile storm (14 → 52 MIPS), but it is still slower than the interpreter (about 70). Opt-in with KJIT=1. The trace rewrite (workstream 3) is not started.
- CORRECTION (2026-12-10): the r94 result below was INVALID. tools/r94_boot.cjs did not set CORE=wasm, so it ran the JS engine (emu.js), which has no coprocessor context and no tickDiv. With the wasm core (tools/checkpoints.cjs, GFX_MBOX=1 TPI=1 TPD=4) the mapper still times out: panic at 9.35e8, "Timed out waiting for AGXArmFirmwareMapper accelerator handle". Likely reason: WFI idle-skip jumps guest time straight to the 20 s deadline whatever the rate. ~~r94 reaches krnl11# with no timeout~~
- The r94 outcome.
- The JIT UART divergence.
- The SEP keystore selector-101 fix (commit 2fa1575): the trigger was never reproduced.
- With the ksh overlay (rather than the kb overlay) the boot panics in AppleSEPManager `xart_shtdwn_vol_unmount`. Whether that predates these changes is unknown.
- The SGX ID's fragment-unit count (CHOSEN 4, taken from M1).

## Skills Review
- ⚠️ git-sync: the work was pushed straight to main per the owner's instruction. Many "WIP snapshot" commits were forced by a stop hook while agents were mid-edit; the history is noisy but builds.
- ⚠️ orchestration: parallel agents shared one worktree and swept up each other's changes. In future give each agent its own worktree.
