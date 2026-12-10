// mtlc_life.cjs <snap> <maxic> <window> [chunk]: run to the first execve of MTLCompilerService, then sample every <chunk> insns for <window> insns;
// report each asid's first/last sample, #samples, EL0 vs kernel split and the last EL0 pc, to find where the service dies.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,win,chunk]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const cs=a=>{try{const b=m.peekQuiet(BigInt.asUintN(64,BigInt(a)),120);let t='';for(const c of b){if(!c)break;t+=String.fromCharCode(c);}return t;}catch(x){return '?'}};
const EX=0x1c0b1f674n; let hit=false;
while(m.icount<Number(maxic)){ e.krnl_set_bp(EX); m.run(300000); if(e.krnl_bp_hit()){ const p=cs(e.krnl_get_x(0)); if(/MTLCompilerService/.test(p)){ hit=true; console.log('execve',m.icount,p); break;} e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} }
e.krnl_set_bp(0n); e.krnl_set_status(0);
const seen=new Set(); { const pre=m.icount+3e7; while(m.icount<pre){ m.run(20000); seen.add((m.sysregs.get('3,0,2,0,0')>>48n).toString(16)); } }
console.log('old asids',[...seen].join(','),'ic',m.icount);
// the exec'd process: first asid not in seen
const end=m.icount+Number(win); const ch=Number(chunk||2000); const T={}; let tgt=null;
const ev=[];
while(m.icount<end){ m.run(ch); const a=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16); const pc=m.pc; const el0=pc<0x800000000n;
  if(!tgt && !seen.has(a) && a!=='0') { tgt=a; console.log('target asid',a,'first seen ic',m.icount,'pc',pc.toString(16)); }
  if(tgt && a===tgt){ const t=T[a]||(T[a]={f:m.icount,l:0,n:0,k:0,lp:0n,lic:0}); t.l=m.icount; t.n++; if(!el0)t.k++; else {t.lp=pc;t.lic=m.icount;} ev.push([m.icount,el0?'U':'K',pc.toString(16)]); } }
const t=T[tgt]; if(t) console.log('target first',t.f,'last',t.l,'life',t.l-t.f,'n',t.n,'kernel samples',t.k,'last EL0 pc',t.lp.toString(16),'@',t.lic);
const show=ev.slice(0,12).concat([['...']],ev.slice(-25)); for(const x of show) console.log(x.join(' '));
