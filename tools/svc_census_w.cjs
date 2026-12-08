// svc_census_w.cjs <startIc> <nInsns>: fresh boot (CORE=wasm recommended) to startIc, then single-step nInsns and
// log every EL0 svc: x16 (syscall / negative = Mach trap), image identifier (Mach-O header found by walking back
// from pc), pc, lr, x0..x2. Summary counts per (ident, x16) at the end.
const S = require('../build/snap.cjs');
const m = S.machine(() => {});
const start = Number(process.argv[2]), N = Number(process.argv[3]);
while (m.icount < start && m.status === 'ready') m.run(Math.min(5e6, start - m.icount));
const u32 = a => { const b = m.peekQuiet(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
const identCache = new Map();
function ident(pc) {
  let h = pc & ~0x3FFFn, k = 0; while (u32(h) !== 0xFEEDFACF && k++ < 8192) h -= 0x4000n;
  const key = h.toString(16); if (identCache.has(key)) return identCache.get(key);
  let id = key;
  if (u32(h) === 0xFEEDFACF) {
    const ncmds = u32(h + 16n); let o = h + 32n;
    for (let c = 0; c < ncmds; c++) { const cmd = u32(o), sz = u32(o + 4n);
      if (cmd === 0xD) { const off = u32(o + 8n); id = String.fromCharCode(...m.peekQuiet(o + BigInt(off), 80)).replace(/\0.*$/s, ''); break; }  // LC_ID_DYLIB
      o += BigInt(sz); }
    if (id === key) {   // main executable: code-signing identifier (LC_CODE_SIGNATURE via __LINKEDIT)
      let linkVm = 0n, linkFo = 0n, csOff = 0n, textVm = 0n; o = h + 32n;
      for (let c = 0; c < ncmds; c++) { const cmd = u32(o), sz = u32(o + 4n);
        if (cmd === 0x19) { const nm = String.fromCharCode(...m.peekQuiet(o + 8n, 16)).replace(/\0.*$/s, ''); const b = m.peekQuiet(o + 24n, 32);
          const rd = i => { let v = 0n; for (let j = 7; j >= 0; j--) v = (v << 8n) | BigInt(b[i + j]); return v; };
          if (nm === '__TEXT') textVm = rd(0); if (nm === '__LINKEDIT') { linkVm = rd(0); linkFo = rd(16); } }
        if (cmd === 0x1d) csOff = BigInt(u32(o + 8n));
        o += BigInt(sz); }
      if (csOff && linkVm) { const a = linkVm + (h - textVm) + (csOff - linkFo); const blob = m.peekQuiet(a, 0x800);
        for (let j = 0; j + 24 < blob.length; j += 4) if (blob[j] === 0xfa && blob[j + 1] === 0xde && blob[j + 2] === 0x0c && blob[j + 3] === 0x02) {
          const io = (blob[j + 20] << 24 | blob[j + 21] << 16 | blob[j + 22] << 8 | blob[j + 23]) >>> 0; let t = ''; for (let q = j + io; q < blob.length && blob[q]; q++) t += String.fromCharCode(blob[q]); id = 'main ' + t; break; } }
    }
    if (id === key) { const b = m.peekQuiet(h, 0x6000); let s = '', best = '';
      for (const c of b) { if (c >= 32 && c < 127) s += String.fromCharCode(c); else { if (!best && /^\/(usr|sbin|bin|System)\//.test(s)) best = s; s = ''; } }
      id = 'main@' + key + (best ? ' ' + best : ''); }
  }
  identCache.set(key, id); return id;
}
const counts = new Map(), last = new Map(); let shown = 0;
for (let i = 0; i < N && m.status === 'ready'; i++) {
  if (m.curEl === 0 && u32(m.pc) === 0xD4001001) {
    const x16 = BigInt.asIntN(64, m.regs[16]), id = ident(m.pc);
    const k = id + ' ' + x16; counts.set(k, (counts.get(k) || 0) + 1);
    const asid = (m.sysregs.get('3,0,2,0,0') >> 48n).toString(16);
    last.set(asid + ' sp' + m.sp.toString(16), 'ic ' + m.icount + ' ' + id + ' x16 ' + x16 + ' pc ' + m.pc.toString(16) + ' lr ' + m.regs[30].toString(16) + ' x0 ' + m.regs[0].toString(16) + ' x1 ' + m.regs[1].toString(16) + ' x2 ' + m.regs[2].toString(16));
    const cstr = a => { const b = m.peekQuiet(a, 160); let t = ''; for (const c of b) { if (!c) break; t += String.fromCharCode(c); } return t; };
    const pathArg = [5, 33, 338, 339, 340, 188, 190, 136, 137, 128, 10, 59, 15, 16, 461, 463].includes(Number(x16)) ? ' "' + cstr(m.regs[0]) + '"' : '';
    if (m.icount >= Number(process.env.FROM || 0) && shown++ < Number(process.env.SHOW || 200)) console.log('ic', m.icount, 'asid', asid, 'sp', m.sp.toString(16), id + pathArg, 'x16', x16, 'pc', m.pc.toString(16), 'lr', m.regs[30].toString(16), 'x0', m.regs[0].toString(16), 'x1', m.regs[1].toString(16), 'x2', m.regs[2].toString(16));
  }
  if (process.env.BT && m.curEl === 0 && u32(m.pc) === 0xD4001001 && m.icount >= Number(process.env.FROM || 0)) {
    let fp = m.regs[29], ch = [];
    for (let j = 0; j < 20 && fp; j++) { const b = m.peekQuiet(fp, 16); let nfp = 0n, lr = 0n; for (let q = 7; q >= 0; q--) { nfp = (nfp << 8n) | BigInt(b[q]); lr = (lr << 8n) | BigInt(b[8 + q]); } lr &= 0x7FFFFFFFFFn; ch.push(lr.toString(16) + (lr < 0x180000000n ? '*' : '')); fp = nfp; }
    console.log('   bt', ch.join(' '));
  }
  m.run(1);
}
console.log('END ic', m.icount, m.status);
console.log('LAST svc per (asid, thread sp):'); for (const [k, v] of last) console.log(' ', k, v);
for (const [k, v] of [...counts].sort((a, b) => b[1] - a[1])) console.log(v, k);
