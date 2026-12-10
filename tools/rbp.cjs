// rbp.cjs <snap> <maxic> <pcHex>...: restore a wasm snapshot (env as when saved) and report each arrival at the given
// pcs (icount, guest seconds at 24 MHz, x0..x3) until maxic or a panic. Breakpoints re-arm after each hit.
process.env.CORE = 'wasm';
const S = require('../build/snap.cjs');
const [file, maxic, ...pcs] = process.argv.slice(2);
let u = ''; const m = S.machine(c => u += String.fromCharCode(c)); const s = S.load(file); m.restore(s.snap); u = s.uart;
const e = m.exports, P = pcs.map(p => BigInt('0x' + p.replace(/^0x/, ''))), hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const secs = () => ((m.icount + m.idleSkip) * Number(e.krnl_get_state(11)) / Number(e.krnl_get_state(16)) / 24e6).toFixed(3);
const rd = va => { const pa = BigInt.asUintN(64, BigInt(e.krnl_debug_va2pa(va))); return pa === (1n << 64n) - 1n ? null : BigInt.asUintN(64, BigInt(e.krnl_read_phys(pa, 8))); };
const bt = () => { let fp = BigInt.asUintN(64, BigInt(e.krnl_get_x(29))), out = [hx(e.krnl_get_x(30) | 0n)]; for (let i = 0; i < 16 && fp; i++) { const n = rd(fp), lr = rd(fp + 8n); if (n === null || lr === null) break; out.push((lr | 0xFFFFFF8000000000n).toString(16)); fp = n; } return out.join(' '); };
let k = 0; const arm = () => e.krnl_set_bp(P[k]);
// one breakpoint register: rotate through the pcs every slice
while (m.icount < Number(maxic)) {
  for (k = 0; k < P.length; k++) {
    arm(); m.run(500000);
    if (e.krnl_bp_hit()) { console.log('hit', P[k].toString(16), 'ic', m.icount, 't', secs() + 's', 'x0..3', [0,1,2,3].map(i => hx(e.krnl_get_x(i))).join(' '), 'bt', bt()); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); }
    if (!(m.status === 'ready' || m.status === 'wfi')) break;
  }
  if (/panic\(/.test(u.slice(-4000))) { console.log('PANIC ic', m.icount, 't', secs() + 's'); break; }
}
