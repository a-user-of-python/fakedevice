// Unit test for build/agx_shortcut.js on a fake memory: two completion contexts, three records -> stamps, unlink, type 1 event, mailbox.
const { attachShortcut } = require('../build/agx_shortcut.js');
const mem = new Map(); // byte-addressed
const W = (a, v, n) => { v = BigInt.asUintN(n * 8, BigInt(v)); for (let i = 0; i < n; i++) mem.set(a + BigInt(i), Number((v >> BigInt(8 * i)) & 0xffn)); };
const R = (a, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(mem.get(a + BigInt(i)) || 0); return v; };
let bp = 0n, bpHit = false, regs = {};
const c = { exports: { krnl_debug_va2pa: va => va, krnl_set_bp: p => { bp = p; }, krnl_bp_hit: () => { const h = bpHit; bpHit = false; return h ? 1 : 0; },
  krnl_get_x: r => regs[r], krnl_set_status: () => {} } };
const sent = [];
const m = { icount: 0, runCoproc: (n, cb) => cb(c), readPhys: R, writePhys: (a, v, n) => W(a, v, n), run: () => { m.icount += 1e6; return 'ready'; } };
const g = { running: true, status: 'wfi', mbox: { sendToAp: (p, e) => { sent.push([p, e]); return true; } } };
const logs = []; const sc = attachShortcut(m, g, { log: l => logs.push(l), quietAp: 2e6 });
// firmware globals
const S = 0x1000000n, EVS = 0x2000000n, RING = 0x3000000n, LIST = 0x4000000n;
W(0xffffff80000b2660n, S, 8); W(S + 0xd0n, EVS, 8); W(S + 0xd8n, RING, 8); W(EVS, 5, 4); W(EVS + 16n, 5, 4);
// two contexts on the list
const C1 = 0x5000000n, C2 = 0x5001000n, REC = 0x6000000n, ST = 0x7000000n;
W(LIST, C1, 8); W(LIST + 8n, C2 + 148n, 8);
W(C1 + 144n, 1, 4); W(C1 + 148n, C2, 8); W(C1 + 156n, LIST, 8);
W(C2 + 144n, 1, 4); W(C2 + 148n, 0, 8); W(C2 + 156n, C1 + 148n, 8);
const rec = (k, slot, val) => { const r = REC + BigInt(k * 64); W(r, ST + BigInt(k * 16), 8); W(r + 16n, val, 4); W(r + 20n, slot, 4); return r; };
W(C1 + 36n, 0b101, 4); W(C1 + 40n, rec(0, 3, 0x100), 8); W(C1 + 56n, rec(1, 40, 0x200), 8);   // group 1: records 0 and 2
W(C2 + 72n, 0b1, 4); W(C2 + 76n, rec(2, 97, 0x300), 8);                                   // group 2: record 0
// breakpoint at insert: simulate one hit
regs = { 0: LIST, 1: C2 }; bpHit = true; if (!g.onBp()) throw 'bp not taken';
m.run(); m.run(); m.run();   // 3e6 AP insns after the insert -> finish
const ok = (cond, what) => { console.log((cond ? 'PASS ' : 'FAIL ') + what); if (!cond) process.exitCode = 1; };
ok(R(ST, 4) === 0x100n && R(ST + 16n, 4) === 0x200n && R(ST + 32n, 4) === 0x300n, 'stamps written');
ok(R(C1 + 36n, 4) === 0n && R(C2 + 72n, 4) === 0n && R(C1 + 40n, 8) === 0n && R(C1 + 56n, 8) === 0n && R(C2 + 76n, 8) === 0n, 'masks and record pointers cleared');
ok(R(LIST, 8) === 0n && R(C1 + 144n, 4) === 0n && R(C2 + 144n, 4) === 0n && R(LIST + 8n, 8) === LIST, 'contexts unlinked, list empty (tail back to head)');
const e = RING + 5n * 56n;
ok(R(e, 4) === 1n && R(e + 4n, 4) === 8n && R(e + 8n, 4) === 0x100n && R(e + 12n, 4) === 0n && R(e + 16n, 4) === 2n, 'type 1 event: slots 3, 40, 97');
ok(R(EVS + 16n, 4) === 6n, 'event write index advanced');
ok(sent.length === 1 && sent[0][0] === 0x42000000000000n && sent[0][1] === 0x20n, 'mailbox 0x42 on endpoint 0x20');
ok(sc.jobs === 2 && sc.records === 3 && sc.events === 1, 'counters');
m.run(); m.run(); m.run(); ok(sent.length === 1, 'nothing more to finish');
console.log(logs.join('\n'));
