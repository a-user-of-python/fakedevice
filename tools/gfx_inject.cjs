// gfx_inject.cjs <snap> <atIc> <doorbellHex> <out.json>: restore, run to AP icount atIc (firmware should be idle in WFI by then), inject an AP->fw doorbell
// (asc 0x8800 = 0x83<<48|db, 0x8808 = 0x21), then single-step the firmware to WFI recording pc+regs for tools/gfx_fwmem.py.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
while(m.icount<Number(process.argv[3]))m.run(1e6);
const asc=m.dev.gfx;const g=m.dev.gfxCpu;console.log('fw status',g.status,'pc',g.pc&&g.pc.toString(16));
asc.write(0x8800n,0x83000000000000n|BigInt('0x'+process.argv[4]));asc.write(0x8808n,0x21n);
const steps=[];let st='ready';for(let i=0;i<Number(process.env.MAXSTEP||60000)&&st!=='wfi';i++){st=m.runCoproc(1,c=>{steps.push([c.pc.toString(16),...Array.from({length:31},(_,k)=>c.regs[k].toString(16))]);});}
fs.writeFileSync(process.argv[5],JSON.stringify(steps));console.log('steps',steps.length,st);
