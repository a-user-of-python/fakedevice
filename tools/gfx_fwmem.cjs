// gfx_fwmem.cjs <pre_commit.snap> <nth doorbell> <out.json>: restore, run to the Nth AP doorbell (asc 0x8808 write), then single-step the firmware
// until WFI, recording pc + x0..x30 each step (JSON). Post-process with tools/gfx_fwmem.py to list the firmware's loads/stores.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,mb=g.mbox;const want=Number(process.argv[3]||1);let cnt=0,arm=false;const steps=[];
const asc=m.dev.gfx,w=asc.write.bind(asc);
asc.write=(o,v,sz)=>{const r=w(o,v,sz);if(Number(o)===0x8808&&++cnt===want)arm=true;return r;};
const T=m.icount+3e9;
while(m.icount<T&&!arm)m.run(1e5);
// the mailbox write sets g.kick; step the firmware instruction by instruction
let st='ready';for(let i=0;i<Number(process.env.MAXSTEP||60000)&&st!=='wfi';i++){st=m.runCoproc(1,c=>{steps.push([c.pc.toString(16),...Array.from({length:31},(_,k)=>c.regs[k].toString(16))]);});}
fs.writeFileSync(process.argv[4],JSON.stringify(steps));console.log('steps',steps.length,st,'ic',m.icount);
