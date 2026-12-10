// probe6_stream.cjs <snap>: at the decoder-loop hit, find the input stream's start (scan back for LZFSE
// block magics from the input cursor in the decoder state) and dump the stream header + bytes at the cursor.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const snapFile = process.argv[2];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const pa = va => BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(BigInt(va))));
const rdq = va => { const p = pa(va); return p === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(p, 8))); };
m.queueUartRx('gputest\n');
e.krnl_set_bp(0xfffffff00953e50cn);
const end = m.icount + 8e8; let hit = false;
while (m.icount < end && !hit && (m.status === 'ready' || m.status === 'wfi')) { m.run(400000); if (e.krnl_bp_hit()) hit = true; }
if (!hit) { console.log('no hit'); process.exit(0); }
const x19 = BigInt.asUintN(64, BigInt(e.krnl_get_x(19)));
const cursor = rdq(x19 + 0x18n);
console.log('input cursor', hx(cursor));
// scan back up to 512KB in 8-byte steps over mapped pages, collecting bytes
const WIN = 512 * 1024, start = cursor - BigInt(WIN);
const bytes = new Map();
for (let a = start; a < cursor + 64n; a += 8n) { const q = rdq(a); if (q !== null) for (let j = 0; j < 8; j++) bytes.set((a + BigInt(j)).toString(), Number((q >> BigInt(8 * j)) & 0xffn)); }
const seq = (a, n) => { const o = []; for (let i = 0; i < n; i++) o.push(bytes.get((a + BigInt(i)).toString()) ?? -1); return o; };
const magics = [];
for (let a = start; a < cursor; a += 1n) { const w = seq(a, 4); if (w[0] === 0x62 && w[1] === 0x76 && w[2] === 0x78 && (w[3] === 0x62 || w[3] === 0x6e || w[3] === 0x64 || w[3] === 0x65)) magics.push([a, 'bv' + String.fromCharCode(w[2], w[3])]); }
console.log('magics before cursor:', magics.map(([a, t]) => hx(a) + ':' + t).join(' '));
if (magics.length) { const [a0] = magics[0]; console.log('stream start dump @', hx(a0), Buffer.from(seq(a0, 96).map(x => x & 0xff)).toString('latin1').replace(/[^\x20-\x7e]/g, '.')); console.log('hex:', seq(a0, 64).map(x => (x & 0xff).toString(16).padStart(2, '0')).join(' ')); console.log('cursor offset from stream start:', (cursor - a0).toString()); }
console.log('at cursor:', seq(cursor - 16n, 80).map(x => (x & 0xff).toString(16).padStart(2, '0')).join(' '));
