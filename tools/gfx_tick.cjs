// gfx_tick.cjs <snap> <atIc> <out.json>: GFX_TIMER=1: restore, run to AP ic atIc, wait for the next firmware timer tick (g.timer.pending), then single-step the firmware
// (pc + x0..x30 per step) until it idles again; decode with tools/gfx_fwmem.py.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_TIMER='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const g=m.dev.gfxCpu;
while(m.icount<Number(process.argv[3]))m.run(1e6);
const steps=[];let n=0;
const orig=g.step.bind(g);let rec=false;
g.step=k=>{ if(g.timer.pending&&!rec)rec=true; if(rec&&steps.length<Number(process.env.MAXSTEP||40000)){let st='ready';for(let i=0;i<k&&steps.length<40000&&!(st==='wfi'&&steps.length>50);i++)st=m.runCoproc(1,c=>{steps.push([c.pc.toString(16),...Array.from({length:31},(_,q)=>c.regs[q].toString(16))]);});g.status=st;if(st==='wfi'&&steps.length>50)rec=false;return st;} return orig(k); };
const T=m.icount+Number(process.env.RUN||3e8);while(m.icount<T&&steps.length<40000&&!(steps.length>200&&!rec))m.run(1e6);
fs.writeFileSync(process.argv[4],JSON.stringify(steps));console.log('steps',steps.length,'ic',m.icount,'fired',g.timer.fired);
