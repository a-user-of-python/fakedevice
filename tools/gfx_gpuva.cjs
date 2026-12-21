// gfx_gpuva.cjs <snap> <N> <ttbrPa> <outdir> va...: dump 0x4000 bytes of each GPU VA page (user ctx walk) to outdir/<va>.bin and print nonzero qwords (first 24).
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const fs=require('fs');const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const N=Number(process.argv[3]);const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
const rd=p=>BigInt(m.readPhys(p,8)||0);
function walk(t,va){let tb=t;for(const sh of [36n,25n,14n]){const e=rd(tb+((va>>sh)&0x7ffn)*8n);if(!(e&1n))return null;tb=e&0xfffffffffc000n;if(sh===14n)return tb;}}
const T0=BigInt(process.argv[4]),out=process.argv[5];fs.mkdirSync(out,{recursive:true});
for(const a of process.argv.slice(6)){const va=BigInt(a)&~0x3fffn;const pa=walk(T0,va);if(pa===null){console.log(a,'unmapped');continue;}
 const b=Buffer.alloc(0x4000);for(let i=0;i<0x4000;i+=8)b.writeBigUInt64LE(rd(pa+BigInt(i)),i);fs.writeFileSync(out+'/'+va.toString(16)+'.bin',b);
 let n=0,s='';for(let i=0;i<0x4000&&n<24;i+=8){const v=b.readBigUInt64LE(i);if(v){s+=' '+i.toString(16)+':'+v.toString(16);n++;}}console.log(a,'pa',pa.toString(16),s);}
