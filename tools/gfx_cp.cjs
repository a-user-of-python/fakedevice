process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);u=s.uart;
const g=m.dev.gfxCpu;let last=u.length;
const T=Number(process.env.TO||13.7e9);let nx=11.7e9;
while(m.icount<T){m.run(6e6);if(u.length!==last){const t=u.slice(last);last=u.length;console.log('UART ic',m.icount,JSON.stringify(t).slice(0,300));}
 if(m.icount>nx){console.log('ic',m.icount,'cp',g.cp&&g.cp.completed,'fw',g.status,'i2a',g.mbox.i2aCount);nx+=3e8;}
 if(/panic\(/.test(u.slice(-3000)))break;}
console.log('end',m.icount,'cp',g.cp&&g.cp.completed);
