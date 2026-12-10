// proc_stub.cjs <snap> <maxic> <pcHex> <needle>: log each arrival at an EL0 stub whose process stack (scanned 128 KiB up from sp) contains <needle> (a path such as backboardd). Prints x0, x1, lr and the user frame chain.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc,needle]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16), X=i=>BigInt.asUintN(64,BigInt(e.krnl_get_x(i)));
const P=BigInt('0x'+pc), nd=Buffer.from(needle);
let hits=0,all=0;
while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
  if(e.krnl_bp_hit()){ all++; let b=null; try{b=Buffer.from(m.peekQuiet(m.sp,0x20000));}catch(x){}
    if(b&&b.includes(nd)){ hits++; let fp=m.regs[29],ch=[]; for(let j=0;j<12&&fp;j++){let q;try{q=m.peekQuiet(fp,16);}catch(x){break;} let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);} ch.push(hx(lr&0x7FFFFFFFFFn)); fp=nf; }
      console.log('ic',m.icount,'x0',hx(X(0)),'x1',hx(X(1)),'lr',hx(X(30)),'bt',ch.join(' ')); }
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('end',m.icount,'stub hits',all,'matching',hits);
