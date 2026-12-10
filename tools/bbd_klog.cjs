// bbd_klog.cjs <snap> <fromIc> <maxic> <pcHex> : at each hit of the kernel log fn print printable strings found in the memory x0..x5 point to (os_log buffers).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,maxic,pc]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports, P=BigInt(pc);
while(m.icount<Number(from)) m.run(5e6);
let n=0; while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
 if(e.krnl_bp_hit()){ n++; const out=[]; for(let i=0;i<6;i++){ const a=BigInt.asUintN(64,BigInt(e.krnl_get_x(i))); if(a<0xffffff0000000000n) continue; let t=''; try{ const b=m.peekQuiet(a,512); for(const c of b) t+=(c>=32&&c<127)?String.fromCharCode(c):(t.endsWith('~')?'':'~'); }catch(x){} const r=t.match(/[A-Za-z0-9_:\/,=()<>.\- %\[\]]{8,}/g); if(r) out.push('x'+i+':'+r.join(' | ').slice(0,400)); }
  console.log('ic',m.icount,out.join('  ')); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} }
console.log('hits',n,'end',m.icount);
