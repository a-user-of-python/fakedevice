// proc_ident.cjs <snap> <startIc> <nInsns>: JIT to startIc, then interpret; at each EL0 svc whose lr is in the main
// image range (< 0x180000000), walk back from lr to the Mach-O header (peekQuiet) and print its identifier strings once.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap);
m.setJit(true); while (m.icount < Number(process.argv[3])) m.run(5e6); m.setJit(false);
const u32 = a => { const b = m.peekQuiet(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
const seen = new Set(); const N = Number(process.argv[4]);
for (let i = 0; i < N; i++) {
  if (m.curEl === 0 && u32(m.pc) === 0xD4001001) {
    const lr = m.regs[30];
    if (lr < 0x180000000n) {
      let h = lr & ~0x3FFFn, k = 0; while (u32(h) !== 0xFEEDFACF && k++ < 4096) h -= 0x4000n;
      const key = h.toString(16);
      if (!seen.has(key) && u32(h) === 0xFEEDFACF) {
        // code-signature identifier: LC_CODE_SIGNATURE (0x1d) -> blob (file offset == vm offset for __TEXT-start images is
        // not guaranteed, so search the CodeDirectory magic in the signature's VM range via __LINKEDIT mapping)
        let ident = '';
        { const ncmds = u32(h + 16n); let o = h + 32n; let linkVm = 0n, linkFo = 0n, csOff = 0n;
          for (let c = 0; c < ncmds; c++) { const cmd = u32(o), sz = u32(o + 4n);
            if (cmd === 0x19) { const nm = String.fromCharCode(...m.peekQuiet(o + 8n, 16)).replace(/\0.*$/, '');
              if (nm === '__LINKEDIT') { const b = m.peekQuiet(o + 24n, 32); const rd = i => { let v = 0n; for (let j = 7; j >= 0; j--) v = (v << 8n) | BigInt(b[i + j]); return v; }; linkVm = rd(0); linkFo = rd(16); } }
            if (cmd === 0x1d) csOff = BigInt(u32(o + 8n));
            o += BigInt(sz); }
          if (csOff && linkVm) { const slide = h - 0x100000000n; const a = linkVm + slide + (csOff - linkFo); const blob = m.peekQuiet(a, 0x400);
            for (let j = 0; j + 4 < blob.length; j += 4) if (blob[j] === 0xfa && blob[j + 1] === 0xde && blob[j + 2] === 0x0c && blob[j + 3] === 0x02) {
              const io = (blob[j + 20] << 24 | blob[j + 21] << 16 | blob[j + 22] << 8 | blob[j + 23]) >>> 0; let t = ''; for (let q = j + io; q < blob.length && blob[q]; q++) t += String.fromCharCode(blob[q]); ident = t; break; } } }
        console.log('ident', ident);
        seen.add(key); const bytes = m.peekQuiet(h, 0x8000); let s = '', out = [];
        for (const c of bytes) { if (c >= 32 && c < 127) s += String.fromCharCode(c); else { if (s.length >= 8 && /[a-z]/.test(s)) out.push(s); s = ''; } }
        console.log('image', key, 'x16', BigInt.asIntN(64, m.regs[16]), out.filter(x => /^\/|com\.|\.app|bin|daemon/.test(x)).slice(0, 8).join(' | '));
      }
    }
  }
  m.run(1);
}
