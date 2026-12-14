// gfx_jobdump.cjs <snap> <outdir>: run (GFX_IRQ=1) to the 2nd AP doorbell, dump job structs/cmdbuf/stamps to files for offline decode.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ=process.env.GFX_IRQ||'1';process.env.GFX_IRQ_MAX=process.env.GFX_IRQ_MAX||'1';
const fs=require('fs');const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const out=process.argv[3]||'/tmp/jd';fs.mkdirSync(out,{recursive:true});
const N=Number(process.env.N||2);
const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
console.log('doorbell',cnt,'ic',m.icount);
const regs={ta:[0x87b9f4000n,0x1000],td:[0x87b9f68c0n-0x8c0n,0x1000],work:[0x85f8bc000n+0xa000n,0x1000],job:[0x80d0e4000n,0x1c000],job2:[0x80d108000n,0x1000],cmd:[0x80d1f8000n,0x8000],stamp:[0x87b9fc000n,0x1000],stamp3:[0x87b9fe000n,0x1000]};
for(const [k,[pa,len]] of Object.entries(regs)){const b=Buffer.alloc(len);for(let i=0;i<len;i+=8){const v=m.readPhys(pa+BigInt(i),8)||0n;b.writeBigUInt64LE(BigInt(v),i);}fs.writeFileSync(out+'/'+k+'.bin',b);console.log(k,pa.toString(16),len);}
