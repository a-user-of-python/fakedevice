// swap_find.cjs <snap> <cmd> <budgetIc>: restore snapshot, type <cmd> (fbtest), run, then scan guest RAM for the fbtest surface (row boundary bytes 00 00 ff ff ff 00 00 ff)
// and for 8/4-byte values that equal the surface PA (>>0 and >>12) elsewhere in RAM (swap record candidates).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,cmd,budget]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
m.queueUartRx(cmd+'\n'); const end=m.icount+Number(budget); while(m.icount<end&&!u.includes('fb: done')) m.run(1e6); if(process.env.RUNMORE){ const e2=m.icount+Number(process.env.RUNMORE); while(m.icount<e2) m.run(1e6); } console.log('ic',m.icount, u.includes('fb: done'));
const BASE=0x800000000n, SIZE=0x100000000n, CH=0x400000; const pat=Buffer.from('0000ffffff0000ff','hex'); const hits=[];
for(let a=0n;a<SIZE;a+=BigInt(CH)){ const b=Buffer.from(m.readBlock(BASE+a,CH)); let i=-1; while((i=b.indexOf(pat,i+1))>=0){ if(hits.length<40) hits.push(BASE+a+BigInt(i)); } }
console.log('row-boundary hits',hits.map(h=>h.toString(16)).join(' '));
if(hits.length){ const first=hits.map(h=>h-413n*4n).filter(p=>p>0n); console.log('candidate row starts',first.slice(0,8).map(h=>h.toString(16)).join(' ')); }
if(process.env.PA){ const pa=BigInt('0x'+process.env.PA); const cands={ 'pa8':pa,'pa8pg':pa&~0xfffn,'pfn4k':pa>>12n,'pfn16k':pa>>14n };
  const found={}; for(const k of Object.keys(cands)) found[k]=[];
  const mk=(v,n)=>{const b=Buffer.alloc(n); if(n===8) b.writeBigUInt64LE(v); else b.writeUInt32LE(Number(v)); return b;};
  const pats={ 'pa8':mk(cands.pa8,8),'pa8pg':mk(cands.pa8pg,8),'pfn4k':mk(cands.pfn4k,4),'pfn16k':mk(cands.pfn16k,4) };
  for(let a=0n;a<SIZE;a+=BigInt(CH)){ const b=Buffer.from(m.readBlock(BASE+a,CH)); for(const k of Object.keys(pats)){ let i=-1; while((i=b.indexOf(pats[k],i+1))>=0){ if((k==='pa8'||k==='pa8pg')&&i%8) continue; if(found[k].length<20) found[k].push((BASE+a+BigInt(i)).toString(16)); } } }
  for(const k of Object.keys(found)) console.log(k,found[k].join(' '));
}
if(process.env.PTE){ const pa=BigInt('0x'+process.env.PTE); const lo=Number(pa&0xfffff000n)>>>0, hi=Number(pa>>32n); const out=[];
  for(let a=0n;a<SIZE&&out.length<30;a+=BigInt(CH)){ const raw=m.readBlock(BASE+a,CH); const u32=new Uint32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+CH)); for(let i=0;i<u32.length;i+=2){ if(((u32[i]&0xfffff000)>>>0)===lo&&(u32[i+1]&0xffff)===hi) out.push([(BASE+a+BigInt(i*4)).toString(16),u32[i].toString(16),u32[i+1].toString(16)].join(':')); } }
  console.log('pte-like',out.join(' ')); }
