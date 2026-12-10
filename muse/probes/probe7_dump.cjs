// probe7_dump.cjs <snap> <out>: at the decoder-loop hit, dump the input stream (from 2 bytes before the
// decoder state's input cursor) to a host file for offline analysis.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs'), fs = require('fs');
const [snapFile, out] = [process.argv[2], process.argv[3]];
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
const cursor = rdq(x19 + 0x18n), total = rdq(x19 + 0x20n);
console.log('cursor', hx(cursor), 'state+0x20', hx(total));
const startAt = cursor - 2n, N = 230000, buf = Buffer.alloc(N); let got = 0;
for (let a = startAt; a < startAt + BigInt(N); a += 8n) { const q = rdq(a); if (q === null) break; for (let j = 0; j < 8; j++) buf[Number(a - startAt) + j] = Number((q >> BigInt(8 * j)) & 0xffn); got += 8; }
fs.writeFileSync(out, buf.subarray(0, got));
console.log('wrote', got, 'bytes to', out, 'head:', buf.subarray(0, 16).toString('hex'));
