// bbd_sample.cjs <snap> <runToIc> <nSamples> <stride>: run to an icount, then sample pc/EL every <stride> insns; prints top kernel PCs (4-byte bucket) and EL0 share.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,to,n,stride]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
while(m.icount<Number(to)) m.run(5e6);
const k=new Map(); let el0=0; for(let i=0;i<Number(n);i++){ m.run(Number(stride)); if(m.curEl===0)el0++; else{const p=m.pc.toString(16);k.set(p,(k.get(p)||0)+1);} }
console.log('ic',m.icount,'el0',el0,'of',n); console.log([...k].sort((a,b)=>b[1]-a[1]).slice(0,8));
