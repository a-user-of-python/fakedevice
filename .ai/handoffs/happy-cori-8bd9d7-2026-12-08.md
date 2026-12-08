# Handoff: claude/happy-cori-8bd9d7 (2026-12-08)

## Status
- DONE: website redesigned as a debugger dashboard (docs/index.html, commit ef7ccbb). Sticky status bar (state, engine,
  ic, ips, pc, EL, disk reads, clock); 20 live stat tiles + throughput chart; run controls incl. resume / step 1 / step 1k;
  UART pane with regex filter, colouring of panic/error lines, follow, copy/save/clear; live cpu0 pane (changed registers
  highlighted, flags, DAIF, EL, MMU, GXF); code-at-PC with an instruction classifier; stack qwords at SP; debug tabs:
  status (+ last PCs), registers (+ decimal/ascii, SIMD), sysregs, exceptions, devices (per-device read/write counts,
  disk/overlay stats, NVMe/AIC/AES state, SEP/SMC firmware logs, mailbox logs), MMIO heat map, perf (+ host info),
  timestamped events, machine log; one-click debug snapshot (clipboard + file); backdoor with history, tab completion and
  new commands: clear dev stack code events uart grep snapshot pause resume js.
  Verified: headless Chromium, self-test on both engines, every tab and command, no page errors.
- BLOCKED: the sks (EP 8) reply work from the previous handoff. This container has no kernelcache, rootfs or IPSW
  (gitignored, Apple's), so nothing can be run or checked against the kernel.

## Next action
Supply the IPSW in a session that has it, then follow "Next action" in optimistic-cori-ptybch-2026-12-08.md (sks op1/op2/op3
replies in build/devices.js sepOS(), then systembag.kb, r41). The website's devices tab shows the SEP appLog live, useful
for watching the sks traffic.
