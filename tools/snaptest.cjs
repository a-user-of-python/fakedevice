// snaptest.cjs <saveAt> <runTo>: checks wasm-core save/restore. Boots fresh to saveAt, saves; then (a) continues
// to runTo, (b) builds a fresh machine, restores, runs to runTo. The two must match (icount, pc, regs, UART).
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const [at, to] = process.argv.slice(2).map(Number), file = process.env.SNAP || '/tmp/snaptest.snap';
const st = (m, u) => ({ ic: m.icount, pc: m.pc.toString(16), x: [...Array(31).keys()].map(i => m.regs[i].toString(16)).join(','), uart: u.length, tail: u.slice(-200) });
let ua = ''; const a = S.machine(c => ua += String.fromCharCode(c));
S.runTo(a, at); let t0 = Date.now(); S.save(a, file, ua); console.log('saved', at, 'in', Date.now() - t0, 'ms', (fs.statSync(file).size / 1e6).toFixed(1), 'MB');
S.runTo(a, to); const A = st(a, ua);
let ub = ''; const b = S.machine(c => ub += String.fromCharCode(c));
t0 = Date.now(); const s = S.load(file); b.restore(s.snap); ub = s.uart; console.log('restored in', Date.now() - t0, 'ms');
S.runTo(b, to); const B = st(b, ub);
const same = JSON.stringify(A) === JSON.stringify(B);
console.log(same ? 'MATCH' : 'MISMATCH', JSON.stringify(A).slice(0, 300)); if (!same) console.log('B', JSON.stringify(B).slice(0, 300));
process.exit(same ? 0 : 1);
