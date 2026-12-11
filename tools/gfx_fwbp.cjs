process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);const FF=(1n<<64n)-1n;
const BP=BigInt(process.env.BP||'0x1d9b8')|0xffffff8000000000n;
const REGS=(process.env.REGS||'8,12,13').split(',').map(Number);
let hits=0;const MAXH=Number(process.env.MAXH||30);
// after a hit we must step past the bp once, then re-arm
const orig=g.step;
g.step=n=>{ if(!g.running)return 'idle';
  let st='ready',left=n;
  while(left>0&&st==='ready'){
    let hit=false,used=0;
    st=m.runCoproc(Math.min(left,20000),c=>{g.icount=c.icount;g.pc=c.pc;if(c.exports.krnl_bp_hit()){hit=true;
      if(hits++<MAXH){const e=c.exports;console.log('BP',hits,'ic',m.icount,'regs',REGS.map(r=>'x'+r+'='+hex(e.krnl_get_x(r))).join(' '));
      if(process.env.DUMP){const rv=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===FF?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};console.log('   mem',process.env.DUMP.split(',').map(a=>a+'='+hex(rv(BigInt(a))||0n)).join(' '));}}
      c.exports.krnl_set_bp(0n);c.exports.krnl_set_status(0);}});
    if(hit){ m.runCoproc(1,c=>{}); st='ready'; }
    m.runCoproc(0,c=>{c.exports.krnl_set_bp(BP);});
    left-=20000; }
  g.status=st==='halted'?'ready':st;return g.status;};
const T=Number(process.env.TO||11.65e9);while(m.icount<T)m.run(1e6);
console.log('end hits',hits);
