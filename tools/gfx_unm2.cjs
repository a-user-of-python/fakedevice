process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const hex=v=>'0x'+BigInt(v).toString(16);const L=[];
m.coproc.onMmio=(k,a,sz,v,d)=>{if(!d)L.push(k+' '+hex(a)+' sz'+sz+' '+hex(v)+' fwpc '+hex(g.pc)+' ic '+m.icount);};
while(m.icount<11.7e9)m.run(1e6);
console.log(L.join('\n'));
