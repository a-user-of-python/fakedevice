// probe5_state.cjs <snap>: breakpoint the decoder loop, dump the decoder state struct (x19) and the
// memory its pointer fields reference (the compressed input / output), to see what never progresses.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const snapFile = process.argv[2];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const pa = va => BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(BigInt(va))));
const rdq = va => { const p = pa(va); return p === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(p, 8))); };
const rdbytes = (va, n) => { const out = []; for (let i = 0; i < n; i += 8) { const q = rdq(BigInt(va) + BigInt(i)); if (q === null) return null; for (let j = 0; j < 8 && i + j < n; j++) out.push(Number((q >> BigInt(8 * j)) & 0xffn)); } return out; };
m.queueUartRx('gputest\n');
const BP = 0xfffffff00953e50cn; e.krnl_set_bp(BP);
const end = m.icount + 8e8; let hit = false;
while (m.icount < end && !hit && (m.status === 'ready' || m.status === 'wfi')) { m.run(400000); if (e.krnl_bp_hit()) hit = true; }
if (!hit) { console.log('no hit'); process.exit(0); }
console.log('hit at ic', m.icount);
console.log('x0..30', [...Array(31).keys()].map(i => hx(e.krnl_get_x(i))).join(' '));
const x19 = BigInt.asUintN(64, BigInt(e.krnl_get_x(19)));
console.log('x19 (state) =', hx(x19));
const st = []; for (let i = 0; i < 160; i += 8) { const q = rdq(x19 + BigInt(i)); st.push(q); console.log('state+0x' + i.toString(16), q === null ? '??' : hx(q)); }
for (let i = 0; i < st.length; i++) { const q = st[i]; if (q && q > 0xffffff0000000000n && q < 0xffffffffffffff00n) { const bs = rdbytes(q, 64); if (bs) console.log('mem@state+0x' + (i * 8).toString(16), hx(q), Buffer.from(bs).toString('latin1').replace(/[^\x20-\x7e]/g, '.') + ' | ' + bs.slice(0, 32).map(x => x.toString(16).padStart(2, '0')).join(' ')); } }
