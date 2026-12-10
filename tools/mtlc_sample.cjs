// mtlc_sample.cjs <snap> <fromIc> <toIc> [chunk]: run chunk-by-chunk, print each ASID change with pc/el, to see process lifetimes.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,to,chunk]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
const ch=Number(chunk||1e5); let last=-1n, t0=m.icount, n=0;
const asid=()=> (m.sysregs.get('3,0,2,0,0')>>48n);
while(m.icount<Number(to)){ m.run(ch); const a=asid(); if(a!==last){ console.log('ic',m.icount,'asid',a.toString(16),'pc',m.pc.toString(16)); last=a; } }
console.log('end',m.icount);
