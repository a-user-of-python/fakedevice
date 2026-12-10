// bbd_spawnlog.cjs <snap> <maxic> <pcHex> [argIdx]: log every arrival at an EL0 syscall stub with the C-string in x<argIdx> (default 1).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc,ai]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const A=Number(ai||1); const P=BigInt('0x'+pc);
const cs=a=>{try{const b=m.peekQuiet(BigInt.asUintN(64,BigInt(a)),120);let t='';for(const c of b){if(!c)break;t+=String.fromCharCode(c);}return t;}catch(x){return '?'}};
while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
  if(e.krnl_bp_hit()){ console.log('ic',m.icount,'x0',BigInt.asUintN(64,BigInt(e.krnl_get_x(0))).toString(16),'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16),JSON.stringify(cs(e.krnl_get_x(A)))); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} }
console.log('end',m.icount); if(process.env.SAVE) S.save(m,process.env.SAVE,u);
