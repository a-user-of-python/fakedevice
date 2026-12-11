process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,hw=g.hw;const hex=v=>'0x'+BigInt(v).toString(16);
const log=[];let rec=false;
for(const b of hw.blocks){const r=b.read.bind(b),w=b.write.bind(b);b.read=(o,sz)=>{const v=r(o,sz);if(rec)log.push(['r',b.name,Number(o).toString(16),hex(v),'pc',hex(m.pc)]);return v;};b.write=(o,v,sz)=>{if(rec)log.push(['w',b.name,Number(o).toString(16),hex(v)]);return w(o,v,sz);};}
rec=true;const T=m.icount+Number(process.env.RUN||3e7);while(m.icount<T)m.run(6e6);
console.log('n',log.length,'fw',g.status,hex(g.pc));
const fs=require('fs');fs.writeFileSync('runs/mmiolog.out',log.map(e=>e.join(' ')).join('\n'));
