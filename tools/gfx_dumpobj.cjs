process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
while(m.icount<Number(process.argv[3]))m.run(6e6);
const P=0x80cfb4000n;let out='';
for(let k=0n;k<0x200n;k+=8n){const v=m.readPhys(P+k,8);if(v!==0n)out+='+'+k.toString(16)+' '+v.toString(16)+'  '+Buffer.from(v.toString(16).padStart(16,'0'),'hex').reverse().toString('latin1').replace(/[^ -~]/g,'.')+'\n';}
console.log(out);
