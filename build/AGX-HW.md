# AGX G12P hardware model (A13 / t8030) — status and plan

Model: `build/agx_hw.js`, attached from `build/coproc.js` (one line) to the GPU coprocessor's MMIO map.
Run: `GFX_START=1 GFX_ONLY=3e6 node tools/gfx_run.cjs` prints the per-block census, unclaimed MMIO and the
messages the firmware posts.

## 1. What the firmware touches (r88 census, firmware alone, 3e6..3e7 GPU instructions)

| Block | Base (phys) | ADT | Accesses | Model |
|---|---|---|---|---|
| gfx-asc control (coproc side) | 0x206400000 | gfx-asc reg[0] | +0x40 (rmw, ends 0xf0401), +0x400 = 0x400, +0x80c = 0x60000001, +0xa00..0xa0c = ~0, +0xa80..0xa8c bits 5..8, +0xc00/c04 = 0xa, +0xc18 = 2 | storage; AIC-style MASK_SET (+0xa00) / MASK_CLR (+0xa80) with read = mask |
| ASC mailbox (coproc side) | 0x206404000 | (gfx-asc reg[0] +0x4000) | +0x100/+0x104 IRQ config, +0x108 A2I ctrl, +0x810/818 A2I msg, +0x10c I2A ctrl, +0x820/828 I2A msg | stand-in only: EMPTY (bit 17) set, sends recorded. Real wiring belongs to the coproc mailbox work |
| GPU-local control | 0x206000000 | none | +0x51838 r, +0x120008/10 r, +0x150000 rmw (bit 44 set, then cleared) | storage |
| sgx core | 0x204000000 | sgx reg[0] | none yet | storage; FAULT_INFO (+0x17030) = 0 |
| sgx ID | 0x204d00000 | sgx reg[1] | none yet | ID_VERSION 0x03011100 (G12 guess), 4 cores, 1 cluster |
| PMGR | 0x23b700000.. | pmgr | none from the firmware | — (the AP's PMGR/PMP model powers the GPU) |

Result: without the stand-in the firmware spun forever draining a mailbox whose status read 0 (EMPTY clear, code at
fw VA 0x…3778c tests bit 17). With EMPTY modelled it finishes init, sends RTKit HELLO (0x0010_0000_000b_000b, ep 0,
protocol 11) and idles in WFI (0x…30b50). Init is complete from the hardware side; the next step is the AP side.

## 2. A13 (G12) vs M1 (G13) differences recorded

- sgx is at 0x204000000 (two ranges: 1 MB + 128 KB at +0xd00000); on M1 sgx is one 16 MB range at 0x206000000.
  The A13 firmware still talks to 0x2060xxxxx–0x2061xxxxx, which no ADT node names: the GPU-local block.
- gfx-asc is `iop,ascwrap-v2` with `iop-gfx-nub` `rtbuddy-v2`, not the M1 `asc` with `gpu` coprocessor node; no
  firmware is loaded by the kernel (no-firmware-service) — iBoot preloads it.
- RTKit protocol version 11 (M1 GPU firmware 12.x uses 11/12 as well; the AGX ep layout may differ).
- ID_VERSION generation byte for G12 is extrapolated (G13 = 4 -> G12 = 3). Unverified: the firmware has not read it.
- No UAT/PPL handoff seen yet: on M1 the AP's driver builds the UAT tables and initdata; here boot tags PTPB/GptB/PplB
  (pack.gfxCoproc.bootTags) stand in for what iBoot fills.

## 3. Plan: execution model needed to render

The firmware does not render; it schedules. Rendering is done by hardware the firmware programs through sgx
registers and in-memory command structures. Stages, each with a check that fails today and passes after:

**S0 — RTKit link (mailbox owners).** Route the stand-in mailbox to gfx-asc's AP-side mailbox so the AP's
AppleAGX/RTBuddy sees HELLO and answers HELLO_ACK, EPMAP, buffer endpoints (crashlog, syslog, ioreport).
Check: AP log shows the GPU endpoints started; the firmware's syslog endpoint delivers text.

**S1 — UAT and initdata.** The AP driver gives the firmware page tables (TTBAT / handoff region) and a large
initdata structure (asahi `fw/initdata.rs` describes the M1 one; G12 layout differs, derive from the AP kext).
Model: the firmware reads sgx registers here (ID, core masks, power/clock). Grow agx_hw.js from the census.
Check: firmware reaches its scheduler loop and acknowledges the kick on the KICK doorbell.

**S2 — Power and status.** Model the GPU power states the firmware drives (power-on request -> ack bits,
per-core idle, DVFS p-state writes that read back). Hardware behaviour: a request register reflects into the status
register after a bounded delay; idle bits are set while no work is queued.
Check: firmware reports the GPU powered and idle to the AP (ioreport / status ring).

**S3 — Command processor (CDM/VDM/PDM).** The firmware submits work by writing pointers to command buffers into
sgx "start" registers (compute: CDM; vertex: VDM; fragment: PDM) and waits for an IRQ. Model:
1. a pending-job register file per pipe, a "busy" bit set on start and cleared at completion;
2. a GPU-side interrupt into the coprocessor (gfx-asc mini-AIC source, one of the bits unmasked at init);
3. completion stamps written to memory (the event/stamp addresses in the command structure).
First version: complete every job instantly with no output — check that the firmware returns completions to the AP.

**S4 — Tiler (VDM).** Parse the VDM control stream (asahi `cmdbuf` / Mesa `src/asahi/lib/cmdpool.xml`: PPP state,
VDM state, index list, draw words), run the vertex shader per vertex, clip, cull, bin triangles into tiles
(32x32 on G13; G12 tile size to confirm), write the tile pointer lists into the tiler heap.

**S5 — Shader cores (USC).** Interpret the AGX ISA as documented in Mesa (`src/asahi/compiler`, `docs/drivers/asahi`):
variable-length instructions (2/4/6/8/10/12 bytes), 16/32-bit registers r0..r255 with half views, uniforms u0..,
fmadd/iadd/icmp/bitop, device_load/store, texture_sample, ld_var (varyings via the coefficient registers),
st_tile/ld_tile for the tile buffer, `stop`/`wait`. Run one SIMD group (32 lanes) with per-lane execution masks
(push/pop_exec). G12 encodings: Mesa targets G13+; assume same ISA, verify against the AP's compiled shaders.
A JS interpreter is enough for the first triangle; JIT later.

**S6 — Fragment (PDM) and end-of-tile.** For each tile: run the background program, then fragment shaders for
binned primitives (rasterize: edge functions, barycentrics into coefficient registers), then the end-of-tile
program that stores the tile buffer to the render target (twiddled/linear, the format words in the PBE descriptor).

**S7 — First triangle.** Target: a single draw from a userland Metal/GLES test, or the compositor's first frame.
Check: the render target in RAM contains the triangle (dump and compare); then hand it to the display model.

Shortcut for early stages: capture AP-built command buffers to files and drive S4–S6 offline with a node harness.
