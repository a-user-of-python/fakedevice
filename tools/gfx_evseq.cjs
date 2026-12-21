// gfx_evseq.cjs <snap> <bit:mask> [<bit:mask> ...]: exploration only. Restore a snapshot where the firmware has a job in flight, post the given hardware events ONE AFTER
// ANOTHER (no restore in between), running the firmware to WFI after each. Prints fw functions reached, MMIO writes, in-flight masks and the fw's ready/running words.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const g=m.dev.gfxCpu,hw=g.hw;hw.setIrqModel(true);const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const B=0xffffff8000000000n,W=new Map(['c698','1acdc','1b008','1df3c','c5d4','1c43c','8100','dd70','162d4','87f8','155a0','7444'].map(s=>[BigInt('0x'+s)|B,s]));
const rd=(e,a)=>{const p=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(B+BigInt(a))));return p===0xffffffffffffffffn?-1n:BigInt.asUintN(64,BigInt(e.krnl_read_phys(p,8)));};
const show=()=>m.runCoproc(0,c=>{const e=c.exports;console.log('   inflight',[0x68370,0x68448,0x68520].map(a=>hx(rd(e,a)>>32n)).join('/'),'ready',hx(rd(e,0x70938)),'running',hx(rd(e,0x70948)),'retired',hx(rd(e,0xb3390)));});
const run=(label)=>{let nm=g.trace.mmio.length,st,n=0;const hit=[];
  for(;n<200000;n++){st=m.runCoproc(1,c=>{const s=W.get(BigInt.asUintN(64,BigInt(c.pc)));if(s)hit.push(s+'@'+n);});if(st==='wfi'&&n>20)break;}
  console.log('== '+label,'steps',n,st,'hit',hit.join(' '));
  console.log('   w '+g.trace.mmio.slice(nm).filter(e=>e[0]==='w').map(e=>hx(e[1]).slice(-7)+'='+hx(e[3])).join(' ').slice(0,1800));show();};
show();
for(const t of process.argv.slice(3)){const [b,k]=t.split(':');hw.postStatus(Number(b),BigInt(k||1));run('event '+t);}
