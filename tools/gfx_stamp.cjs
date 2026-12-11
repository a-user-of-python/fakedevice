process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);u=s.uart;
const hex=v=>'0x'+BigInt(v).toString(16);const g=m.dev.gfxCpu,hw=g.hw,asc=hw.blocks[0];const FF=(1n<<64n)-1n;
while(m.icount<11.7e9)m.run(1e6);
const pa=va=>{let o=null;m.runCoproc(0,c=>{const p=BigInt.asUintN(64,BigInt(c.exports.krnl_debug_va2pa(va)));if(p!==FF)o=p;});return o;};
const V=BigInt(process.env.VAL||'0x3d');
for(const sv of ['0xffffffa000008000','0xffffffa00000a860']){const b=pa(BigInt(sv));console.log(sv,'pa',b&&hex(b));
 for(const off of (process.env.OFFS||'0x30,0x40').split(',')){m.writePhys(b+BigInt(off),V,8);} }
const base=g.mbox.i2aCount;
for(const n of (process.env.N||'101,102,103,104').split(',').map(Number)){let on=true;asc.hwSrc[n]=()=>on;hw.refresh();
 let st='ready',i=0;for(;i<2e6&&st!=='wfi';i++){st=m.runCoproc(1,c=>{});if(i===300){on=false;asc.hwSrc[n]=null;hw.refresh();}}
 asc.hwSrc[n]=null;hw.refresh();console.log('irq',n,'steps',i,st,'i2a +',g.mbox.i2aCount-base);}
let last=u.length;const T=m.icount+Number(process.env.RUN||6e8);
while(m.icount<T){m.run(6e6);if(u.length!==last){console.log('UART',JSON.stringify(u.slice(last)).slice(0,300));last=u.length;}}
console.log('end','i2a +',g.mbox.i2aCount-base,'a2i',g.mbox.a2iCount);
