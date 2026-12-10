// mtlc_stubs.cjs <snap> <maxic> <pcHex> [filterRegex]: break at an EL0 stub on every arrival, print asid, x0..x2, lr and the exec path found above sp.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc,flt]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports, P=BigInt('0x'+pc);
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); const re=flt?new RegExp(flt):null;
while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
  if(e.krnl_bp_hit()){ const sp=m.sp; let paths=[]; try{ const hi=m.peekQuiet(sp,0x20000); let t=''; for(const c of hi){ if(c>=32&&c<127)t+=String.fromCharCode(c); else{ if(/^\/(usr|System|sbin|bin|private)\//.test(t)&&t.length<200)paths.push(t); t=''; } } }catch(x){}
    const line='ic '+m.icount+' asid '+(m.sysregs.get('3,0,2,0,0')>>48n).toString(16)+' x0 '+hx(m.regs[0])+' x1 '+hx(m.regs[1])+' x2 '+hx(m.regs[2])+' x22 '+hx(m.regs[22])+' x24 '+hx(m.regs[24])+' x25 '+hx(m.regs[25])+' x26 '+hx(m.regs[26])+' lr '+hx(m.regs[30])+' '+[...new Set(paths)].slice(0,3).join(' | ');
    if(!re||re.test(line)) console.log(line); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('end',m.icount);
