process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,hw=g.hw;const hex=v=>'0x'+BigInt(v).toString(16);
const U=new Map();let seq=0;
for(const b of hw.blocks){const r=b.read.bind(b),w=b.write.bind(b);
 b.read=(o,sz)=>{const v=r(o,sz);const k='r '+b.name+' '+Number(o).toString(16);let e=U.get(k);if(!e){e={n:0,first:hex(v),last:0,pc:hex(m.pc),seq:seq++};U.set(k,e);}e.n++;e.last=hex(v);return v;};
 b.write=(o,v,sz)=>{const k='w '+b.name+' '+Number(o).toString(16);let e=U.get(k);if(!e){e={n:0,first:hex(v),last:0,pc:'-',seq:seq++};U.set(k,e);}e.n++;e.last=hex(v);return w(o,v,sz);};}
const T=m.icount+Number(process.env.RUN||1.8e9);while(m.icount<T)m.run(6e6);
const fs=require('fs');fs.writeFileSync('runs/mmiouniq.out',[...U].map(([k,e])=>`${e.seq} ${k} n=${e.n} first=${e.first} last=${e.last} fwpc=${e.pc}`).join('\n'));
console.log('done',U.size,g.status);
