// mtlcs_trace.cjs <snap> <fromIc> <toIc> [out.log]: from a snapshot taken before MTLCompilerService starts, log EVERY EL0 sync exception
// (svc: x16 number + C strings found at x0/x1; others: EC, ESR, FAR, ELR) with ASID, in the window. Filter by ASID afterwards.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const fs=require('fs'); const S=require('../build/snap.cjs'); const [file,from,to,out]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const lines=[]; const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const cs=a=>{ a=BigInt.asUintN(64,BigInt(a)); if(a<0x1000n||a>=0x800000000n) return null; try{const b=m.peekQuiet(a,200);let t='';for(const c of b){if(!c)break;if(c<32||c>126)return null;t+=String.fromCharCode(c);}return t.length>=2?t:null;}catch(x){return null}};
const V=m.sysregs.get('3,0,12,0,0')+0x400n; let n=0;
let saved=!process.env.SAVE_AT;
while(m.icount<Number(to)){ if(!saved&&m.icount>=Number(process.env.SAVE_AT)){ S.save(m,process.env.SAVE_FILE,u); saved=true; console.log('saved',m.icount); }
  e.krnl_set_bp(V); m.run(200000);
  if(e.krnl_bp_hit()){ const a=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16); const esr=m.sysregs.get('3,0,5,2,0'); const ec=Number(esr>>26n); const elr=(m.sysregs.get('3,0,4,0,1')||0n);
    if(m.icount>=Number(from)){
      if(ec===0x15){ const nr=BigInt.asIntN(64,m.regs[16]); const s0=cs(m.regs[0]), s1=cs(m.regs[1]);
        lines.push(`${m.icount} a${a} svc ${nr} elr ${hx(elr)} x0 ${hx(m.regs[0])}${s0?' "'+s0+'"':''}${s1?' x1 "'+s1+'"':''}`); }
      else { if(ec===0){ let w='?'; try{ w=Buffer.from(m.peekQuiet(elr,16)).toString('hex'); }catch(x){}; lines.push('   UNDEF bytes@elr '+w+' regs '+Array.from({length:31},(_,i)=>'x'+i+'='+hx(m.regs[i])).join(' ')+' sp '+hx(m.sp)+' sp_el0 '+hx(m.sysregs.get('3,0,4,1,0')||0n)); } lines.push(`${m.icount} a${a} EC ${ec.toString(16)} esr ${esr.toString(16)} far ${(m.sysregs.get('3,0,6,0,0')).toString(16)} elr ${hx(elr)}`); } n++; }
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} }
fs.writeFileSync(out||'/tmp/mtlcs_trace.log',lines.join('\n')+'\n'); console.log('end',m.icount,'events',n);
