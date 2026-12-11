process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const rd=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===(1n<<64n)-1n?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};
const asc=m.dev.gfx,w=asc.write.bind(asc);
asc.write=(o,v,sz)=>{ if(Number(o)===0x8808){let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),out=[hx(m.pc),hx(e.krnl_get_x(30))];for(let i=0;i<12&&fp;i++){const lr=rd(fp+8n),n=rd(fp);if(lr===null||n===null)break;out.push(hx(lr));fp=n;}
  console.log('a2i ic',m.icount,'val',hx(v),'bt',out.join(' '));} return w(o,v,sz);};
const T=m.icount+Number(process.env.RUN||6e8);while(m.icount<T)m.run(6e6);
