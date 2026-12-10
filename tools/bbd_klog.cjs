// bbd_klog.cjs <snap> <maxic> <pcHex> : break at the kernel log function repeatedly, print C-strings from x0..x3.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); const s=S.load(file); m.restore(s.snap);
const e=m.exports, P=BigInt(pc); const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const str=a=>{let o='';try{for(let i=0;i<200;i++){const c=Number(m.readMem(BigInt(a)+BigInt(i),1));if(!c)break;if(c<9||c>126)return null;o+=String.fromCharCode(c);}}catch(x){return null;}return o.length>3?o:null;};
let n=0; while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
 if(e.krnl_bp_hit()){ n++; const ss=[];for(let i=0;i<6;i++){const a=BigInt.asUintN(64,BigInt(e.krnl_get_x(i)));let t='';try{for(let j=0;j<400;j++){const c=Number(m.readMem(a+BigInt(j),1));t+=(c>=32&&c<127)?String.fromCharCode(c):(c==10?'/':'.');}}catch(x){} const r=t.match(/[ -~\/]{6,}/g);if(r)ss.push('x'+i+':'+r.join(' ~ ').slice(0,300));} console.log('ic',m.icount,ss.map(x=>JSON.stringify(x)).join(' | ')); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} 
 if(/panic\(/.test(u.slice(-3000))){console.log('PANIC');break;} }
console.log('hits',n,'end ic',m.icount);
