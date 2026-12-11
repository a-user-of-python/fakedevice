process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,mb=g.mbox;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);
const P=0x80cfb4000n;const T=m.icount+Number(process.env.RUN||2e9);let last='';
while(m.icount<T){m.run(6e6);const o=[0x10,0x20,0x30,0x38].map(k=>hex(m.readPhys(P+BigInt(k),8))).join(' ');
 if(o!==last){last=o;console.log('ic',m.icount,'obj',o,'i2a q',mb.i2a.q.length,'a2i',mb.a2iCount,'i2a',mb.i2aCount);}}
console.log('end',m.icount);
