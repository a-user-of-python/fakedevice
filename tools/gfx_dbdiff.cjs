// gfx_dbdiff.cjs <pre_commit.snap>: restore, run until the first AP doorbell write to the GFX mailbox (asc 0x8808), print the AP backtrace
// and every 64-byte block in A..B that changed since the snapshot (what the AP wrote before ringing). env A,B (hex PA), MAX.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const A=BigInt(process.env.A||'0x80c000000'),B=BigInt(process.env.B||'0x80e000000');
const grab=()=>m.readBlock(A,Number(B-A)).slice();
const before=grab();
const rd=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_va2pa?e.krnl_va2pa(va):e.krnl_debug_va2pa(va)));return pa===(1n<<64n)-1n?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};
const asc=m.dev.gfx,w=asc.write.bind(asc);let done=false;
asc.write=(o,v,sz)=>{ if(Number(o)===0x8808&&!done){done=true;
  let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),out=[hx(m.pc),hx(e.krnl_get_x(30))];for(let i=0;i<14&&fp;i++){const lr=rd(fp+8n),n=rd(fp);if(lr===null||n===null)break;out.push(hx(lr));fp=n;}
  console.log('FIRST a2i ic',m.icount,'val',hx(v),'prev',hx(m.dev.gfx.lastData||0),'bt',out.join(' '));
  const after=grab();let n=0;for(let p=0;p<after.length;p+=64){let d=false;for(let k=0;k<64;k++)if(after[p+k]!==before[p+k]){d=true;break;}
    if(d&&n++<Number(process.env.MAX||60)){const dv=new DataView(after.buffer,after.byteOffset+p,64);let t='';for(let k=0;k<64;k+=8)t+=dv.getBigUint64(k,true).toString(16)+' ';console.log('chg',hx(A+BigInt(p)),t);}}
  console.log('changed blocks total',n);}
  return w(o,v,sz);};
const T=m.icount+Number(process.env.RUN||3e9);while(m.icount<T&&!done)m.run(1e6);
console.log('end ic',m.icount,done);
