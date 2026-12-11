// gfx_irqreg.cjs: firmware alone (GFX_START=1): log every call to the fw interrupt-registration function (fw va 0x3c980: x1 = irq number, x2 = handler) and
// every write to the gfx-asc local mask registers, over the first GFX_ONLY (default 3e6) firmware instructions.
process.env.CORE='wasm';process.env.GFX_START='1';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const g=m.dev.gfxCpu;
const hx=v=>'0x'+BigInt(v).toString(16);
const asc=g.hw.blocks[0],w=asc.write.bind(asc);asc.write=(o,v,sz)=>{if(Number(o)>=0xa00&&Number(o)<0xc20)console.log('asc w +'+Number(o).toString(16),hx(v),'fw ic',g.icount);return w(o,v,sz);};
const asr=asc.read.bind(asc);asc.read=(o,sz)=>{const r=asr(o,sz);if(Number(o)>=0xc00&&Number(o)<0xc20)console.log('asc r +'+Number(o).toString(16),hx(r));return r;};
if(!g.running)g.start();
let n=0,st='ready';const N=Number(process.env.GFX_ONLY||3e6);
while(n<N&&st!=='wfi'){st=m.runCoproc(1,c=>{if(c.pc===0xffffff800003c980n)console.log('reg irq: x0',hx(c.regs[0]),'x1',hx(c.regs[1]),'x2',hx(c.regs[2]),'fw ic',c.icount);});n++;}
console.log('steps',n,st);
