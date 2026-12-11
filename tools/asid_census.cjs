// asid_census.cjs <snap> <from> <end> [stride=20011]: share of samples per ASID (EL0 vs kernel) over a window; with the named-process
// guess from the executable_path string on the user stack. Finds which processes are busy vs idle.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,end,st]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
while(m.icount<Number(from)) m.run(5e6);
const cnt=new Map(), names=new Map(); let n=0;
while(m.icount<Number(end)){ m.run(Number(st||20011)); n++; const a=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16); const k=a+(m.curEl===0?':el0':':k'); cnt.set(k,(cnt.get(k)||0)+1);
  if(m.curEl===0&&!names.has(a)&&n%7===0){ try{ const sp=m.regs[31]&~0xfffn; const parts=[]; for(let o=0n;o<0x40000n;o+=0x1000n){ try{parts.push(Buffer.from(m.peekQuiet(sp+o,0x1000)))}catch(x){break} } const t=Buffer.concat(parts).toString('latin1'); const q=t.match(/executable_path=([\x21-\x7e]+)/)||t.match(/(\/[\x21-\x7e]*(?:\/[\x21-\x7e]+){1,}(?:d|SpringBoard|backboardd))\0/); if(q) names.set(a,q[1]); }catch(x){} } }
console.log('samples',n); for(const [k,v] of [...cnt].sort((x,y)=>y[1]-x[1]).slice(0,25)) console.log(k,v,names.get(k.split(':')[0])||'');
