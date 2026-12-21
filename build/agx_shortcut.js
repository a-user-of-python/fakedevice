'use strict';
// TEMPORARY SHORTCUT, NOT GPU-DRAWN (STAGE5-LOG r133). The emulator finishes GPU jobs itself so the kernel's Metal clients
// (backboardd, SpringBoard) can go on. No GPU work runs: no pixel is drawn by the GPU pipeline. The real-GPU path is untouched;
// turn this off (page switch "GPU shortcut", or GFX_SHORTCUT=0) to get it back.
//
// What the firmware does on a real completion (static reading of armfw_g12p, fw function 0xffffff800000c698):
//  - every submitted job hangs a "completion context" on a list. fw 0xcc88 (list x0, ctx x1) inserts it (sorted by ctx+0,
//    ctx+144 = 1 while listed, next ctx+148, back-link ctx+156 = address of the pointer that points at ctx).
//  - a context holds three groups of up to 4 event records: pending mask at +36/+72/+108, record pointers at +40/+76/+112.
//    A record is {+0 stamp pointer (fw VA), +16 u32 value, +20 u32 event slot (0..127)}.
//  - when the GPU finishes, the firmware writes value -> *stamp for every pending record, sets bit `slot` in a 128-bit mask,
//    clears the record pointers and masks, unlinks the context, then posts a type 1 entry {+0 = 1, +4 = mask words 0-1,
//    +12 = mask words 2-3} into the event ring (state S+0xd0: +0 AP read index, +16 write index, 256 entries; ring S+0xd8,
//    56-byte entries; S = *(fw va 0xb2660)) and sends 0x42000000000000 on endpoint 0x20.
//  - kernel side: AGXFirmware::drainFirmwareEventRing (0xfffffff009324fe4) type 1 -> 0xfffffff009312b88 signals each slot;
//    the waiter compares its stamp with the value it expects.
// This module does the same steps from JS: a coprocessor breakpoint on 0xcc88 records the lists; once the firmware has idled
// for `quietAp` AP instructions with contexts still listed (on silicon the GPU would have finished by then), it completes them.
const FF = (1n << 64n) - 1n;
const INSERT_PC = 0xffffff800000cc88n, S_ADDR = 0xffffff80000b2660n;
const GROUPS = [[36n, 40n], [72n, 76n], [108n, 112n]];
function attachShortcut(m, g, opts = {}) {
  const log = opts.log || (() => {});
  const ENV = (typeof process !== 'undefined' && process.env) || {};
  const insertPc = BigInt(opts.insertPc || ENV.GFX_SHORTCUT_PC || INSERT_PC);   // override: tests only
  const quietAp = Number(opts.quietAp || ENV.GFX_SHORTCUT_QUIET || 3e6);
  const st = { on: true, label: 'GPU shortcut: jobs finished by the emulator, NOT GPU-drawn', inserts: 0, jobs: 0, records: 0, events: 0,
    lists: [], lastInsert: 0, needArm: true, history: [] };
  const H = s => { st.history.push(s); if (st.history.length > 200) st.history.shift(); log(s); };
  const pa = va => { let o = null; m.runCoproc(0, c => { const p = BigInt.asUintN(64, BigInt(c.exports.krnl_debug_va2pa(BigInt.asUintN(64, va)))); if (p !== FF) o = p; }); return o; };
  const rd = (va, n = 8) => { const p = pa(va); return p === null ? null : BigInt(m.readPhys(p, n)); };
  const wr = (va, v, n = 8) => { const p = pa(va); if (p === null) return false; m.writePhys(p, BigInt.asUintN(n * 8, BigInt(v)), n); return true; };
  const hex = v => '0x' + BigInt.asUintN(64, BigInt(v)).toString(16);
  const arm = () => { m.runCoproc(0, c => c.exports.krnl_set_bp(insertPc)); st.needArm = false; };
  // Called by coproc.js g.step when the core stops 'halted': true if it was our breakpoint (the step goes on).
  g.onBp = () => {
    let hit = false, list = 0n, ctx = 0n;
    m.runCoproc(0, c => { if (c.exports.krnl_bp_hit()) { hit = true; list = BigInt.asUintN(64, BigInt(c.exports.krnl_get_x(0))); ctx = BigInt.asUintN(64, BigInt(c.exports.krnl_get_x(1))); c.exports.krnl_set_bp(0n); c.exports.krnl_set_status(0); } });
    if (!hit) return false;
    st.inserts++; st.lastInsert = m.icount;
    if (!st.lists.includes(list)) { st.lists.push(list); if (st.lists.length > 16) st.lists.shift(); }
    if (st.inserts <= 20) H('gpu shortcut: job context ' + hex(ctx) + ' queued on list ' + hex(list) + ' (AP icount ' + m.icount + ')');
    m.runCoproc(1, () => {});                                   // step over the breakpoint, then re-arm it
    arm();
    return true;
  };
  function postFlag(mask) {
    const S = rd(S_ADDR); if (!S) return 'no S';
    const sp = rd(S + 0xd0n), ring = rd(S + 0xd8n); if (!sp || !ring) return 'no event ring';
    const w = Number(rd(sp + 16n, 4)), r = Number(rd(sp, 4)), nw = (w + 1) & 0xff;
    if (nw === r) return 'event ring full';
    const e = ring + BigInt(w * 56);
    for (let k = 0n; k < 56n; k += 8n) wr(e + k, 0n);
    wr(e, 1n, 4); for (let i = 0; i < 4; i++) wr(e + 4n + BigInt(4 * i), mask[i], 4);
    wr(sp + 16n, BigInt(nw), 4);
    if (!g.mbox || !g.mbox.sendToAp) return 'no mailbox';
    if (!g.mbox.sendToAp(0x42000000000000n, 0x20n)) return 'mailbox full';
    st.events++; return 'ok';
  }
  function finish() {
    const mask = [0n, 0n, 0n, 0n], slots = []; let jobs = 0, recs = 0;
    for (const list of st.lists) {
      let ctx = rd(list), n = 0;
      while (ctx && n++ < 64) {
        const next = rd(ctx + 148n) || 0n;
        if (rd(ctx + 144n, 4) === 1n) {
          for (const [mo, ao] of GROUPS) {
            let bits = Number(rd(ctx + mo, 4) || 0n);
            for (let i = 0; bits && i < 4; i++, bits >>= 1) {
              if (!(bits & 1)) continue;
              const rec = rd(ctx + ao + BigInt(8 * i)); if (!rec) continue;
              const stamp = rd(rec), val = rd(rec + 16n, 4), slot = Number(rd(rec + 20n, 4));
              if (stamp === null || val === null || !(slot >= 0 && slot < 128)) { H('gpu shortcut: odd record ' + hex(rec) + ' in context ' + hex(ctx)); continue; }
              wr(stamp, val, 4); mask[slot >> 5] |= 1n << BigInt(slot & 31); slots.push(slot);
              wr(ctx + ao + BigInt(8 * i), 0n); recs++;
            }
            wr(ctx + mo, 0n, 4);
          }
          const back = rd(ctx + 156n);                           // unlink, as the firmware does (0xc7e8..0xc810)
          if (next) wr(next + 156n, back || 0n); else wr(list + 8n, back || 0n);
          if (back) wr(back, next);
          wr(ctx + 144n, 0n, 4); jobs++;
        }
        ctx = next;
      }
    }
    // r141: jobs the emulated GPU drew (build/agx_draw.js) carry their own completion stamps (JobMeta in the TA/3D record):
    // write the value to the stamp and the firmware stamp and raise the job's event slot, as the firmware does on completion.
    const drawn = g.draw && g.draw.completions ? g.draw.completions.splice(0) : [];
    for (const k of drawn) { wr(k.stamp, k.value, 4); wr(k.fwStamp, k.value, 4); mask[k.slot >> 5] |= 1n << BigInt(k.slot & 31); slots.push(k.slot); recs++; }
    if (!jobs && !drawn.length) return;
    st.jobs += jobs; st.records += recs;
    const r = recs ? postFlag(mask) : 'no records';
    H('gpu shortcut: completed ' + jobs + ' queued job context(s)' + (drawn.length ? `, ${drawn.length} job(s) drawn by the emulated GPU (${drawn.map(k => k.what + ' stamp 0x' + k.stamp.toString(16) + '=0x' + k.value.toString(16)).join(', ')})` : ' (NOT GPU-drawn)') + ': ' + recs + ' completion value(s) written, event slots [' + slots.join(',') + '], signal ' + r);
  }
  const run0 = m.run.bind(m);
  m.run = max => {
    const s = run0(max);
    if (st.on && g.running) {
      if (st.needArm) arm();
      if ((st.lists.length || (g.draw && g.draw.completions && g.draw.completions.length)) && g.status === 'wfi' && m.icount - st.lastInsert >= quietAp) { st.lastInsert = m.icount; finish(); }
    }
    return s;
  };
  (m.snapExtras = m.snapExtras || []).push({ name: 'gpuShortcut', snapshot: () => ({ lists: st.lists.map(String), lastInsert: st.lastInsert }),
    restore: s => { st.lists = (s.lists || []).map(BigInt); st.lastInsert = s.lastInsert || 0; st.needArm = true; } });
  H('gpu shortcut: ON. ' + st.label + '.');
  return st;
}
module.exports = { attachShortcut, INSERT_PC };
