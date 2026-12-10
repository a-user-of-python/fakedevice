// hotfn_windows.cjs: boot fresh (CORE=wasm), print the hottest guest functions per 500M-instruction window (PC sampled every ~20k insns; function start = pacibsp/stp x29,x30 walk-back).
process.env.CORE='wasm';
const S = require('/home/user/fakedevice/build/snap.cjs');
const m = S.machine(() => {}); const step=19937; let next=5e8;
let h=new Map(), n=0;
const fn=pc=>{let f=pc; for(let k=0;k<2048;k++,f-=4n){ let w; try{w=Number(m.readMem(f,4));}catch(e){break;} if(w===0xd503237f||w===0xa9bf7bfd) break; } return f.toString(16);};
while (m.icount<4.1e9 && (m.status==='ready'||m.status==='wfi')) { m.run(step); n++; const k=fn(m.pc); h.set(k,(h.get(k)||0)+1);
 if(m.icount>=next){ console.log('ic',(m.icount/1e6|0)+'M',[...h].sort((x,y)=>y[1]-x[1]).slice(0,5).map(([k,c])=>(100*c/n|0)+'% '+k.slice(-7)).join('  ')); h=new Map(); n=0; next+=5e8; } }
