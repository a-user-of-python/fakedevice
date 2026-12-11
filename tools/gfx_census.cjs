process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,hw=g.hw;const hex=v=>'0x'+BigInt(v).toString(16);
const snap=()=>{const o={};for(const b of hw.blocks)for(const [off,c] of b.census)o[b.name+'+'+off.toString(16)]={r:c.r,w:c.w,last:c.last};return o;};
const A=snap();const T=m.icount+Number(process.env.RUN||3e7);while(m.icount<T)m.run(6e6);
const B=snap();
for(const k of Object.keys(B)){const a=A[k]||{r:0,w:0,last:0n};if(B[k].r!==a.r||B[k].w!==a.w)console.log(k,'r+',B[k].r-a.r,'w+',B[k].w-a.w,'last',hex(B[k].last));}
console.log('end',m.icount,'a2i',g.mbox.a2iCount);
