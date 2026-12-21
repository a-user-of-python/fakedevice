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
