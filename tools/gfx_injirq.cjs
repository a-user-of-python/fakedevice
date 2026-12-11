// gfx_injirq.cjs <snap> <atIc> <irqList>: after the firmware consumed the job (GFX_IRQ/GFX_TIMER on), raise each gfx-asc hardware interrupt source n (event type 1, number n) once
// and report fw MMIO writes and shared-memory changes over APRUN (default 3e7) AP insns.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';process.env.GFX_TIMER=process.env.GFX_TIMER??'1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
while(m.icount<Number(process.argv[3]))m.run(1e6);
const tmp='/tmp/injirq.snap';S.save(m,tmp,u);const hx=v=>BigInt(v).toString(16);
const watch=[[0x87b9f4000n,0x1000],[0x87b9f6000n,0x1000],[0x87b9fc000n,0x1000],[0x87b9fe000n,0x1000],[0x80cef8000n,0x8000],[0x80cff0000n,0x4000],[0x80cff3000n,0x1000],[0x80cfb4000n,0x1000],[0x80d0e4000n,0x2000],[0x80d108000n,0x1000]];
const grab=()=>watch.map(([a,l])=>m.readBlock(a,l).slice());
for(const n of process.argv[4].split(',').map(Number)){
  m.restore(S.load(tmp).snap);const g=m.dev.gfxCpu,asc=g.hw.blocks[0];let lvl=true;
  asc.hwSrc[n]=()=>lvl;const rd=asc.rd.bind(asc);asc.rd=(o,sz)=>{const r=rd(o,sz);if(o===0x81c&&(r&0xffffn)===BigInt(n)&&(r>>16n)===1n)lvl=false;return r;};
  const log=[];const old=m.coproc.onMmio;m.coproc.onMmio=(rw,a,sz,v,d)=>{if(rw==='w'||rw===1)log.push(hx(a)+'='+hx(v));if(old)old(rw,a,sz,v,d);};
  const before=grab();g.hw.refresh();const T=m.icount+Number(process.env.APRUN||3e7);while(m.icount<T)m.run(1e6);
  const after=grab();const ch=[];for(let i=0;i<watch.length;i++){const a=before[i],b=after[i];for(let k=0;k<a.length;k+=8){for(let j=0;j<8;j++)if(a[k+j]!==b[k+j]){ch.push(hx(watch[i][0]+BigInt(k)));break;}}}
  console.log('irq',n,'consumed',!lvl,'mmio writes',log.length,log.slice(0,8).join(' '),'| changed',ch.length,ch.slice(0,8).join(' '));
}
