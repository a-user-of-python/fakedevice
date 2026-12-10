// bbd_asid.cjs <snap> <toIc> <endIc> <asidHex> <win>: per window, how many samples ran in that ASID, plus its top PCs and last EL0 syscall-ish state.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,to,end,as,win]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
while(m.icount<Number(to)) m.run(5e6);
const A=BigInt('0x'+as); let w0=m.icount, n=0, hit=0, pcs=new Map(), kern=0;
while(m.icount<Number(end)){ m.run(20011); n++; const a=m.sysregs.get('3,0,2,0,0')>>48n; if(a===A){hit++; if(m.curEl===0){const p=(m.pc).toString(16);pcs.set(p,(pcs.get(p)||0)+1);} else kern++;}
  if(m.icount-w0>=Number(win)){ console.log('ic',m.icount,'asid',as,'samples',hit,'/',n,'kern',kern,[...pcs].sort((x,y)=>y[1]-x[1]).slice(0,3).map(x=>x[0]+':'+x[1]).join(' ')); w0=m.icount;n=0;hit=0;pcs=new Map();kern=0; } }
