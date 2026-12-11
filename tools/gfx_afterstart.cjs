// gfx_afterstart.cjs <snap> <triggerPaHex> <out.json>: restore, run (firmware slices capped at 50 insns after AP ic 11.4432e9 so the stepping can be caught), and when the firmware
// writes the trigger MMIO address, record the next MAXSTEP firmware steps (pc + x0..x30) to <out.json>; decode with tools/gfx_fwmem.py (all addresses: lo=0 hi=2^64).
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const g=m.dev.gfxCpu;const trig=BigInt(process.argv[3]);let armed=false,rec=false;const steps=[];const orig=g.step.bind(g);const MAX=Number(process.env.MAXSTEP||30000);
const old=m.coproc.onMmio;m.coproc.onMmio=(rw,addr,sz,v,d)=>{if(!rec&&BigInt(addr)===trig&&(rw==='w'||rw===1))armed=true;if(old)old(rw,addr,sz,v,d);};
g.step=n=>{ if(m.icount>Number(process.env.FROM||11.4432e9)){ if(armed&&!rec){rec=true;}
  if(rec){let st='ready';for(let i=0;i<n&&steps.length<MAX&&st==='ready';i++)st=m.runCoproc(1,c=>{steps.push([c.pc.toString(16),...Array.from({length:31},(_,k)=>c.regs[k].toString(16))]);});g.status=st;return st;}
  return orig(Math.min(n,50)); } return orig(n); };
const T=m.icount+Number(process.env.RUN||4e7);while(m.icount<T&&steps.length<MAX)m.run(1e5);
fs.writeFileSync(process.argv[4],JSON.stringify(steps));console.log('armed',armed,'steps',steps.length,'ic',m.icount);
