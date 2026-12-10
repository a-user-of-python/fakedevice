// mtlc_heapstr.cjs <snap> <maxic> <stubPcHex> <regex> [lo hi]: run to a stub arrival (default: abort_with_payload/pthread_kill by caller choice),
// then scan the current process' user memory [lo,hi) (default 0x100000000..0x120000000) for printable strings matching <regex>.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc,rx,lo,hi]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
e.krnl_set_bp(BigInt('0x'+pc)); while(!e.krnl_bp_hit() && m.icount<Number(maxic)) m.run(300000);
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); console.log('regs',[0,1,2,3,19,20,21].map(i=>'x'+i+'='+hx(m.regs[i])).join(' '));
for(const i of [1,2,3]){ try{ const b=m.peekQuiet(BigInt.asUintN(64,BigInt(m.regs[i])),64); console.log('x'+i,'mem',Buffer.from(b).toString('hex')); }catch(x){} }
console.log('stop ic',m.icount,'hit',e.krnl_bp_hit(),'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16)); console.log(u.slice(-400));
const re=new RegExp(rx); const A=BigInt(lo||'0x100000000'), B=BigInt(hi||'0x120000000'); const seen=new Set(); let mapped=0;
for(let a=A;a<B;a+=0x4000n){ let b; try{ b=m.peekQuiet(a,0x4000);}catch(x){continue;} if(!b||!b.length) continue; let s=''; let any=false;
  for(let i=0;i<=b.length;i++){ const c=i<b.length?b[i]:0; if(c>=32&&c<127) s+=String.fromCharCode(c); else { if(s.length>=10&&re.test(s)&&!seen.has(s)){ seen.add(s); console.log((a+BigInt(i-s.length)).toString(16),s.slice(0,200)); } s=''; } } }
console.log('done');
