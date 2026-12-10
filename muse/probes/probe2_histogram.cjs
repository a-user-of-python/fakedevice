// probe2_histogram.cjs <snap>: restore shell snap, type gputest, get into the hang, then histogram AP pcs over
// many tiny slices; backtrace the hottest contexts; report AP-side device log deltas (what the AP pokes).
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const snapFile = process.argv[2];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const devLog0 = {}; for (const [k, d] of Object.entries(m.dev || {})) if (d && d.log) devLog0[k] = d.log.length;
m.queueUartRx('gputest\n');
S.runTo(m, m.icount + 1.5e8);                       // into the hang
console.log('in hang at ic', m.icount, 'uart tail:', JSON.stringify(u.slice(-40)));
const hist = new Map(); const N = 4000;
for (let i = 0; i < N; i++) { m.run(1500); const pc = hx(m.pc); const cur = hist.get(pc) || { n: 0, lr: hx(e.krnl_get_x(30)), fp: hx(e.krnl_get_x(29)), sp: hx(e.krnl_get_x(31) ?? 0n) }; cur.n++; hist.set(pc, cur); if (u.includes('gt: done')) break; }
const top = [...hist.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
console.log('--- top AP pcs over ' + N + ' samples ---');
for (const [pc, v] of top) console.log(pc, 'x' + v.n, 'lr', v.lr, 'fp', v.fp);
// backtrace when pc is the hottest one: walk the fp chain in the current context if we land there again
const rd = va => { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(va))); return pa === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))); };
const hot = top.length ? top[0][0] : null;
for (let i = 0; i < 20000 && hot; i++) { m.run(997); if (hx(m.pc) === hot) { let fp = BigInt.asUintN(64, BigInt(e.krnl_get_x(29))); const frames = [hot]; for (let d = 0; d < 20 && fp; d++) { const n = rd(fp), lr = rd(fp + 8n); if (n === null || lr === null) break; frames.push(lr.toString(16)); fp = n; } console.log('--- backtrace at hot pc ---\n' + frames.join('\n')); console.log('x0..7', [...Array(8).keys()].map(j => hx(e.krnl_get_x(j))).join(' ')); break; } }
console.log('--- AP device log deltas ---');
for (const [k, d] of Object.entries(m.dev || {})) { if (d && d.log && d.log.length !== (devLog0[k] || 0)) { const nw = d.log.slice(devLog0[k] || 0); console.log('DEV', k, 'new', nw.length, nw.slice(0, 40).map(en => en.join(' ')).join(' | ')); } if (d && d.unknown && d.unknown.size) console.log('DEV', k, 'unmodelled:', [...d.unknown].slice(0, 20).map(en => en.join(':')).join(' ')); }
console.log('STUB-MMIO top', [...m.mmioLog].sort((a, b) => b[1] - a[1]).slice(0, 15).map(en => en.join(':')).join(' '));
console.log('uart tail:', JSON.stringify(u.slice(-120)));
