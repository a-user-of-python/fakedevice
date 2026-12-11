// gfx_injbits.cjs <snap> <atIc> [bits]: restore, run to atIc (AP) with GFX_IRQ=1 so the firmware has consumed the job and idles, save a mem snapshot,
// then for each GPU status bit n (sgx+0x10a08) raise it as the interrupt cause, run the firmware to WFI and report what changed (watched PA ranges + fw MMIO writes).
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_TIMER=process.env.GFX_TIMER??'1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
while(m.icount<Number(process.argv[3]))m.run(1e6);
const tmp='/tmp/injbits.snap';S.save(m,tmp,u);
const hx=v=>BigInt(v).toString(16);
const watch=[[0x87b9f4000n,0x1000],[0x87b9f6000n,0x1000],[0x87b9fc000n,0x1000],[0x87b9fe000n,0x1000],[0x80cef8000n,0x8000],[0x80cff0000n,0x4000],[0x80cff3000n,0x1000],[0x80cfb4000n,0x1000],[0x80d0e4000n,0x2000],[0x80d108000n,0x1000],[0x80cf8c000n,0x1c000],[0x80d000000n,0xc000]];
const grab=()=>watch.map(([a,l])=>m.readBlock(a,l).slice());
const bits=(process.argv[4]||Array.from({length:64},(_,i)=>i).join(',')).split(',').map(Number);
for(const bit of bits){
  m.restore(S.load(tmp).snap);
  const g=m.dev.gfxCpu,hw=g.hw,sgx=hw.blocks[2],asc=hw.blocks[0];
  let ov=1n<<BigInt(bit);
  const rd=sgx.rd.bind(sgx),wr=sgx.wr.bind(sgx);
  sgx.rd=off=>off===0x10a08?ov:rd(off);
  sgx.wr=(off,v,sz)=>{if(off===0x10a10)ov&=~BigInt(v);return wr(off,v,sz);};
  asc.hwSrc[0]=()=>ov!==0n;
  const log=[];const old=m.coproc.onMmio;m.coproc.onMmio=(rw,addr,size,val,d)=>{if(rw==='w'||rw===1)log.push(hx(addr)+'='+hx(val));if(old)old(rw,addr,size,val,d);};
  const before=grab();hw.refresh();
  let st='ready',n=0;if(process.env.APRUN){const T=m.icount+Number(process.env.APRUN);while(m.icount<T)m.run(1e6);st=g.status;n=Number(process.env.APRUN);}else for(;n<200000&&!(st==='wfi'&&n>10);n+=1000)st=m.runCoproc(1000,()=>{});
  const after=grab();let ch=[];for(let i=0;i<watch.length;i++){const a=before[i],b=after[i];for(let k=0;k<a.length;k+=8){let d=false;for(let j=0;j<8;j++)if(a[k+j]!==b[k+j]){d=true;break;}if(d)ch.push(hx(watch[i][0]+BigInt(k)));}}
  console.log('bit',bit,'steps',n,st,'ov left',hx(ov),'mmio writes',log.length,log.slice(0,6).join(' '),'| changed',ch.length,ch.slice(0,8).join(' '));
}
