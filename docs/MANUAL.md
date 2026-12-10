# Krnl11* user manual

Krnl11* runs Apple's real iOS 14.8 kernel on a fake iPhone 11 (t8030 / A13) entirely inside a browser tab. This manual covers the website at `docs/index.html` (live at https://a-user-of-python.github.io/fakedevice/). It is also shown inside the page under **Docs → Manual**; both are generated from this file.

## 1. Getting started

1. **Open the page.** The translator pack (the whole machine as data) loads automatically. The *Pack* line in *Setup* shows its status.
2. **Provide the kernel.** Apple's servers do not let pages read inside the IPSW, so download the iOS 14.8 iPhone 11 IPSW once from the link in *Setup* and drop it on the page. The page unzips it, unwraps the IM4P, decodes LZFSE (Apple's decoder, as WebAssembly) and checks the SHA-256 before use. Nothing leaves your device. A bare `kernelcache.release` or `kernelcache.raw` also works.
3. **Press Boot.** *Run → Boot the kernel*. The state, instruction count and speed update live in the status bar under the top navigation.
4. **Watch it.** Use *Serial output* for the kernel log, *Boot timeline* for stamped stages and *Debug* for everything else.

The kernel, root filesystem and SEP firmware are Apple's and are never hosted by this project.

> No kernel yet? Press **CPU self-test**. It runs a tiny built-in ARM64 program with no files, which is also a quick way to try every debug panel.

## 2. The page at a glance

| Area | What it is |
| --- | --- |
| Top bar | Dropdown menus: Overview, Run, Consoles, Debug, Docs, View, and the source link. |
| Live status bar | Always-visible strip: state, boot stage, instructions, speed now, average and peak speed, PC, exception level, exceptions and IRQs, UART bytes, JIT, panic. Panic turns red. Hide it from the View menu. |
| Setup | Translator pack and kernel loading. |
| Run | Boot, pause, resume, reset, self-test, step, instruction cap, engine switches and 16 live stat tiles. |
| Boot timeline | Stages stamped by the page as they happen. |
| Screen | The 828 × 1792 display, with a *Compact* tab and a *Large phone view* tab. |
| Serial output, Shell terminal | The fake phone's UART and the root shell on it. |
| Debug | Every debug panel, listed in section 5. |
| Backdoor console | Command line into the machine, listed in section 6. |
| Docs | This manual, milestones and boot state. |

## 3. Controls

- **Boot the kernel**, **Pause**, **Resume**, **Reset**: lifecycle of the machine.
- **Step 1 / Step N** and **Stop at instruction**: work while paused. The cap is an instruction count such as `500M`.
- **Fast engine (WebAssembly)**: the Rust core compiled to WebAssembly. Roughly 85 to 95 million instructions per second on a modern machine. Turn it off to use the JavaScript engine.
- **JIT (JavaScript engine only)**: compiles hot blocks. Only the JavaScript engine exposes per-block data, snapshots, execution-time traces and breakpoints.
- **Snapshot / state**: save and load the whole machine (JavaScript engine only; files can be large).

### Keyboard and typing

Click the serial box or shell terminal and type: keystrokes go straight to the fake phone's serial console (Enter, Backspace, Tab, Ctrl+C, Ctrl+D, Ctrl+Z and paste). The text field under the serial box does the same for longer lines.

## 4. Screen and phone view

The kernel's own video console draws into a real framebuffer (828 × 1792, 32 bits per pixel at physical `0x9_0000_0000`). The page copies that memory onto a canvas a few times a second. There is no GPU renderer in the browser build yet, so SpringBoard cannot draw here.

- **Compact** tab: small preview with the pixel count.
- **Large phone view** tab: the display at full size beside live state, instructions, speed and pixels drawn.
- **Full screen**: phone only, with an optional translucent debug overlay (state, instructions, speed, PC, last UART lines, panic, GPU summary).
- **Full screen with debug**: phone on the far left at its true aspect ratio, sized to the screen height, with the whole Debug card on the right. On a portrait phone the two stack. Press Esc or *Exit full screen* to return.
- **Hardware buttons** (Mute, Vol +, Vol −, Power) sit beside the phone and work: press and hold with the mouse or a finger. They reach the emulated kernel as GPIO button interrupts (the kernel's own AppleM68Buttons driver handles them; the page switches the model on when it boots, add `?buttons=0` to the address to leave it off). Mute is a switch and flips on each press. Home is disabled because the iPhone 11 has no Home button. What a press does on screen depends on SpringBoard, which does not run yet; today you can see the kernel take the interrupt in the Debug tab's device log. Power is wired as a GPIO button here; on a real phone it arrives through the SMC power chip, which the emulator does not model.

## 5. Debug reference

Pick a panel from the tab strip or the *Panel* drop-down (the drop-down is the only picker on small screens). The tiles above the tabs show every live number at once.

| Panel | What it shows |
| --- | --- |
| Status | One-line machine status, stop reason and any panic text. |
| Overview | Execution, CPU, I/O, memory and host tables, a filtered live event list, and **Copy / Download state JSON**. |
| Performance | MMU and TLB counters with hit rate, JIT counters, throughput trend, hottest compiled blocks (JavaScript engine). |
| Memory map | Physical address map from the translator pack, the framebuffer and attached devices. |
| CPU | Chip, core, engine mode, exception level, DAIF, JIT summary. |
| Registers | x0 to x30, SP, PC, NZCV. |
| Sysregs | System registers the guest has touched. |
| Exceptions & IRQs | Exception and interrupt counters, last exception, undefined instructions, IRQs by number. |
| Trace & breakpoints | PC ring, execution-time trace, breakpoints and watchpoints (JavaScript engine). |
| Memory | Hex viewer through the page tables and raw physical memory. |
| RAM | Backing pages, MMU counters. |
| Storage | NVMe queues, commands, overlay writes, volumes. |
| Processors & mailbox | RTKit coprocessors (ANS, SIO, PMP, SMC, SEP, GFX): handshake state, messages in and out. |
| MMIO / devices | Modelled devices and the hottest unmodelled registers. |
| Device tree | Browse the pack's device tree. |
| Environment | Browser and host facts, page errors. |
| Events | Timestamped event log with **Download debug log**. |
| Machine log | Raw boot-chain and device log lines. |
| Kernel log | Searchable UART log: text or regex, errors-and-panics filter, highlighting, and a decoded panic card (message, CPU, caller, following lines). |
| PC & disassembly | Disassembly around the PC, frame-pointer backtrace and symbol labels. |
| Watch & reg diff | Live watch list (changes highlighted) and the registers changed since the previous pause. |
| Devices & IRQs | Unmodelled-MMIO heatmap with stuck-poll detection, mailbox logs of every coprocessor, exception counts and per-second graph. |
| Milestones | Stages seen with instruction counts, compared with known-good values. |
| Compare states | Load two exported state files and see only what differs. |
| GPU | GFX mailbox traffic rate and graph, RTKit handshake, framebuffer updates per second, GPU errors in the log. |

### Symbols

The kernelcache symbol table is not in this repository. In *PC & disassembly* paste lines such as `0xfffffff007123456 _panic` (nm output also works) and press *Save labels*. They are stored in your browser and used for the PC, backtrace, panic caller and exceptions.

### Known-good milestones

| Milestone | Instruction count |
| --- | --- |
| Shell prompt `krnl11#`, GFX mailbox on | 3,970,469,207 |
| Shell prompt `krnl11#`, GFX mailbox off | 4,045,469,234 |

No earlier stage has a recorded reference value, so none is shown.

### What the browser cannot see

- **Userspace syscalls and process spawns.** The emulator observes instructions, exceptions and device accesses, not what userspace means by them. Read the kernel log instead.
- **GPU internals.** The browser build has no GPU renderer and does not run the GFX firmware core (it runs only in the Node harness). Draw, compute and blit counts, busy time and clock speed read "not available".
- **Modelled-device register traffic.** Only MMIO that no device model claims is counted in the heatmap.

## 6. Backdoor console

Type `help` in the console. All numbers are hex. The machine is also `window.fakedevice` in the browser's JavaScript console.

| Command | Effect |
| --- | --- |
| `status`, `regs`, `sysregs` | Print machine state. |
| `peek <addr> [len]`, `peekp <addr> [len]` | Read memory through the page tables or raw physical. |
| `poke <addr> <hex>`, `pokep <addr> <hex>` | Write memory. |
| `setreg <x0..x30\|sp\|pc> <value>` | Set a register. |
| `bp <addr>`, `bplist`, `bpclear` | Breakpoints. |
| `watch <lo> <hi>`, `watchlog` | Write watchpoints. |
| `step [n]`, `run [n]` | Advance the machine. |
| `patch <addr> <insn>` | Overwrite one instruction word. |
| `mmio`, `lastpc`, `uartin <text>` | Unmodelled MMIO, last PC, type into the serial port. |

## 7. The View menu

- **Theme**: Auto follows your device, or force Dark or Light.
- **Density**: Comfortable or Compact (hides intro text, tightens spacing).
- **Show**: switch any page section, and the live status bar, on or off. *Show all* and *Debug only* are presets.

Choices are remembered in your browser. Using a menu link to a hidden section shows it again.

## 8. Exporting and comparing state

*Debug → Overview → Download state JSON* saves registers, PC and SP, MMU and JIT counters, all live tiles, the last 300 events and the end of the UART output. *Copy state JSON* puts the same on the clipboard. *Debug → Compare states* loads two such files and lists only the fields that differ, which is the quickest way to compare two boots or two engines.

## 9. Development and verification

- `node build/verify_site.mjs` loads the page's scripts headlessly, runs the self-test and exercises every debug renderer. Pass a kernelcache path as the second argument to also boot it.
- `node build/build_site.mjs` regenerates the emulator core inside `docs/index.html` from the `build/` sources.
- This manual lives in `docs/MANUAL.md`. Run `node build/build_manual.mjs` to refresh the copy shown in the page after editing it.
- Project state and history: `HANDOFF-V7.md`, `build/STAGE5-LOG.md`, `build/GFX-HANDSHAKE.md`, `build/PACK.md`.

## 10. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| *Pack* line says loading forever | The page was opened from `file://`. Serve it over HTTP (for example `python3 -m http.server -d docs`). |
| Boot button disabled | No kernel loaded yet. Drop the IPSW or a kernelcache file. |
| Speed stuck near zero | Machine is paused or halted; check the State tile and *Status* panel. |
| Trace, snapshots or breakpoints unavailable | You are on the WebAssembly engine. Untick *Fast engine*. |
| Stuck-poll warning in *Devices & IRQs* | The guest is spinning on hardware no device model implements; note the register address. |
| Screen stays black | Normal until the kernel's video console draws; the pixel count shows progress. |
| Clipboard copy fails | The browser blocked it; use *Download* instead. |
