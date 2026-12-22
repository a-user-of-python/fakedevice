# FakeDevice Translator Pack — schema

A translator pack is the complete definition of one machine, as DATA. The
emulator core (the web JS core today; the native Swift core in the macOS /
iPadOS apps) contains **no machine constants**: on first open the app imports
two files — an XNU kernelcache and a translator pack — and everything the
core needs to know about the target machine comes from the pack.

Canonical file for this machine: `translator-pack-iphone11.json`
(iPhone 11, iPhone12,1, t8030 / A13).

Conventions:

- 64-bit addresses and sizes are JSON strings in hex (`"0xFFFFFFF007004000"`),
  so no value ever loses precision in a JSON parser.
- Small enumerations, counts, and byte offsets are plain JSON numbers.
- `packVersion` versions the SCHEMA, not the machine. Consumers must refuse
  a pack whose `packVersion` they do not understand.

## Top level

| Field | Meaning |
|---|---|
| `packVersion` | Schema version (currently 1). |
| `machine` | Device identifier the kernel expects (`iPhone12,1`). |
| `machineName` | Human-readable device name (`iPhone 11`). |
| `soc` | SoC identifier (`t8030`). |
| `socName` | Human-readable SoC name (`Apple A13 Bionic`). |
| `description` | Free-text summary of the pack. |

## `memory` — DRAM and kernel placement

| Field | Meaning |
|---|---|
| `dramBase` | Physical address where DRAM starts (`0x800000000` on t8030). The core's sparse RAM window is anchored here. |
| `memSize` | DRAM size (`0x100000000` = 4 GiB, as on the iPhone 11). Written into boot_args `memSize`/`memSizeActual` and the ADT `/memory` reg. |
| `kernelPhysBase` | Physical load address for the kernelcache image. This kernelcache's own early page tables assume exactly this placement; any other base breaks the post-MMU jump (proven in stage 3). |
| `kernelVirtBase` | The kernelcache's link-time virtual base. Physical placement of each segment = `kernelPhysBase + (segment.vmaddr − kernelVirtBase)`. |
| `pageSize` | Boot-chain page size (`0x4000`, 16 KiB) used to align boot_args / ADT / topOfKernelData. |

## `bootLayout` — where the fake iBoot puts things

| Field | Meaning |
|---|---|
| `bootArgsOffsetFromKernelTop` | Offset from the page-aligned end of the loaded kernel image to the boot_args structure (`0x0`: immediately at kernel top). |
| `adtOffsetFromBootArgs` | Offset from boot_args to the flattened device tree (`0x4000`: the next page). |

`topOfKernelData` (a boot_args field) is computed, not stored: the end of
the ADT, page-aligned.

## `uart` — the serial console (fake hardware)

| Field | Meaning |
|---|---|
| `name` | ADT node name (`uart0`). |
| `base` | MMIO base of UART0 on t8030 (`0x235200000`). The core traps accesses in `[base, base+size)`. |
| `size` | MMIO window size (`0x1000`). |
| `compatible` | ADT `compatible` string (`samsung,uart` — the A13 UART is Samsung-style). |
| `interrupts` | ADT `interrupts` cell triple `[0, 81, 0]` (SPI 81, level). |
| `registers.utrstat` | Offset of the status register (`0x10`); bit 1 = TX ready, bit 0 = RX ready. |
| `registers.utxh` | Offset of the TX holding register (`0x20`); a byte write emits one console character. |
| `registers.urxh` | Offset of the RX holding register (`0x24`); a read pops one queued input byte. |

## `armIo` — the `arm-io` root device node

| Field | Meaning |
|---|---|
| `name`, `compatible`, `deviceType` | ADT node name / `compatible` / `device_type` (`arm-io`, `arm-io,t8030`, `arm-io`). The kernel keys SoC bring-up off these strings. |
| `addressCells`, `sizeCells` | ADT `#address-cells` / `#size-cells` for children (2/2). |
| `regAddress`, `regSize` | The `reg` window covering all SoC MMIO (`0x200000000`, size `0x100000000`). |
| `rangesEmpty` | If true, the node carries an empty `ranges` property (present on the real tree; the kernel tolerates/requires it as shipped in stage 3). |

## `cpus` — CPU topology

`name` is the ADT node name (`cpus`); `addressCells`/`sizeCells` are its
`#address-cells`/`#size-cells`; `deviceType` is every child's `device_type`
(`cpu`). `list` is the per-CPU table the kernel's `ml_parse_cpu_topology`
reads — every field is load-bearing:

| Field | Meaning |
|---|---|
| `name` | ADT child node name (`cpu@0` … `cpu@5`). |
| `reg` | The CPU's MPIDR affinity value (0–3 = Thunder cores, 256/257 = Lightning). Also the DT `reg` property. |
| `compatible` | `apple,thunder` (efficiency) or `apple,lightning` (performance). |
| `clusterType` | DT `cluster-type` cell: 69 (`'E'`) or 80 (`'P'`). |
| `clusterName` | Human-readable form of `clusterType` (`E`/`P`). Documentation only. |
| `state` | DT `state` string. Exactly one CPU — the boot CPU — is `"running"`; the rest are `"idle"`. The kernel panics in topology parsing without this. |

## `deviceTree` — the flattened tree's static content

| Field | Meaning |
|---|---|
| `rootName` | Root node name (`/`). |
| `rootCompatible` | Root `compatible` (`apple,t8030`). |
| `model` | Root `model` (`iPhone12,1`). |
| `rootAddressCells`, `rootSizeCells` | Root `#address-cells` / `#size-cells` (2/2). |
| `memoryNodeName` | Name of the memory node (`memory`); its `reg` is built from `memory.dramBase`/`memory.memSize`. |
| `chosenNodeName` | Name of the chosen node (`chosen`). |
| `randomSeedHex` | The `/chosen/random-seed` bytes, hex-encoded. Real iBoot fills this from the hardware RNG; the pack's fixed bytes keep every run deterministic. |

## `bootArgs` — the boot_args structure (pexpert boot.h, revision 2)

`revision` / `version`: the structure revision the kernel checks (2/2).
`structSize`: bytes zeroed before fields are written (1152).
`machineType`: written verbatim (0). `commandLine`: the kernel command line
string (`"-v"`). `bootFlags`: the `bootFlags` field (0).

`layout` gives the byte offset of every field the boot chain writes. These
offsets are part of the machine/boot contract — a native core must write the
same fields at the same offsets:

| Key | Offset | Written value |
|---|---|---|
| `revision` | 0 | `bootArgs.revision` (u16) |
| `version` | 2 | `bootArgs.version` (u16) |
| `virtBase` | 8 | `memory.kernelVirtBase` |
| `physBase` | 16 | `memory.kernelPhysBase` |
| `memSize` | 24 | `memory.memSize` |
| `topOfKernelData` | 32 | computed (see `bootLayout`) — a PHYSICAL address |
| `video` | 40 | 48 bytes, all zero = no framebuffer, serial console only |
| `machineType` | 88 | `bootArgs.machineType` (u32) |
| `deviceTreeP` | 96 | the ADT's **virtual** address (see below) |
| `deviceTreeLength` | 104 | ADT byte length (u32) |
| `commandLine` | 112 | `bootArgs.commandLine`, NUL-padded by the zeroed struct |
| `bootFlags` | 1136 | `bootArgs.bootFlags` |
| `memSizeActual` | 1144 | mirrors `memory.memSize` |

**`deviceTreeP` is a virtual address.** In boot.h it is a `void *`, unlike
the explicitly-physical `topOfKernelData`. The kernel stores it raw into
`PE_state.deviceTreeHead` / `DTRootNode` and dereferences it as a VA, and
`SecureDTIsLockedDown()` `kvtophys()`es it. Real iBoot passes
`phystokv(adtPhys) = adtPhys − kernelPhysBase + kernelVirtBase`. Passing the
physical address instead makes the lockdown check read the tree as sitting
below the kernel, takes the CTRR EXTRADATA path with a raw PA as
`segLOWEST`, and corrupts the physmap — this was stage-5 frontier 2; the
distinction is part of the pack contract, not an implementation detail.

## `fromIpsw` — what a boot takes from the user's IPSW

The pack in this repository carries no Apple data. `fromIpsw` says what `ipsw_fill.js` reads from the IPSW's
`DeviceTree.n104ap.im4p` and `018-61920-016.dmg.trustcache` (names in `files`) before a boot:

- `armIo`, `root`: device-tree nodes to take, with everything below them. `{name}` alone takes the node as it is. This
  machine's changes: `omit` (properties left out), `set` (properties with another value, hex), `add` (properties iBoot
  would add, `{name, hex, why}`), `omitChildren`, and `children` (the same recipe for a child that changes).
- `aicProps`, `armIoProps`: names of properties taken from `/arm-io/aic` and `/arm-io`.
- `remapToAic`: properties in which the real interrupt controller's phandle becomes this machine's.
- `/defaults` `pmap-io-ranges`: the real list, then our entries (`addHex` in `defaults.extraProps`).

The result has the fields that boot.js and devices.js read: `armIoMirror`, `rootMirror`, `filesystemsMirror`,
`aic.realProps`, `armIo.extraProps`, `trustCacheHex`. Never write those into the pack files (`packcheck.mjs` refuses them).
In Node the two files are `build/devicetree-n104ap.bin` and `rootfs/trustcache-18H17.bin`, made by `tools/place_assets.py`
and git-ignored; the page takes them from the dropped IPSW.

## `rootMirror` — root-level device-tree nodes

A list of `{name, props: [{name, hex}], children}` nodes appended under the root, filled in from the IPSW, like
`filesystemsMirror`. Includes `/product`
(IOMobileFramebuffer resolves `../../../product` from the display node and reads its display tables).

## Consumers

- `boot.js` (web core): `bootKernel(machine, kernelBytes, log, pack?)`.
  With no pack it uses `BUILTIN_PACK`, a copy of the iPhone 11 pack kept in
  the file for the single-file web page; `packcheck.mjs` proves the copy and
  `translator-pack-iphone11.json` are deep-equal, and that `emu.js`'s
  compiled-in `DRAM_BASE`/`UART_BASE` agree with the pack.
- Native cores: load the JSON, take every value from it. If a value the core
  needs is not in the pack, that is a schema bug — extend the schema (and
  bump `packVersion` if the change is not purely additive), never hardcode.

## iBootFilledProps
`iBootFilledProps['arm-io']`: values iBoot writes into arm-io at boot. Each entry replaces the arm-io `extraProps` property of the same name (a placeholder in the real ADT) or is added if absent, and carries a `why` that marks it CHOSEN. Today: `clock-frequencies` (121 clocks, ids 0x100..0x178, all 0 except disp0's 0x160/0x161) and `clock-frequencies-nclk` (kind 0 for each), which AppleARMIO needs to resolve clock ids at or above 0x100.

## gfxCoproc — Apple's GFX firmware on a second emulated core (r79-r83)
Node + wasm core only; skipped cleanly when `firmware` is absent (the website never has it). See build/coproc.js.

| Field | Meaning |
|---|---|
| `firmware` | Local, git-ignored path of the GFX ASC firmware (`rkosftab` container holding a Mach-O). Apple's bytes: never committed. |
| `carveBase`, `carveSize` | CHOSEN: DRAM carveout `0x910000000` / `0x2000000`, above the kernel's memSize (ends `0x900000000`) and above the N104 framebuffer carveout (`0x900000000`, 0x5a9000 bytes). Segments are loaded at `carveBase + (vmaddr - first vmaddr)`: __TEXT `0x910000000` (+0x48000), __DATA `0x910048000` (+0x6c000), zero-filled to vmsize. |
| `bootArg` | CHOSEN `0`: x0 at entry (the startup saves it but takes its layout from the boot tags). |
| `midr` | CHOSEN `0x611F0150`: the GPU core's MIDR_EL1. The startup panics unless MIDR & 0xff0ffff0 names a known Apple ASC part (partnums 0x0d 0x0e 0x0f 0x14 0x15 0x26 0x240-0x245 0x250-0x252); which one the t8030 GFX ASC really is was not determined (guess: 0x15). |
| `bootTags` | RTKit boot-argument records inside the image (byte-reversed fourcc, u32 length, value), shipped zero for iBoot to fill; found by tag. CHOSEN: `PTPB` page-table physical base = carve+0x100000, `PTPS` its size = 0x100000, `GptB` = carve+0x200000 (region of `GptS` = 0x4000 bytes as shipped), `PplB` = carve+0x204000 (one page; the firmware writes a header there). Real meanings of GptB/PplB are not known. Other tags (IOBA IOSZ DSVS DSCL PTVB TUNS RTTO ...) stay as shipped. |
| `ratio` | CHOSEN `1`: GPU-core instructions run per AP instruction while the GPU core runs (time slicing after each AP `run()`). |

The core starts at the LC_UNIXTHREAD pc's physical address, EL1, MMU off, DAIF masked, when the AP writes RUN (bit 4)
to gfx-asc CPU_CONTROL (+0x44). Its MMIO goes to its own device map (`m.coproc.devices`, empty: every access is logged).

## buttonsModel (hardware buttons)

`buttonsModel.enabled` (default `true` since r155; BUTTONS=0 in Node, ?buttons=0 in the page) adds the root ADT node `buttons` (phandle `0xf2`, the target of smc-pmu's
`function-pmu_button`) that the kernel's `AppleM68Buttons` matches by name, and replaces the logged `gpio` window with a
GPIO model (`makeGpio` in `devices.js`): CFG at `4*pin` (bit0 DATA, bits 3:1 MODE, bits 18:16 group), per-group IRQ status
at `0x800 + 0x40*group + 4*word` (write 1 to clear), group IRQ = `gpioIrqs[group]`. `buttons[]` lists `{name, pin}`;
`name` is the kernel's button name (`hold` = Power, `volup`, `voldown`, `ringerab` = Mute, a latching switch). Pins are
CHOSEN (no real node is mirrored). Each button's `function-button_<name>` is `<gpio phandle, 'GPIO', pin, 0>`.
`machine.dev.buttons.press(name, down)` drives a pin (active low); a release sooner than `minHoldInsns` (8e6) after the
press is deferred so the kernel's threaded handler still sees the pin low. With `enabled: false` nothing changes: the ADT and
the device set are identical to a build without the model. Verified in a boot to the shell (`tools/buttons_probe.cjs`):
the kernel configures every pin for IRQ-on-falling-edge, takes the IRQ, reads and clears the status word, reads the pin
as pressed and re-arms it. Not modelled: SMC-PMU delivery of Power on silicon (`tools/power_probe.cjs` shows an injected
SMC op-0x18 notification reaches AppleSMC's message handler; the AppleSMCPMU HID callout was not confirmed), and any
consumer above the kernel (SpringBoard/backboardd do not run yet). Caveat: with `GFX_MBOX=1` (GPU coprocessor) the extra
driver start shifts timing and the existing 20 s `AGXArmFirmwareMapper::waitForAccelerator` timeout fires at ~1.47e9.

## spmiModel (power chip's bus and clock)

`spmiModel` drives the mirrored node `spmi0` (from Apple's N104 device tree) as an SPMI controller with the PMU at slave 15: `irq` is the bus's AIC
line, `rspInt` the controller's own event for a waiting answer, `rtc` the address of the 48-bit, 32768 Hz clock counter. All other PMU registers are
plain memory, zero at power-on. The clock starts at `opts.now` (the page passes the visitor's clock) or, in Node, 2021-09-13 (`RTC_NOW=<unix time>`).
