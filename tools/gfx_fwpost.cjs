process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);u=s.uart;
const g=m.dev.gfxCpu,mb=g.mbox;const hex=v=>v==null?'-':'0x'+BigInt(v).toString(16);
const T=m.icount+Number(process.env.RUN||1.6e9);let lastA=mb.a2iCount,lastI=mb.i2aCount,ex=g.trace.exc.length;
console.log('start ic',m.icount,'a2i',lastA,'i2a',lastI,'exc',ex,'fw icount',g.icount,g.status);
while(m.icount<T){m.run(6e6);
 if(mb.a2iCount!==lastA||mb.i2aCount!==lastI){console.log('ic',m.icount,'a2i',mb.a2iCount,'i2a',mb.i2aCount,'fw icount',g.icount,JSON.stringify(mb.log.slice(-4).map(e=>e.map(String))));lastA=mb.a2iCount;lastI=mb.i2aCount;}
 if(g.trace.exc.length!==ex){for(const e of g.trace.exc.slice(ex))console.log('FW EXC ic',m.icount,hex(e.pc),hex(e.esr),hex(e.elr),hex(e.far));ex=g.trace.exc.length;}
 if(g.status==='trap'||!g.running){console.log('fw stopped',g.status);break;}
}
console.log('end',m.icount,g.status,hex(g.pc));
