// eff_tables.cjs <snap>: read AppleEffaceableStorage's state at the saved breakpoint: [x19] -> state; state+72 /
// state+80 -> helper / device-ops tables; print their function pointers (PAC stripped) and the state header.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2] || 'runs/eff.snap').snap);
const q = va => { const b = m.peekQuiet(va, 8); let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; };
const strip = v => (v & 0xfffffffffffn) | 0xfffff00000000000n;
const self = m.regs[19], st = strip(q(self));
console.log('self', self.toString(16), 'state', st.toString(16));
const sb = m.peekQuiet(st, 96); console.log('state[0:96]', Buffer.from(sb).toString('hex'));
for (const off of [72n, 80n]) {
  const t = strip(q(st + off)); const ent = [];
  for (let i = 0n; i < 12n; i++) ent.push(((i * 8n).toString()) + ':' + strip(q(t + i * 8n)).toString(16));
  console.log('ops' + off, t.toString(16), ent.join(' '));
}
// provider chain used by the unit/copy size getters: ops80[0] = ctx; ctx+16 -> provider table
const o80 = strip(q(st + 80n)), ctx = strip(q(o80)), pt = strip(q(ctx + 16n));
const pe = []; for (let i = 0n; i < 10n; i++) pe.push((i * 8n) + ':' + strip(q(pt + i * 8n)).toString(16));
console.log('ctx', ctx.toString(16), 'provider table', pt.toString(16), pe.join(' '));
const ctxb = m.peekQuiet(ctx, 64); console.log('ctx[0:64]', Buffer.from(ctxb).toString('hex'));
const p0 = strip(q(pt)); console.log('provider ctx[0:64]', Buffer.from(m.peekQuiet(p0, 64)).toString('hex'));
