# GPU job completion through the real firmware

**Solved (r143, on whenever GPU drawing is on; `GFX_HWJOB=0` turns it off for tests).** The firmware starts, retires and reports every GPU job by itself. The model is `attachJobCompletion` in `build/agx_hw.js`. It sets status registers only,
never stamps or messages. The older sections below are the search log; where they disagree with this one, this one is right.

What was missing, in the order the firmware meets it:
1. sgx-id +0x401c bits 3:0 read 0. The firmware loops over that many units (fw 0x16774) to build its vertex slots, so the vertex pipe had none and no job ever started. Now 1
   (smallest working value; not read from a real A13).
2. Handshakes it polls before the first job: write +0x16860 bit 0, wait for +0x16868 bit 0 set; write +0x16878 bit 0, wait for it to clear.
3. Start registers: last write of a launch is 1 to +0x10100 (vertex) or +0x10040 (3D). The hardware slot was written just before to +0x100e8 (vertex) or +0x100e0 (3D).
4. Completion: vertex = main status bit 2 with sub-status +0x10a38, 3D = bit 10 with +0x10a98; the sub-status bit is the slot number. Any other bank or slot bit is ignored.
5. +0x16038 bit 0 = the render ran to its end. If it is clear after a 3D event, the firmware treats the render as paused, saves resume state and blocks the queue (fw 0x18ac4, 0x1b2dc).

Checked in a cold boot (slice 8e6, vsync off): `tools/gfx_stampcheck.cjs` shows both stamps of each 3D job going from the old value to the job's value (0x100, then 0x200) after the event;
the firmware sends 0x42000000000000 on endpoint 0x20 after each stage and powers the GPU down when idle.

Which record a queue entry means: the pipe ring entry names a queue and its new write index (+0xc). The queue's word 0 points at its index block (ring size at +0x50), word 1 at a ring of job
pointers; the entry's jobs are the pointers from the previous write index up to the new one. A record's first word is its type (0 vertex, 1 3D; barriers 4 and 6 draw nothing). Records can cross a
16 KB page. The hardware tiler buffer address is in the record at +0x60 (vertex) / +0x158 (3D) and is what the firmware programs at the start (+0x10108 / +0x16060).
`tools/gfx_pairing.cjs` compares the two: 52 vertex and 51 3D jobs in a row, all equal, each from its own record (1.5e10 to 1.81e10, `GFX_COST=1`).

Limits: a job `build/agx_draw.js` could not draw gets no completion and stays stuck (counted in `g.hwJobs.stuck`). Starts and drawn jobs are paired by order per pipe. Models added here need a cold boot;
older snapshots carry the old firmware state.

---

# What the AGX firmware waits for after a job is submitted (firmware-side completion)

Status: investigation, no hardware model yet. Written 2026-12-21. Snapshots: no-vsync, no-shortcut cold boot, slice 8e6, GFX_DRAW=1
(`tools/gfx_firstjob.cjs` saves `runs/ckpt/job.pre.snap` / `job.post.snap`). Firmware pcs are offsets from 0xffffff8000000000.

## Facts (verified by single-stepping the firmware, `tools/gfx_fwtrace.cjs`)
- After the AP's doorbell the fw runs scheduler 0x174b0 (from 0x2ddf8), adds the vertex and fragment commands (0x1d8bc), fills the slot table (0x1d418),
  runs the submit path 0x7444..0x7b44, then 0x1c43c, then goes to WFI at 0x30b50. 6441 steps in total.
- The only hardware writes in that whole pass: sgx+0x10930=0xffff80 (pc 0x1c8e8), sgx+0x10938=0xffff00 (0x1c924), sgx+0x10190 read=1 then written 1 (0x1c930/0x1c938).
  0x1c43c builds per-cluster resource masks from a table at 0x68c28 and sets bit 0 of sgx+0x10190. Nothing is read back from the GPU afterwards.
- The fw never reaches 0xc698 (retire contexts), 0x8100, 0xdd70, 0x162d4, 0x1acdc, 0x1b008.
- Per-pipe "running" halfwords at fw 0x71eac / 0x71eb0 (bit 14) are 0 after submit, so scheduler 0x174b0 skips its start/complete branch; the job is
  never marked as started on the GPU. The pending-event words at 0x709b8/0x709c0 hold only the previous value (2).

## Experiments (tools/gfx_postinj.cjs, tools/gfx_sweep_post.cjs, from job.post.snap with the irq model switched on)
- Posting status bits 2/10/11/17 (the scheduler bits) with every single-bit sub-status mask 1<<0..1<<31 and 0xffffffff: 132 of 132 trials execute the
  exact same 1884 firmware steps (1037 distinct pcs), reach 0x2d5b4 and return to WFI. The sub-status value is irrelevant here.
- Bit 3 (sub-status 0x10a48) runs fw 0xb934 -> 0xbdf0: the fw writes sgx+0x100e8=0, sgx+0x14ce0=1 and polls 0x14ce0 until bit 0 clears (hardware busy flag,
  same convention as 0x16870) with a 30 tick deadline. This is a power/reset sequence, not job completion. Bits 4, 5 enter 0xb934 and do nothing.

## Conclusion so far
Job completion is not a status bit the hardware raises after the kick; the firmware has not started the job (running flag never set), so a completion
posted afterwards is dropped by the scheduler. Missing piece is the step between "submit queued" (WFI at 0x30b50) and "job started": either a periodic
tick/worker the fw expects (earlier notes: ktimer cb 0x27eec -> thread flag 0x40000000 -> tick worker 0x2ac18 never runs), or a response to the
0x10190 / 0x10930 / 0x10938 resource request. Next: find the writer of the 0x71eac/0x71eb0 bit 14 (start) and what wakes it.

## Update (same day, later)
- Both doorbells call fw 0xb934(w0=3, w1=1) which calls the scheduler 0x174b0 (checked with BP 0xb934: two hits, both x0=3 x1=1).
- The scheduler loop reaches 0x177b4 for pipe 0 and pipe 1 (the slot masks are non-zero) but reads the per-pipe in-flight mask word at
  0x68374 / 0x6844c / 0x68524 (= 0x68328 + pipe*0xd8 + 0x4c), finds 0 and jumps to 0x17914 (pick a ready slot, call 0x1e2fc). Sub-status registers are only
  consumed inside the 0x177b4 loop body (fw 0x177ec: loads 0xb2798+8.. i.e. sgx +0x10ac8 etc. copies), so with that mask 0 a posted sub-status is ignored.
- Each submit handler (frag 0x7aa0, TA 0x159fc) calls 0x1c43c (writes sgx 0x10930/0x10938/0x10190) and then 0x1b4d4(mode 1, cmd, pipe); 0x1b4d4 returns at once
  (0x1b678) because the in-flight bits for the pipe are 0. 0x1b4d4 is a dependency / in-flight check, not the launch.
- sgx +0x14ce0: bit 0 is a busy flag polled by the fw (0xbdf0..0xbe08, power sequence run for status bit 3). Now cleared on write in `Sgx.wr` like +0x16870 (hardware
  completes at once). With it, bit 3 runs a four step 0x100e8=0..3 / 0x14ce0=1 sequence and returns to WFI (1658 steps). Not a completion; kept because the plain
  storage made the fw poll to its deadline.
- Still open: which step sets the in-flight mask / marks bit 14 of 0x71eac (the function at 0xc5d4 inside 0xb934's mode-0 path sets it along with slot id and
  counter +0xf8, then sets event bit 3 of 0xb2770). That path is entered by 0xb934(w0=0, w1!=0) only; nothing calls it with w0=0 in the submit pass, so the
  likely trigger is the status-bit 3/4/5 handler (0x2d680 passes w0=0,w1=0) or a second caller; its inputs are the 0x1c43c resource request being answered.

## Update 3 (thread event table)
- Fw thread event table at 0x48188 (24-byte entries: mask@-0x10, fn@-8, arg@0, relative to the arg field): event word 0xb2770 bit 0 (mask 1) -> fn 0x2ddb4(arg 0) -> 0xb934(0,1) =
  start/power path; bit 3 (mask 8) -> same fn (arg 3) -> 0xb934(3,1) = doorbell/scheduler (the only one that runs after the AP doorbells). Bit 0 is set only by the
  scheduler tail (0x18c44 / 0x199ec) and by fn 0x87f8 (0xa698). 0x87f8 is called from the tick worker 0x2ac18 (0x2cfbc) after 0x118f0 (global run-state check:
  [[0x68000]+0x190] == 1, pipe records at [[0x68000]+0x170/0x178/0x180] +0xc/+0x24 idle) says there is work.
- Writing pipe state words (+0xc) to 1..7 in the held-job snapshot changes nothing; with the 1 ms timer model (GFX_TIMER=1) the fw runs 0x87f8 once and repeats the
  0x10930/0x10938/0x10190 writes, then idles again. So the wall is still: after the resource request nothing in the model answers it.

## Update 4 (slot picker 0x1e2fc: why the queued commands are not started)
- fw 0x87f8 is the ring consumer (the submit path), not a later start. After it, picker 0x1e2fc(pipe struct, pipe idx) runs three times (idx 0,1,0). For both queued
  commands it takes the path 0x1e520..0x1e590 and skips them: the launch callback (table at 0x70a20+, = 0x7444/0x155a0 handlers, via blr at 0x1e5a4) is only
  called when ((pipeDesc[+0xa4] ^ pipeDesc[+0x94]) & cmd[+0x4c]) & entry[+0x48] != 0, with pipeDesc = 0x68328 + idx*0xd8. Observed: cmd[+0x4c]=0xffffffff,
  entry[+0x48]=0 (entry at AP buffer 0xffffffa0030000f0, i.e. +0x138 of the vertex cmd buffer), xor=0 for the picked pipe. Also in the held state pipeDesc[+0xa4]=7,
  [+0x94]=0 for pipe 0. So the start decision depends on bit masks that the AP (command buffer fields at +0x48) and some toggle bitmaps (0x68328+0x94/0xa4)
  provide; no hardware register is involved before the first kick. Next step is identifying the writers of pipeDesc +0x94/+0xa4 (fw 0x15xxx/0x7xxx handlers) and the AP
  field entry+0x48 (UAT command buffer layout, see Asahi 'WorkCommand' fields).
- Tools: /tmp scripts used for this (watch fw words per step, picker range trace) were ad hoc; the pattern is in tools/gfx_fwtrace.cjs (single-step with a watch list).
