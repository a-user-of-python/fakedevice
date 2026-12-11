process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,mb=g.mbox;const hex=v=>v==null?'-':'0x'+BigInt(v).toString(16);
const orig=g.step;let seen=mb.a2iCount,done=0,pcs=[];const want=Number(process.env.NTH||1);
let w=want;
g.step=n=>{ if(mb.a2iCount!==seen&&done<1){ seen=mb.a2iCount; w--; if(w<=0){ done=1; let st='ready';
    for(let i=0;i<30000&&st!=='wfi';i++){ st=m.runCoproc(1,c=>{pcs.push(c.pc);}); }
  } } return orig(n); };
const T=m.icount+3e9;while(m.icount<T&&!done)m.run(1e4);
console.log('traced',pcs.length,'distinct',new Set(pcs.map(String)).size);
fs.writeFileSync('runs/fwtrace.out',pcs.map(hex).join('\n'));
