// gfx_postinj.cjs <snap>: restore a snapshot where the firmware holds submitted jobs and idles; for each trial "bit:submask" (env TRIALS, default all bits with mask 0xf)
// post that hardware event through hw.postStatus, run the firmware single-stepped (env N=300000) and report: reached target pcs (env WATCH hex list), fw MMIO writes, steps, final status.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const tmp='/tmp/postinj.snap';S.save(m,tmp,u);
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const WATCH=new Set((process.env.WATCH||'c698,1acdc,1b008,1df3c,2d45c,2d5b4,b934,20e70').split(',').map(s=>BigInt('0x'+s)|0xffffff8000000000n));
const trials=(process.env.TRIALS||[2,3,4,5,10,11,17].map(b=>b+':0xf').join(',')).split(',');
const N=Number(process.env.N||300000);
for(const t of trials){
  m.restore(S.load(tmp).snap);
  const g=m.dev.gfxCpu,hw=g.hw; hw.setIrqModel(true);
  const [b,mask]=t.split(':'); if(b!=='none') hw.postStatus(Number(b),BigInt(mask||0));
  const log=[],hit=new Map();let nm=g.trace.mmio.length,steps=0,st='ready';
  while(steps<N){
    st=m.runCoproc(1,c=>{const p=BigInt.asUintN(64,BigInt(c.pc));if(WATCH.has(p)&&!hit.has(p))hit.set(p,steps);});steps++;
    if(g.trace.mmio.length>nm){for(let i=nm;i<g.trace.mmio.length;i++){const e=g.trace.mmio[i];if(e[0]==='w'||e[0]===1)log.push(hx(e[1]).slice(-6)+'='+hx(e[3]));}nm=g.trace.mmio.length;}
    if(st==='wfi'&&steps>20)break; if(st!=='ready'&&st!=='wfi')break;
  }
  console.log(t,'steps',steps,st,'hit',[...hit].map(([p,s])=>hx(p).slice(-5)+'@'+s).join(' '),'| w',log.length,log.slice(0,12).join(' '));
}
