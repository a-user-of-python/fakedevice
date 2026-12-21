// gfx_fwtrace.cjs <snap>: restore, run the AP until the firmware hits fw pc BP (env BP, default 0x174b0, hit number HIT), then single-step the firmware N (env N=6000)
// instructions and print the executed pc ranges (basic blocks). Env: TO=<absolute AP ic limit>, GFX_DRAW=1 etc. as for the other gfx_* tools.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const g=m.dev.gfxCpu; const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);
const BP=BigInt(process.env.BP||'0x174b0')|0xffffff8000000000n, HIT=Number(process.env.HIT||1), N=Number(process.env.N||6000);
let hits=0, armed=false; let nm=0; const mm=[];
const orig=g.step; let tracing=false;  const ranges=[]; let prev=null, start=null, steps=0, done=false;
g.step=n=>{ if(!g.running) return 'idle'; let st='ready',left=n;
  while(left>0&&st==='ready'&&!done){
    if(tracing){ st=m.runCoproc(1,c=>{g.icount=c.icount;g.pc=c.pc; const p=BigInt.asUintN(64,BigInt(c.pc)); if(prev===null||p!==prev+4n){ if(start!==null) ranges.push([start,prev]); start=p; } prev=p; if(g.trace.mmio.length>nm){ for(let i=nm;i<g.trace.mmio.length;i++){ const e=g.trace.mmio[i]; mm.push((p-4n).toString(16).slice(-6)+' '+e[0]+' '+BigInt(e[1]).toString(16)+' '+BigInt(e[3]).toString(16)+' '+(e[5]||'')); } nm=g.trace.mmio.length; } }); left-=1; if(++steps>=N){ ranges.push([start,prev]); done=true; } continue; }
    let hit=false; st=m.runCoproc(Math.min(left,20000),c=>{g.icount=c.icount;g.pc=c.pc;if(c.exports.krnl_bp_hit()){hit=true;c.exports.krnl_set_bp(0n);c.exports.krnl_set_status(0);}});
    if(hit){ hits++; if(hits>=HIT){ tracing=true; nm=g.trace.mmio.length; console.log('BP hit',hits,'at AP ic',m.icount); } else m.runCoproc(1,c=>{}); st='ready'; }
    if(!tracing) m.runCoproc(0,c=>{c.exports.krnl_set_bp(BP);}); left-=20000; }
  g.status=st==='halted'?'ready':st; return g.status; };
const T=Number(process.env.TO||1.49e10); while(m.icount<T&&!done) m.run(1e6);
console.log('steps',steps); console.log('MMIO during trace:\n'+mm.join('\n')); const f=r=>r[0].toString(16).slice(-6)+(r[1]!==r[0]?'-'+r[1].toString(16).slice(-6):''); console.log(ranges.map(f).join(' '));
