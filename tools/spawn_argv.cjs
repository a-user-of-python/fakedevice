// spawn_argv.cjs <snap> <maxic> [pcHex=1c0b1dee0]: log posix_spawn path and argv (xpcproxy's argv[1] is the job label). Slide 0x12484000 stubs from build/BACKBOARDD.md.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const P=BigInt('0x'+(pc||'1c0b1dee0')), X=i=>BigInt.asUintN(64,BigInt(e.krnl_get_x(i)));
const rb=(a,n)=>{try{return m.peekQuiet(a,n)}catch(x){return null}};
const cs=a=>{const b=rb(a,120);if(!b)return '?';let t='';for(const c of b){if(!c)break;t+=String.fromCharCode(c);}return t;};
const p64=a=>{const b=rb(a,8);if(!b)return 0n;let v=0n;for(let i=7;i>=0;i--)v=v<<8n|BigInt(b[i]);return v;};
while(m.icount<Number(maxic)){ e.krnl_set_bp(P); m.run(300000);
  if(e.krnl_bp_hit()){ const av=X(4),args=[];for(let i=0;i<6&&av;i++){const p=p64(av+BigInt(8*i));if(!p)break;args.push(cs(p));}
    console.log('ic',m.icount,cs(X(1)),JSON.stringify(args)); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('end',m.icount);
if(process.env.SAVE) S.save(m,process.env.SAVE,u);
