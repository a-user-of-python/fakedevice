process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>v==null?'-':'0x'+BigInt(v).toString(16);
while(m.icount<11.7e9)m.run(1e6);
m.runCoproc(0,c=>{
 for(const k of ['3,3,14,0,0','3,3,14,2,1','3,3,14,2,2','3,3,14,3,1','3,3,14,3,2','3,3,14,0,2','3,0,12,1,0','3,0,4,2,2','3,0,4,1,0']) console.log(k,hex(c.sysregs.get(k)));
 console.log('pc',hex(c.pc),'icount',hex(c.icount));
 for(const [k,v] of c.sysregs.entries()){ if(/^3,[0-9],1[45],|^3,0,12|^3,0,4,/.test(k)||/14/.test(k.split(',')[2])) console.log(' ',k,hex(v)); }
});
