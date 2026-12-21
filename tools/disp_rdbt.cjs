// disp_rdbt.cjs <snap> <offHex> <budgetIc> [window=disp0#0] [count=2]: restore a snapshot, run 1e6 slices, and on the first <count> guest reads/writes of register <offHex> print kernel pc, lr and a frame-pointer backtrace.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,off,budget,win,cnt]=process.argv.slice(2);
const m=S.machine(()=>{}); m.restore(S.load(file).snap); const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); const O=parseInt(off,16); let n=0;
const bt=()=>{let fp=m.regs[29],ch=[];for(let j=0;j<8&&fp;j++){try{const q=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);}ch.push(hx(lr&0xffffffffffffn|0xffff000000000000n));if(nf<=fp)break;fp=nf;}catch(x){break}}return ch.join(' ');};
const d=m.dev[win||'disp0#0']; const rd=d.read.bind(d), wr=d.write.bind(d);
d.read=(o,s)=>{ const v=rd(o,s); if(Number(o)===O&&n<Number(cnt||2)){ n++; console.log('R ic',m.icount,'pc',hx(m.pc),'lr',hx(m.regs[30]),'val',hx(v),'bt',bt()); } return v; };
d.write=(o,v,s)=>{ if(Number(o)===O&&n<Number(cnt||2)){ n++; console.log('W ic',m.icount,'pc',hx(m.pc),'lr',hx(m.regs[30]),'val',hx(v),'bt',bt()); } return wr(o,v,s); };
const end=m.icount+Number(budget); while(m.icount<end&&n<Number(cnt||2)) m.run(1e6); console.log('done',n);
