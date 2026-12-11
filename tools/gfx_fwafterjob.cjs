process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const BP=0xffffff800001d8bcn;let rec=false,done=false;const pcs=[];
g.step=n=>{ if(!g.running)return 'idle'; let st='ready',left=n;
  while(left>0&&st==='ready'&&!done){
    if(!rec){ let hit=false; st=m.runCoproc(Math.min(left,20000),c=>{g.icount=c.icount;g.pc=c.pc;if(c.exports.krnl_bp_hit()){hit=true;c.exports.krnl_set_bp(0n);c.exports.krnl_set_status(0);}});
      if(hit){rec=true;st='ready';} else m.runCoproc(0,c=>{c.exports.krnl_set_bp(BP);}); left-=20000; }
    else { st=m.runCoproc(1,c=>{g.icount=c.icount;g.pc=c.pc;pcs.push(c.pc);}); left--; if(pcs.length>40000||st==='wfi'){done=true;} }
  }
  g.status=st==='halted'?'ready':st;return g.status;};
m.runCoproc(0,c=>{c.exports.krnl_set_bp(BP);});
while(m.icount<11.652e9&&!done)m.run(1e5);
const out=[];let a=pcs[0],p=pcs[0];for(const x of pcs.slice(1)){if(x!==p+4n){out.push([a,p]);a=x;}p=x;}out.push([a,p]);
console.log(pcs.length,'ranges',out.length);require('fs').writeFileSync('runs/fwafterjob.txt',out.map(([a,b])=>(a&0xffffffn).toString(16)+'-'+(b&0xffffffn).toString(16)).join(' '));
