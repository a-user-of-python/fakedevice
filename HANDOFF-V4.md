> **Historical.** Superseded by [HANDOFF-V7.md](HANDOFF-V7.md) (2026-12-10) and the log `build/STAGE5-LOG.md`. Status, speeds and next steps below are as of when this was written and may be wrong today.

# HANDOFF V4 — Krnl11*: the SEP conversation → data protection → shell

**Prompt for a fresh agent session, written 2026-12-08.** You are picking
up a long-running project cold. Read this whole file, then the tail of
`build/STAGE5-LOG.md` (entries r19–r27 are the work this file
summarises), then `HANDOFF-V3.md` §1–§4 for the project background,
assets and hard rules. Where they disagree: the log wins over this file,
and this file wins over V3, V2 and V1.

Your mission, in order:

1. **Get the first AP→SEP request** (§6.1). The kernel's SEP drivers
   now attach, but it has not yet sent sepOS a single message.
2. **Answer the data-protection exchange** (gigalocker on xART), then the
   **`sks` keybag service**, with real, persistent state (§6.2–§6.3).
3. **Pass launchd's data-protection and keybag boot tasks, mount the
   data volume**, then the **usable shell** (V3 Part B) (§6.4).
4. In parallel, if the user agrees: the **WebAssembly core** (§7).

---

## 1. What this project is (short)

Krnl11* (formerly FakeDevice) runs the **unmodified iOS 14.8 (18H17)
iPhone 11 kernelcache** on a hand-written ARM64 interpreter and JIT in
JavaScript (`build/emu.js`), with emulated iPhone hardware
(`build/devices.js`). It has fake boot stages that build the device tree
and boot-args from real N104AP data (`build/boot.js`). The whole machine
is defined by the translator pack (`build/translator-pack-iphone11.json`).
Deliverables are the website (`docs/`, a-user-of-python.github.io/fakedevice)
and an iPad app (`native/`, Swift core synced only through frontier 34).
The end goal is SpringBoard and then one app running.

## 2. Hard rules (unchanged — the user's, do not bend)

- **Never patch or fake kernel state.** Fix only the environment: boot
  data, ADT, MMIO and device models, instruction semantics. A device model
  playing hardware or firmware (e.g. the sepOS model) must keep **real
  state**. No planted results.
- **Apple binaries are never pushed or hosted.** That covers the
  kernelcache, rootfs image, SEP firmware, the extracted dyld shared
  cache (`rootfs/dsc/`) and extracted binaries (`rootfs/bin/`). All of
  them live in git-ignored `kernelcache/` and `rootfs/`. Check
  `git ls-files` before every push.
- **No private details in anything public.** Never the user's real name;
  the account email is private. Scan before every push.
- **Log before and after every run.** Write the hypothesis in
  `build/STAGE5-LOG.md` before the run and the verdict after it (rNN
  numbering, next is **r28**).
- **Machine constants are pack data,** and the pack has 3 copies: the
  build JSON (one line), the docs JSON (indent 2), and the
  `BUILTIN_PACK` line 25 of `build/boot.js`. After editing the build
  JSON, rewrite line 25 from it and run `cd build && node packcheck.mjs`.
  It must print "3 copies identical". The Python snippet used for this is
  in the r24–r27 commits.
- **Git:** work on `claude/serene-galileo-l6kxwm`. Push to **main only
  with fresh, explicit user approval each time**; it was last pushed at
  `42cba09` with approval. Commit messages end with the session's
  Co-Authored-By and Claude-Session lines. The stop hook demands a
  clean, pushed tree.
- Report tersely, and claim no milestone without artifact proof.

## 3. Assets (local only)

| Path | What |
|---|---|
| `kernelcache/kernelcache.raw` | decompressed 14.8 kernelcache (see PROVENANCE.md) |
| `rootfs/rootfs-18H17.img` | APFS container image, served by the NVMe model |
| `rootfs/sysrecs.pkl` | System-volume fs records for `tools/apfs_cat.py` |
| `rootfs/volumes.overlay` | authored data volumes (`tools/author_volumes.py`) |
| `rootfs/sep/sep-firmware.n104.RELEASE.im4p` | real SEP firmware (8,160,622 B); `build/snap.cjs` preloads it (env `SEPFW`) |
| `rootfs/dsc/dsc` | the dyld shared cache (2.2 GB), extracted with apfs_cat |
| `rootfs/bin/` | extracted `seputil`, `launchd` |
| `runs/` | run outputs and snapshots (`snap-*.gz`), git-ignored |

A worker restart can wipe the snapshots in `runs/`. Regenerate them with
`cd runs && JIT=1 node --max-old-space-size=12000 ../build/run.cjs <tag> <cap>`,
which saves every 500M instructions. Run only **one** emulator at a time;
two at once ran out of memory and killed a run.

## 4. Where the boot stands (artifact-backed, 2026-12-08)

- The kernel boots fully. The root filesystem (System) mounts, launchd
  runs, the shared cache loads, `fsck` is clean, and xART and Preboot
  mount.
- **Stall:** after the Preboot mount at about 1.3G instructions, launchd
  waits on its boot task **`data-protection`** =
  `/usr/libexec/init_data_protection`. That is a symlink to `seputil`,
  which picks its mode from argv[0], and it runs under CSIdentityOverride
  `com.apple.seputil`. It does gigalocker init over
  `/private/xarts/<uuid>.gl` through the SEP xART services. The next boot
  tasks are `keybag` (`keybagd --init`), then `fips`, `tzinit`, and so on.
- **SEP side:** AppleSEPManager starts, power state 0→2, registered. Our
  sepOS model advertises `sks`, `xars`, `xarm`, `arts`, `artr` with OOL
  limits of 1/64 pages. All attach: AppleSEPXARTService starts and
  AppleSEPARTService reads NVRAM. **Zero AP→SEP messages so far**
  (r27, to 1.8G).

## 5. What was learned this session (r19–r27). Do not re-derive.

**SEP boot model**
- On a cold boot this kernel never calls `AppleSEPBooter::bootSEP`
  (0x…8c0edb4). Its two callers are hibernate/sleep wake paths: the
  routine at 0x…8c18368, which `_setPowerState` calls only when
  `IOHibernateState`==2, and the `_setPowerState` branch where +200==1,
  which is set from `IOPMSystemSleepType`. At power-on, +204==0 marks the
  SEP on. sepOS is expected to be running already.
- Our SEP firmware preload (r19: `/chosen/memory-map/SEPFW` and
  `sepfw-load-at-boot`) stays, as it's what real iBoot publishes.
  `seputil --load` is the userspace path that hands sepOS to the SEP ROM
  (opcodes below).

**Memory layout trap**
- The kernel hands DRAM 0x800000000–0x800800000 to coprocessor buffers
  (RTBuddy visible memory). The trust cache and SEPFW must sit above that
  range: `memory.anchorGap` 0x804000 puts the TC at 0x800800000, and
  `sepFirmware.gapOffset` 0x10000. Anything else panics with
  "pmap_enter_options_internal: page locked down" (r19–r22).

**SEP message format**
- Messages are raw u64, not RTKit: byte0 = endpoint, byte1 = tag,
  byte2 = opcode, byte3 = param, bits 63:32 = data.
- The A7IOP mailbox is the same transport as the other IOPs: send at
  0x8800/0x8808, receive at 0x8830/0x8838, control registers
  0x8108/0x810c.
- The AP enables the receive interrupt (0x810c bit 0) and then waits.
  The model sends nothing before that.

**Discovery protocol** (`AppleSEPDiscovery::_msgReceived`, 0x…8bfb9f8)
- `EP_DISCOVERY` = 0xFD.
- Opcode 0 is `advertise_ep`: param = endpoint id, data = name with the
  first character in the MSB. The nub name is built from the template
  `"sep-endpoint,xxxx"` at 0x…8bfb5e4, with trailing spaces trimmed.
- Opcode 1 is `advertise_ep_ools`: data bytes = ool_in_min, in_max,
  out_min, out_max (pages). The xART service needs max > 1 (r26 panic).
- Driver personalities (IONameMatch): sep-endpoint, plus artr, log, pair,
  hilo, xars, xarm, arts, debu, unit. **`sks` is matched by
  AppleSEPKeyStore** (string "sep-endpoint,sks"). There are also
  `sse` and `scrd` users.
- The keystore looks up its endpoint lazily at 0x…905e6d4:
  `waitForMatchingService("sep-endpoint,sks", forever)`, then installs a
  message handler. It never ran through 2.8G, because nobody had asked
  the keystore anything yet.

**Fixed endpoints and states** (kernel asserts)
- Endpoints: `EP_CONTROL`, `EP_BOOTSTRAP` (0xFF), `EP_L4INFO`,
  `EP_XART_SEP_SLAVE`, `EP_TESTING`, `EP_LOWEST_FIXED`.
- States: `SEP_ASLEEP`, `SEP_OS_SLEEPING`, `SEP_OS_ACTIVE`.
- HANDOFF-V3 f576: an RTKit EPMAP before the manager's power-on panics
  `_sep_state == SEP_ASLEEP`.

**SEPROM bootstrap opcodes** (`_bootAction` ≈0x…8c0e690, SEP→AP)
- 101 ping
- 102 status
- 103/104 data
- 105 Tz0 accepted
- 106 IMG4 accepted
- 107 SEPART accepted
- 108 resumed
- 201 log
- 202/255 panic

**Idle**
- The idle thread spins at 0x…7acc6f8 and never executes WFI.
- `pack.idleLoop.pc` makes the emulator skip to the timer deadline there,
  the same as on WFI (r25). That is about 13× faster emulated time.
- The stall is **not** a timeout: 15 extra emulated minutes changed
  nothing.

**Speed:** about 2–3 M instructions/s with the JIT. Boot to the stall is
about 1.3G instructions, roughly 8–10 minutes.

## 6. The plan

### 6.1 Find what init_data_protection blocks on (do first)
1. From a snapshot at about 1.3G (regenerate b16 with the current pack),
   identify seputil's thread. `tools/proc_ident.cjs` names processes by
   code-signing identifier. Get its user stack (`tools/user_bt.cjs`) and
   map the frames (`tools/dsc_addr.py`, shared-cache slide `0x13d30000`
   in that lineage; recompute it with `find:`). seputil is in
   `rootfs/bin/seputil` for local disassembly.
2. It is most likely in an `IOConnectCall*` to AppleSEPUserClient
   (gigalocker-init / xART), or waiting for a service. Find the
   manager-side handler. Determine which SEP endpoint message it waits to
   receive (likely an L4INFO/control "sepOS ready" or an xART request
   *from* the SEP: sepOS asks the AP to read/write xART storage, the AP
   is the server).
3. Hypothesis to test: a running sepOS sends something unprompted after
   advertising, such as an L4INFO/status message on `EP_CONTROL` or
   `EP_L4INFO`. Decode the kernel's control-endpoint message handler
   (search the asserts near `EP_CONTROL`, `EP_L4INFO`, `_sep_state ==
   SEP_OS_ACTIVE`) before inventing anything. Log every message both
   ways; `build/devices.js` `sepOS()` logs to `dev.sep.appLog`.

### 6.2 xART / gigalocker
- In real systems sepOS persists anti-replay state on xART *through the
  AP*: AppleSEPXARTService handles SEP→AP read/write requests on
  `xars`/`xarm`, with relay buffers `kXART_buffer_size`. Model the SEP
  side with real state stored on the xART volume through the kernel's
  service. Never write files from the host.

### 6.3 `sks` keybag
- Implement the SEP side of AppleSEPKeyStore requests from the observed
  traffic: create, load and unlock the system keybag, and class keys.
  Keys must be derived from the model's consistent fused keys and
  persisted the way sepOS persists them.
- **Acceptance:** keybag created in boot N opens in boot N+1. launchd
  passes data-protection and `keybagd --init`; the data volume mounts.

### 6.4 Then
- The usable shell (V3 Part B). The staged shell (krnl11-sh, procursus,
  the f570 harness) is **not in the repo**: rebuild the launchd job and
  the trust cache.

## 7. Speed: WebAssembly core (proposed, needs the user's go-ahead)

Without a large speed-up, SpringBoard is impractical, since a full boot
is likely tens to hundreds of billions of instructions. Recommendation
already given to the user:
- Port only the hot core (CPU, MMU, memory) to Rust compiled to wasm.
  Native 64-bit ints instead of BigInt should give about 10–50×.
- Keep the device models, boot stages, pack and tools in JS behind the
  same machine API (`regs`, `readMem`, `peekQuiet`, breakpoints,
  snapshot/restore).
- Prove byte-identical behavior with the lockstep harness
  (`build/lockstep.cjs`) on the real boot before switching.
- The same Rust core can compile natively for the iPad app, replacing
  the stale Swift core.
- Cost: about 1–3 weeks to reach parity. Keep the SEP work going on the
  JS core in parallel.

## 8. Tools added this session (`tools/`)

| Tool | Use |
|---|---|
| `sep_os_census.cjs <snap> <toIc>` (env `SAVE`) | resume with the sepOS model; print console SEP lines, the sepOS log and the mailbox log |
| `pmgr_census.cjs` | every PMGR register touched in a window |
| `bp_bt.cjs`, `fn_trace.cjs` | kernel breakpoint + frame-chain backtrace; single-step path through a function |
| `fnstr.py <va>…` | which kernel function is this (nearby string refs) |
| `blxref.py <va>` | BL/B callers of a kernel address |
| `syscall_census.cjs <snap> <n>` (env `START`) | every EL0 syscall with lr and args |
| `proc_ident.cjs <snap> <start> <n>` | name running processes by code-signing identifier |
| `user_bt.cjs`, `dsc_addr.py` | user frame chain; map shared-cache addresses to image + offset (find slide with `find:<va>:<hexbytes>`) |
| `apfs_cat.py` | now decodes decmpfs (zlib resource fork) |

**Probe pitfalls**
- Read guest memory in probes with `m.peekQuiet`, never `m.readMem`. A
  `readMem` on an unmapped user page sets the machine to `trap`, and
  `run(1)` then makes no progress.
- Breakpoints on mid-block PCs can miss under the JIT. Use `JIT=0`, or
  break on block starts (function entries, branch targets).
- Never resume from a post-panic snapshot. Check the snapshot's PC first.

## 9. Milestones — do not declare early
- **SEP session live:** the first AP→SEP request is answered from
  modelled state.
- **Data protection:** launchd passes `data-protection` and `keybag`;
  the data volume mounts. A second boot reopens the same keybag.
- **Shell:** a real command transcript over UART.
- **SpringBoard:** pixels from backboardd/SpringBoard on the emulated
  display. Display, GPU and touch are unplanned yet; it needs the speed
  work.
