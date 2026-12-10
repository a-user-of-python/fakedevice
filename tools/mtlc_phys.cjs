// mtlc_phys.cjs <snap> <physHex> <before> <after>: dump guest physical memory from a snapshot as 8-byte words.
process.env.CORE='wasm';
const S=require('../build/snap.cjs'); const s=S.load(process.argv[2]); const pa=BigInt('0x'+process.argv[3]); const bf=Number(process.argv[4]), af=Number(process.argv[5]);
const lo=Number(pa-0x800000000n)-bf, hi=Number(pa-0x800000000n)+af; const out=Buffer.alloc(hi-lo);
for(const [i,d] of s.snap.chunks){ const L=d.byteLength; if(i+L<=lo||i>=hi) continue; const b=Buffer.from(d.buffer,d.byteOffset,L); const a=Math.max(lo,i), z=Math.min(hi,i+L); b.copy(out,a-lo,a-i,z-i); }
for(let o=0;o<out.length;o+=16){ const w=[out.readBigUInt64LE(o),out.readBigUInt64LE(o+8)]; const t=out.slice(o,o+16).toString('latin1').replace(/[^\x20-\x7e]/g,'.'); console.log((0x800000000+lo+o).toString(16),w.map(x=>x.toString(16).padStart(16,'0')).join(' '),t); }
