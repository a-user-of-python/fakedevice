// mtlc_klog.cjs <snap> <maxic> <pcHex> [filterRegex]: break repeatedly at the kernel log function, print printable runs (>=6) from memory at x0..x7.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc,flt]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports, P=BigInt(pc);
const re=flt?new RegExp(flt):null;
while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
  if(e.krnl_bp_hit()){ const out=[];
    for(let i=0;i<8;i++){ const a=BigInt.asUintN(64,BigInt(e.krnl_get_x(i))); if(a<0xffffff0000000000n&&a>0xffffffn) continue; let b; try{b=m.peekQuiet(a,512);}catch(x){continue;}
      let s=''; for(const c of b){ if(c>=32&&c<127) s+=String.fromCharCode(c); else { if(s.length>=6) out.push('x'+i+':'+s); s=''; } } if(s.length>=6) out.push('x'+i+':'+s); }
    const line='ic '+m.icount+' asid '+(m.sysregs.get('3,0,2,0,0')>>48n).toString(16)+' '+out.join(' | ');
    if(!re||re.test(line)) console.log(line.slice(0,600));
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); }
  if(/panic\(/.test(u.slice(-3000))){console.log('PANIC');break;} }
console.log('end',m.icount);
