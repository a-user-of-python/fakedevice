process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>'0x'+BigInt(v).toString(16);const g=m.dev.gfxCpu,hw=g.hw;
while(m.icount<11.7e9)m.run(1e6);
const wl=[];for(const b of hw.blocks){const w=b.write.bind(b);b.write=(o,v,sz)=>{wl.push(b.name+' w '+Number(o).toString(16)+' '+hex(v));return w(o,v,sz);};}
const asc=m.dev.gfx;
for(const d of (process.env.DB||'9,8').split(',')){asc.write(0x8800n,0x83000000000000n|BigInt(d));asc.write(0x8808n,0x21n);
 let pcs=[],st='ready';for(let i=0;i<3e6&&st!=='wfi';i++){st=m.runCoproc(1,c=>{pcs.push(c.pc);});}
 fs.writeFileSync('runs/rering'+d+'.out',pcs.map(hex).join('\n'));console.log('db',d,'fw steps',pcs.length,st,'writes',wl.splice(0).slice(0,20).join(' | '));}
