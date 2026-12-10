# STAGE5-LOG entries r108–r115 (Muse, local runs 2026-12-09/10)

Extracted verbatim from Muse's local build/STAGE5-LOG.md. These entries were written
locally and never pushed; splice them into build/STAGE5-LOG.md after r107 if useful,
renumbering if the r-series has advanced since.

## r108: what MTLCreateSystemDefaultDevice waits on (Muse, local run)
Context: r107 result -- in-process gputest prints "gt: dev", then MTLCreateSystemDefaultDevice never returns
(3e9 insns, Claude's host). Hypothesis: device creation opens the AGXAccelerator user client and the AGX Metal
driver's device-init path makes a synchronous request that the kernel AGX driver forwards to the gfx firmware over
the RTKit mailbox; the firmware, while servicing it, polls a hardware status in the SGX register model
(build/agx_hw.js) that the model never changes (or waits for a completion/IRQ the model never raises), so the
firmware never replies and the AP thread sleeps indefinitely inside the user-client call. The wait is on the
firmware side, not an AP-side spin. Prediction: (1) from a shell snapshot, `gputest` prints "gt: dev" and no
"device 0x" line within ~6e8 insns (hang reproduced); (2) the AP shell thread is blocked in the kernel, not
spinning in userspace; (3) the gfx coproc loops in a tight region and g.hw.census() deltas show one SGX register
(or a small set) read repeatedly with no forward progress -- that register is the missing model behaviour.
Refutation: if the AP thread instead spins in userspace polling a shared-memory stamp, the census stays static
and the AP PC sample shows a userspace poll loop. Plan: build current shell (r107 in-process gputest), patch into
the saved kb overlay (volumes-kbgpu.overlay), tc with shell + launchd-cache cdhashes, one wasm-core boot with
checkpoints to a local shell snapshot, then probe by snapshot restore only.

## r109: data-protection panic on the local kb overlay -- missing sep-firmware.img4 in Preboot (Muse)
Local boot (wasm core, volumes-kbgpu.overlay from the locally authored kb overlay) panicked at ic 2075469234:
"boot task failure: data-protection - exited due to exit(5)". UART: init_data_protection cannot open
/private/preboot/<BMH>/usr/standalone/firmware/sep-firmware.img4 (errno 2), "rejecting zero-byte firmware",
"auto load failed". Cause: author_volumes.py places the personalized SEP image into Preboot only if
rootfs/sep/sep-firmware.img4 exists at authoring time (tools/author_sepimg4.py output); the local authoring
never created it, so both local overlays lack the file. This is an authoring omission, not a keybag problem
(effaceable INIT found generation 1; Gigalocker init completed). Fix: author_sepimg4.py from the local
sep-firmware.n104.RELEASE.im4p, re-author the kb overlay (author_volumes -> author_effaceable, reusing the
existing runs/bag1.key so runs/systembag.kb stays valid -> author_launchd_cache), re-swap the current shell
with ksh_into_overlay. Prediction: data-protection passes, boot reaches krnl11# at ~4.05e9 as in r100/g10.

## r109 result: krnl11# reached on the re-authored local overlay
Boot (wasm core, GFX_MBOX=1, volumes-kbgpu.overlay with the re-authored kb base): data-protection passes;
the shell prompt appears at ic 4045469234 -- the same icount as g8/g10, so the local overlay chain is
equivalent to the saved one. Local shell snapshot: runs/ckpt/m13.shell.snap (via m12 checkpoints + resume
after a host restart killed the first attempt at ~3e9). Next: the r108 probe from that snapshot.

## r108 result: hang reproduced; the wait is NOT a firmware round trip
Probe from runs/ckpt/m13.shell.snap (restore, `gputest`, 6e8 insns): UART shows "gt: dev" and nothing after --
hang reproduced. But the firmware side is completely quiet: gfx pc constant 0xffffff8000030b50 (WFI), gfx icount
+1 per 2e7 AP insns (wake checks only), AGX census delta ZERO registers, mailbox a2i 9->9 / i2a 8->8 (no new
messages). The AP stays 'ready' with idleSkip frozen: runnable work exists the whole time, pcs sample across
kernel and userspace (dyld-cache range). So MTLCreateSystemDefaultDevice waits on the AP side only; no
submission ever reaches the firmware. r108's firmware-poll hypothesis is REFUTED. Next: PC histogram + backtrace
of the spinning thread, plus AP-side gfx device log deltas, to name the exact wait (probe2, r110).

## r110: name the AP-side wait inside MTLCreateSystemDefaultDevice
Hypothesis: the gputest thread spins in a bounded set of userspace/kernel pcs (a poll or retry loop), because the
AP never idles and nothing reaches the firmware. Prediction: a PC histogram over tiny slices concentrates on a
few addresses; the backtrace at the hottest pc names the waiting function (AGX driver user-client call, IOKit
wait, or a shared-page poll), and the AP-side gfx device log shows what was poked last before the loop.

## r111: is the busy work gputest's, or background noise?
Probe2 evidence: no tight spin -- top kernel pcs are bzero (0x...995caa0, dc zva loop) and memcmp
(0x...81c1c40, NEON loop), each <0.5% of samples, plus steady NVMe command traffic and one repeating userspace
pc (0x1de5d3144, lr 0x1de5d3130). Hypothesis: either MTLCreateSystemDefaultDevice retries an init sequence that
allocates/zeroes/compares buffers per attempt, or the gputest thread is simply blocked and the busy work is an
unrelated respawning daemon. Prediction: a paired histogram (idle shell vs gputest hang, same snapshot) separates
the two -- gputest-specific pcs appear only in the second; a repeating userspace pc there yields its backtrace.

## r112: breakpoint the hot decoder loop
Paired histograms (r111) separated the signal: idle shell = userspace idle loops only; gputest hang = one
kernel function family at 0x...953e50c-540 / 0x...953f5a4-5b0 taking ~14% of all samples. Disassembly: a Huffman
table builder (953f5xx) + a bitstream/FSE decoder state machine (953e4xx) -- an in-kernel decompressor
(LZFSE-family) running without progress, with bzero/memcmp support and steady NVMe reads. Hypothesis: device
creation makes the kernel decompress something (file-backed or a driver blob) and retries forever because the
input or its expected result never matches our environment. Prediction: breakpointing the decode loop shows
repeated hits with near-identical arguments and a caller chain through the subsystem that owns the loop.

## r113: decoder progress test + stream identification
The input stream is a VALID zlib stream: dumped from guest memory at the loop, host zlib decompresses it
cleanly to exactly 65536 bytes of ARM64 code (one 64 KiB chunk of a compressed file; the byte pattern
78 5e b4 7c... occurs exactly once in the base container, at 0x1a64f786d). So the kernel inflate fixed-point
(r112) is not corrupt input. Test: catch the decoder state twice, 2e8 insns apart, and diff every field plus
the output buffer fill -- if nothing moves, it is a true fixed point inside one inflate call.

## r114: core-divergence test (JS interpreter vs wasm core)
Prediction: if the decoder stall is a wasm-core instruction/memory-semantics divergence, the JS interpreter
will progress the same gputest run past the chunk (UART advances or decoder counters jump); if both cores
stall identically, the cause is shared (machine model / kernel caller behaviour), not a core bug.

## r113 result: NOT a fixed point, but pathologically slow / repetitive decode
Between catches 2e8 insns apart the decoder state MOVES: +0x20 0x30b08 -> 0x3b680, +0x28 0x390 -> 0x231d0,
output cursor +~38.5 KB, bit-state fields all change -- yet the input cursor (+0x18) sits on the SAME chunk
start and the 26-insn inner cycle (r112) shows the symbol loop making no bit progress for long stretches.
Net: the in-kernel inflate processes the compressed file at a tiny fraction of expected rate and device
creation does not complete in 6e8 insns here (3e9 on the r107 host). Input is valid; the stall is in the
kernel inflate path under emulation, NOT in the GPU model (r108) and NOT corrupt data.

## r114 result: BLOCKED on snapshot format
The JS interpreter cannot restore the wasm-core snapshot (emu.js restore expects its own pages-Map format;
TypeError at build/emu.js:2474). The core-divergence test needs either a snapshot converter or a full JS
boot (0.72 MIPS here -- ~90 min to the shell; not attempted). Named as the next discriminating test.

## r115: interpreter comparison test, run for real (JS emu.js vs wasm core)
r114 was blocked on snapshot format (emu.js cannot restore wasm snapshots), so this runs the
comparison the guaranteed way, racing two routes to a JS shell state: (1) a full JS-interpreter
boot (emu.js, CORE unset; same overlay/tc/GFX_MBOX=1 env as the m13 wasm boot; ~0.72 MIPS here,
~90 min to the shell), restart-resilient with progress markers + periodic JS snapshots; and
(2) in parallel, a wasm->emu snapshot converter assessment (wasm snapshot = whole linear memory
+ device state; emu restore wants a pages Map + architectural regs). Whichever yields a
probe-ready JS shell first wins. Known asymmetry, recorded before the run: emu.js has no second
CPU context (coproc.js:96), so the JS boot runs WITHOUT the GPU firmware coprocessor even with
GFX_MBOX=1 -- acceptable for this question because r108 proved the firmware is idle (WFI, zero
census delta, mailbox frozen) throughout the hang; the stall is entirely AP-side. Hypothesis A
(wasm-core instruction/memory-semantics divergence in the decoder inner loop): the JS probe gets
past "gt: dev" (UART advances: a "device 0x" line or further) within 6e8 insns, and/or decoder
counters sampled 2e8 insns apart progress at a normal inflate rate (chunk completes; input cursor
advances past the chunk start). Hypothesis B (shared machine-model / kernel-caller behaviour):
the JS probe stalls identically -- UART stops at "gt: dev" for 6e8 insns and decoder progress
matches r113's wasm numbers in character (+0x20/+0x28 creep, output cursor +~38.5 KB per 2e8,
input cursor pinned on the same chunk start). Also recorded: JS shell icount (wasm: 4045469234;
a match is evidence the paths agree to the shell, a mismatch quantifies the no-coproc asymmetry)
and the JS core's measured MIPS on this run.

## r115 result: verdict (B) -- shared machine-model/kernel-caller behaviour, NOT a wasm divergence
Converter route: live extraction from the wasm machine worked mechanically (139,835 nonzero DRAM
pages, 78 sysregs, 80 devices aligned by name) but the converted state panics in the JS core
within 2e6 insns ("JOP Hash Mismatch Detected") -- PAC/JOP state does not transfer between cores
(gxfBank and cntvDeadline also have no wasm export). Converter abandoned; the full JS boot ran.
JS boot (emu.js confirmed: no coproc, no wasm exports, no gfxCpu): krnl11# at ic 3275000000
(5e6 slice boundary) in 4037.7 s, 0.811 MIPS; idleSkip 1640542205. Shell ic differs from wasm
(4045469234) -- expected asymmetries: no GPU firmware coprocessor in emu.js, and emu.js has no
setTickDiv so its timer ticks 16x faster per insn than the pack's tpi1/tpd16. Probe (6e8 insns,
0.805 MIPS): UART stops at "gt: dev", exactly as wasm r108; decoder-family pcs 21/300 samples
(7.0%, coarse 2e6 slices; wasm histogram ~14%). Decoder progress, r113-style catches 2.008e8
insns apart (identical x19 both catches, deterministic across a host-restart rerun): +0x20
0x48578 -> 0x48578 (wasm r113: 0x30b08 -> 0x3b680), +0x28 0x32c -> 0x32c (wasm: 0x390 ->
0x231d0), input cursor +0x18 pinned on the same chunk start in both cores, output buffer nonzero
qwords 0 -> 0 (wasm output cursor +~38.5 KB); only +0x8 (0x10000 -> 0x8000) and +0x38 moved.
The JS interpreter stalls in the same decoder, with even less counter progress than the wasm
core. Hypothesis A (wasm semantics divergence) is REFUTED; verdict is (B): the stall is in the
shared machine model / kernel caller behaviour and reproduces under any core. Next step: the
kernel caller/wrapper around the decompressor (who requests the chunk, what it does with a
short/slow result, why the chunk size halves) plus identifying the compressed file by a
live-tree extent walk (block 0x1a64f78 is in no System extent in rootfs/sysrecs.pkl). Local
artifacts: runs/ckpt/js1.shell.snap, runs/jsboot_probe.cjs, runs/probe_js_progress.cjs,
runs/js1-progress.log, runs/js1-progress2.log, runs/convert_snap.cjs (abandoned converter).
