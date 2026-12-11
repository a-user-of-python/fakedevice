process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>'0x'+BigInt(v).toString(16);const g=m.dev.gfxCpu,hw=g.hw,asc=hw.blocks[0];
while(m.icount<11.7e9)m.run(1e6);
const un=[];for(let n=0;n<128;n++)if(asc.unmasked(n))un.push(n);console.log('unmasked',un.join(','));
const wl=[];for(const b of hw.blocks){const w=b.write.bind(b);b.write=(o,v,sz)=>{if(b.name!=='gfx-asc')wl.push(b.name+' w '+Number(o).toString(16)+' '+hex(v));return w(o,v,sz);};}
m.coproc.onMmio=(k,a,sz,v,d)=>{if(!d)wl.push('unm '+k+' '+hex(a)+' '+hex(v));};
for(const b of hw.blocks){const r=b.read.bind(b);b.read=(o,sz)=>{const v=r(o,sz);wl.push(b.name+' r '+Number(o).toString(16)+' '+hex(v));return v;};}
const P=0x80cff3000n;
for(const n of (process.env.N?process.env.N.split(',').map(Number):un)){
 let on=true;asc.hwSrc[n]=()=>on;hw.refresh();
 let pcs=0,st='ready';for(let i=0;i<2e6&&st!=='wfi';i++){st=m.runCoproc(1,c=>{});pcs++;if(i===300){on=false;asc.hwSrc[n]=null;hw.refresh();}}
 on=false;asc.hwSrc[n]=null;hw.refresh();
 console.log('irq',n,'steps',pcs,st,'i2a',g.mbox.i2aCount,'writes',wl.splice(0).slice(0,60).join(' | '));
}
