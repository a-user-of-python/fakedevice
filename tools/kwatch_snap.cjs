// kwatch_snap.cjs <snap> <vaHex> <len> <budgetIc> [step=1e4]: restore a snapshot, poll kernel VA each <step> insns, print each change with pc, lr and a frame-pointer backtrace.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,va,len,budget,step]=process.argv.slice(2);
const m=S.machine(()=>{}); m.restore(S.load(file).snap); const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); const A=BigInt('0x'+va), L=Number(len);
const rd=()=>{ try{ return Buffer.from(m.peekQuiet(A,L)).toString('hex'); }catch(x){ return 'unmapped'; } };
const bt=()=>{let fp=m.regs[29],ch=[];for(let j=0;j<10&&fp;j++){try{const q=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);}ch.push(hx(lr&0xffffffffffffn|0xffff000000000000n));if(nf<=fp)break;fp=nf;}catch(x){break}}return ch.join(' ');};
let last=rd(); console.log('start',m.icount,last); const end=m.icount+Number(budget);
while(m.icount<end){ m.run(Number(step||1e4)); const v=rd(); if(v!==last){ console.log('ic',m.icount,last,'->',v,'pc',hx(m.pc),'lr',hx(m.regs[30]),'bt',bt()); last=v; } }
