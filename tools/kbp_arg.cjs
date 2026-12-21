// kbp_arg.cjs <snap> <pcHex> <regIdx> <valueHex> <budgetIc> [maxHits=3]: restore a snapshot and print x0..x3, lr and a frame-pointer backtrace at the first hits of kernel pc where x<regIdx> == value.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,pc,ri,val,budget,mh]=process.argv.slice(2);
const m=S.machine(()=>{}); m.restore(S.load(file).snap); const e=m.exports; const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const want=BigInt('0x'+val)&0xffffffffn; const end=m.icount+Number(budget); let n=0;
const bt=()=>{let fp=m.regs[29],ch=[];for(let j=0;j<8&&fp;j++){try{const q=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);}ch.push(hx(lr&0xffffffffffffn|0xffff000000000000n));if(nf<=fp)break;fp=nf;}catch(x){break}}return ch.join(' ');};
while(m.icount<end&&n<Number(mh||3)){ e.krnl_set_bp(BigInt('0x'+pc)); m.run(1000000); if(e.krnl_bp_hit()){ if(process.env.DBG&&n<0){} if(globalThis.dbg=(globalThis.dbg||0)+1,globalThis.dbg<6&&process.env.DBG) console.log("x1",hx(e.krnl_get_x(1)),"ic",m.icount); if((BigInt(e.krnl_get_x(Number(ri)))&0xffffffffn)===want){ n++; console.log('hit ic',m.icount,'x0..3',[0,1,2,3].map(i=>hx(e.krnl_get_x(i))).join(' '),'lr',hx(m.regs[30]),'bt',bt()); } e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('hits',n);
