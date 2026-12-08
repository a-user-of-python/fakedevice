// svc_return_w.cjs <startIc> <x16> <maxSteps>: fresh boot to startIc, step to the next EL0 svc with that x16,
// dump x0..x5 and memory at x1, then report whether that thread (same sp) ever reaches pc+4 in EL0 (svc return).
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const start = Number(process.argv[2]), want = BigInt(process.argv[3]), N = Number(process.argv[4]);
while (m.icount < start) m.run(Math.min(5e6, start - m.icount));
const u32 = a => { const b = m.peekQuiet(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
let i = 0; while (!(m.curEl === 0 && u32(m.pc) === 0xD4001001 && BigInt.asIntN(64, m.regs[16]) === want) && i++ < N) m.run(1);
const pc = m.pc, sp = m.sp; console.log('svc', want, 'ic', m.icount, 'pc', pc.toString(16), 'sp', sp.toString(16), 'x0..5', [0,1,2,3,4,5].map(k => m.regs[k].toString(16)).join(' '));
console.log('mem@x1', hex(m.peekQuiet(m.regs[1], 32)));
for (i = 0; i < N; i++) { m.run(1); if (m.curEl === 0 && m.pc === pc + 4n && m.sp === sp) { console.log('returned at ic', m.icount, 'x0', m.regs[0].toString(16), 'mem@x0buf', hex(m.peekQuiet(0x16af6f128n, 16))); process.exit(0); } }
console.log('never returned within', N, 'steps; ic', m.icount);
