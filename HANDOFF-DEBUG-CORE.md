# HANDOFF — Debug-core APIs for the website

**Audience:** Claude (repo-line core work: `build/emu.js`, `build/devices.js`,
`build/udif_disk.js`, the Wasm core + `build/wasm_machine.cjs`).
**From:** the website side. **Date:** 2026-12-08.

## Context

The site (`docs/index.html`, served by GitHub Pages from `main`) was redesigned
into a debug console, and a follow-up added **placeholder panels** for every
piece of debug state the page wants but today's cores do not keep. Each
placeholder is blank, labelled `WAITING ON CORE`, and **feature-detects the
exact API specified below**: the moment a core provides it, the panel fills in
live with **no page change**. The page side of every item in this document is
already written, rendered, and covered by `build/verify_site.mjs`. Your side
is only the core state + exposure.

Mechanics you need to know:

- The first `<script>` block of `docs/index.html` is **generated** by
  `build/build_site.mjs` from the `build/` sources and the Wasm build. Never
  hand-edit it. After any core change, run `node build/build_site.mjs`, then
  the verification below.
- The page reads everything off the live machine object (`window.fakedevice`)
  and `machine.dev`. New fields are ignored gracefully everywhere else, so
  each item below can land independently, in any order, one engine at a time.
  Where an engine doesn't have an item yet, its placeholder simply stays —
  that is correct behaviour, not a bug to suppress.
- The page's debug-log export (Events tab → "Download debug log") now ends
  with a `CORE DEBUG API` section listing each API below as present/absent
  for the running engine — a one-shot acceptance artifact.

## Standing rules

- The user's real name never appears in any file, commit message, or comment.
  Scan before pushing.
- Commits are stamped `a-user-of-python <sokeefe0609@gmail.com>`.
- Core changes must keep the page's boot verification green:
  `node build/verify_site.mjs docs/index.html <kernelcache.raw>` — all checks
  must pass, including the kernel boot through the page's own boot handler.
  Note: the harness currently asserts each placeholder **is shown** (today's
  cores lack the APIs). As you land each item, flip its assertion in
  `build/verify_site.mjs` to assert the populated panel instead — the checks
  are commented `HANDOFF-DEBUG-CORE` so they're easy to find.
- Real data only. If a counter cannot be made truthful, don't expose it;
  leave the placeholder standing.
- Types follow the existing core conventions: addresses are `BigInt`,
  counters are plain `number`s, instruction counts are `number`s.

## Detection map (what the page watches for)

| Panel (tab → section) | API | Page renderer |
|---|---|---|
| RAM → Address translation | `machine.mmuStats` | `mmuStatsHtml()` |
| CPU → JIT hot blocks | `machine.jitHot(n)` | `jitHotHtml()` |
| Storage → Lifetime command totals | `machine.dev.nvme.totals` | `nvmeTotalsHtml()` |
| Storage → Volumes (device view) | `machine.dev.volumes` | `devVolumesHtml()` |
| Processors → sepOS state (core view) | `machine.dev.sep.state` | `sepStateHtml()` |
| Trace → Execution-time trace | `machine.lastTrace(n)` | `renderExecTrace()` |
| Trace (fast engine PC ring) | `machine.caps.lastPcs` + `machine.lastPcs(n)` | `renderTrace()` |
| Snapshot card (fast engine) | `machine.snapshot()` / `machine.restore()` + `machine.caps.snapshot` | `renderSnapCore()` |
| Problems card / Events | `createMachine.onPanic` / `createMachine.onEvent` | `wireCoreHooks()` |

---

## 1. `machine.mmuStats` — TLB / page-walk counters

**Track:** in the address-translation path of each engine, count:

```js
machine.mmuStats = {
  tlbHits: 0,        // translation served by the TLB
  tlbMisses: 0,      // translation required a walk
  walks: 0,          // page-table walks performed
  walkFaults: 0,     // walks that ended in a fault
  invalidations: 0   // TLB invalidate operations (TLBI etc.)
};
```

**Shape/cadence:** one plain object on the machine, mutated in place, counters
monotonic per machine. Updated per translation (plain increments — keep them
cheap; the page samples at ≤4 Hz). Extra fields are fine; the page reads
exactly the five above.

**Acceptance:** boot the kernel on the site, then in the console:
`fakedevice.mmuStats` → object with `tlbHits + tlbMisses > 0` and `walks > 0`.
The RAM tab's placeholder is replaced by the counters + a computed hit rate.

## 2. `machine.jitHot(n)` — JIT per-block execution counts

**Track:** in the JS JIT, one execution counter per compiled block (increment
on block entry — one increment per block run, cheap next to the block's work).

```js
machine.jitHot = function (n) -> Array<{ pc: BigInt, execs: number, insns: number }>
```

Sorted by `execs` descending, at most `n` entries. `insns` is the block's
instruction count. The page calls `jitHot(12)`. (`machine.jitStats` already
exposes whole-engine totals; this is the per-block breakdown it lacks.)

**Acceptance:** with the JIT on, boot and run a few hundred million
instructions: `fakedevice.jitHot(5)` returns a non-empty, sorted array; the
CPU tab lists the blocks.

## 3. `machine.dev.nvme.totals` — NVMe lifetime totals

**Track:** in the NVMe controller model (`build/devices.js`), counted at
command submission — **not** reconstructed from the retained `nvme.log`
(which merges repeats and truncates at ~6,000 entries; the page currently
shows those numbers labelled as a floor).

```js
machine.dev.nvme.totals = {
  total: 0, admin: 0, reads: 0, writes: 0, flushes: 0, other: 0,
  bytesRead: 0,          // sum of read transfer lengths, lifetime
  bytesWritten: 0,       // sum of write transfer lengths, lifetime
  byOpcode: { "00": 0, "01": 0, "02": 0 }  // key: opcode as 2-digit hex string,
                                           // same convention as nvme.log entries
};
```

Queue id 0 counts as admin; IO opcodes follow the existing classification in
the page's storage renderer (0x02 read, 0x01 write, 0x00 flush).

**Acceptance:** after a boot with disk activity,
`fakedevice.dev.nvme.totals.total` is ≥ the retained-log command count and
keeps growing past 6,000; `bytesWritten > 0` once the guest writes. The
Storage tab swaps the placeholder for the exact table.

## 4. `machine.dev.volumes` — storage device-view of volumes

**Track:** in the disk layer (`build/udif_disk.js` / devices), per GPT
partition (the GPT is synthesized device-side, so the partition table is
device truth) and per page-authored volume where the layer can attribute an
LBA range:

```js
machine.dev.volumes = Array<{
  name: string,          // GPT partition name (e.g. "System", "Data")
  role: string,          // short role/type label the layer knows, else ""
  sizeBytes: number|null,
  reads: number,         // read calls touching this volume's LBA range
  writes: number,        // write calls touching this volume's LBA range
  lastAccessIc: number   // machine instruction count at last access (0 = never)
}>;
```

Increment in the disk read/write path by LBA range. This is explicitly the
**device's view** — the page labels it as such and keeps guest mount state as
UART-announced truth. Do not try to infer guest mounts here.

**Acceptance:** with an IPSW dropped and the kernel booted,
`fakedevice.dev.volumes.length > 0` and the System volume's `reads` grows
during boot; the Storage tab renders the table.

## 5. `machine.dev.sep.state` — sepOS state snapshot

**Track:** in the SEP model, the state the model itself knows (not guesses
about sepOS internals):

```js
machine.dev.sep.state = {
  booted: boolean,
  endpoints: Array<{ id: number, name: string,
                     state: "down" | "discovered" | "session" | "active" }>,
  session: { established: boolean, kind: string },   // kind e.g. "sks"
  keybag:  { status: string },   // model vocabulary, e.g. "unknown" |
                                 // "locked" | "unlocked" | "no-bag"
  lastSks: string                // optional: last keystore result, short form
};
```

Update on the events that change it: discovery/EPMAP (endpoint states),
keystore session open/close, keybag-relevant sks replies. Event-driven, rare —
no per-instruction cost. Endpoint ids/names should match the pack's advertised
endpoint list the IOP tab already prints.

**Acceptance:** boot to the SEP frontier: `fakedevice.dev.sep.state.booted`
is `true`, endpoints list matches discovery, and `session`/`keybag` reflect
the model's actual state at the keybag wall. The IOP tab renders it under
"sepOS state (core view)".

## 6. `machine.lastTrace(n)` — execution-time trace ring

**Track:** a ring buffer (suggested capacity 256; expose it as
`machine.traceCapacity`) written **as instructions execute**:

```js
machine.lastTrace = function (n) -> Array<{ pc: BigInt, word: number, ic: number }>
// oldest first; word = the uint32 instruction word at capture time;
// ic = instruction count at capture.
```

Today the page's trace reads instruction words back from memory when viewed —
a self-modifying guest can make that word a lie; this ring is the truthful
version. Interpreter: capture per instruction in the step loop. JIT: capture
per instruction if affordable; if not, capture every block-entry PC + its
first word at minimum and note the granularity in a comment where you
implement it — the page renders whatever the ring holds and does not claim
more. If a max-speed escape hatch is needed, honour
`machine.traceEnabled === false` as "do not capture" (the page never sets it
today).

**Acceptance:** single-step a known sequence and compare:
`fakedevice.lastTrace(4)` entries' words equal the instruction words at those
PCs (spot-check with the backdoor `peek`) **as of execution**, including after
a `patch` — the patched word must appear in the ring. Trace tab shows the
"captured in the step loop" table.

## 7. Fast-engine (Wasm) parity: `lastPcs`, `caps`, snapshot, `excTrace`

The page currently stubs what the Wasm machine lacks (an empty `lastPcs`,
no-op breakpoint helpers). The stubs only fill gaps — real implementations
win automatically. Provide on the Wasm machine object:

- `machine.lastPcs(n)` — same semantics as the JS engine (last n PCs, oldest
  first), updated in its step loop.
- `machine.caps = { lastPcs: boolean, snapshot: boolean, excTrace: boolean,
  execTrace: boolean }` — truthful capability flags. The page's trace panel
  switches the fast engine to the full trace view when `caps.lastPcs` is true
  and the ring is non-empty; the debug export prints `caps` verbatim. (Setting
  `caps` on the JS machine too is welcome but not required.)
- `machine.snapshot()` / `machine.restore(snap)` — **the same object shape**
  the JS engine's `snapshot()` returns, so the page's existing JSON
  serialization (BigInt / typed-array / Map-safe) and the Save/Load buttons
  work unchanged, and a snapshot taken on one engine restores on the other.
  Detection is `typeof machine.snapshot === "function"` — no stub exists.
- `WasmCore.createMachine.excTrace` — call it the way the JS core calls
  `createMachine.excTrace` if the page has set it: same `rec` shape
  (`{undef, fetch, va, elr}`) and a sysregs accessor with
  `.get("3,0,5,2,0")` (ESR) / `.get("3,0,6,0,0")` (FAR). This lights up the
  traced-exception log on the fast engine.

**Acceptance:** tick "Fast engine", boot: `fakedevice.caps.lastPcs === true`,
`fakedevice.lastPcs(4).length > 0`, Trace tab shows the ring; Save snapshot →
file downloads; Reset, Load that file, Resume — the machine continues from
the snapshot's instruction count.

## 8. Hooks the page already offers: `onPanic` / `onEvent`

The page assigns these on both factories at load (only if unset — the
`excTrace` pattern), so **no page work is needed**; cores just call them:

```js
createMachine.onPanic({ text: string, pc: BigInt /* optional */ });
createMachine.onEvent(kind: string, text: string);
```

- Call `onPanic` when the core itself detects a guest panic or a fatal
  condition it can name. The page feeds it into the same panic path as the
  UART watcher (Problems card + timeline entry).
- Call `onEvent` for stage-worthy events the page cannot otherwise see (SEP
  session established, keybag state change, volume authored/served first
  time). Rare events only — this is not a logging firehose.

**Acceptance:** trigger a core-detected panic: the Problems card shows
"Core-reported panic". Fire a test `onEvent` from the console
(`createMachine.onEvent("test","hello")` after boot) and see it in the
Events tab.

---

## Suggested priority order

1. **`machine.mmuStats`** (JS engine first) — cheapest counters, highest
   diagnostic value per line.
2. **`machine.dev.nvme.totals`** — small, removes a known inexactness the
   page currently has to label as a floor.
3. **`machine.lastTrace`** (JS), then **Wasm `lastPcs` + `caps`** — truthful
   trace and fast-engine trace parity.
4. **`machine.jitHot`** — JIT visibility alongside the existing totals.
5. **`machine.dev.volumes`** — device-view storage truth.
6. **`machine.dev.sep.state`** — SEP session/keybag visibility; pairs with
   the keybag frontier work.
7. **Wasm snapshot/restore + `excTrace`** — the bigger parity lift.
8. **`onPanic` / `onEvent` calls** — tiny; fold into whichever item touches
   the relevant code next.

Every item is independently useful and independently shippable: land one,
regenerate the page (`node build/build_site.mjs`), flip its verify
assertion, run the full verification, push. The placeholders for the rest
keep standing, correctly, until their turn.
