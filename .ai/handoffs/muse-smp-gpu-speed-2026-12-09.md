# Handoff: iPhone 11 emulator — more CPU cores, GPU rendering, speed (2026-12-09)

Repo `a-user-of-python/fakedevice`, branch `claude/happy-cori-8bd9d7`. Every commit is also pushed to `main`.
HEAD is `702f408` (as of 2026-12-09; re-verify with `git fetch && git log --oneline -3 origin/main`).
Goal from the owner: boot to a real SpringBoard UI. No faking: emulate hardware and fix the environment, never patch kernel or firmware state.

## Hard rules (owner's, standing)
- Never commit Apple binaries. `runs/` is git-ignored, including the GPU firmware `runs/agx/armfw_g12p.*`. Check `git ls-files` before committing.
- Device-tree data is mirrored verbatim through `mkmirror.py`. Values iBoot would fill in are added as CHOSEN, each with a note. Never invent ADT data.
- Before every run, log the hypothesis and prediction in `build/STAGE5-LOG.md` (entries rNN; the latest is r94).
- Pack edits: keep 3 copies identical (`build/translator-pack-iphone11.json`, `docs/translator-pack-iphone11.json`, and the `BUILTIN_PACK` line 25 of `build/boot.js`), then run `cd build && node packcheck.mjs`.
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

## Next action
```bash
cd /home/user/fakedevice && git fetch && git checkout claude/happy-cori-8bd9d7 && git pull
export OVERLAY=$PWD/rootfs/volumes-kb.overlay EXTRA_TC=$PWD/shell/out/krnl11.tc GFX_MBOX=1 TPI=1 TPD=4
# r94 test (the scratch script may be gone; it was: snap.cjs machine, run to 6e9 in 5e6 steps, stop on "panic(" or "krnl11#", write runs/r94.uart.txt)
```
Then: if r94 passes (no "Timed out waiting", no panic, the crashlog request is answered), record r94 in STAGE5-LOG and decide on the `tickDiv` default. Otherwise start workstream 1 (SMP).

## Unverified
- The r94 outcome.
- The JIT UART divergence.
- The SEP keystore selector-101 fix (commit 2fa1575): the trigger was never reproduced.
- With the ksh overlay (rather than the kb overlay) the boot panics in AppleSEPManager `xart_shtdwn_vol_unmount`. Whether that predates these changes is unknown.
- The SGX ID's fragment-unit count (CHOSEN 4, taken from M1).

## Skills Review
- ⚠️ git-sync: the work was pushed straight to main per the owner's instruction. Many "WIP snapshot" commits were forced by a stop hook while agents were mid-edit; the history is noisy but builds.
- ⚠️ orchestration: parallel agents shared one worktree and swept up each other's changes. In future give each agent its own worktree.
