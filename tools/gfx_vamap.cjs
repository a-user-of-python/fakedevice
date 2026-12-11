// gfx_vamap.cjs <snap> [N] [lo hi]: (after the Nth AP doorbell, default 0) list the firmware's mapped VA ranges (4K steps) as contiguous va->pa runs.
// With env REV=<paHex>: print the fw VA(s) mapping that PA instead.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const N=Number(process.argv[3]||0);
const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
if(N){const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);}
const lo=BigInt(process.argv[4]||'0xffffffa000000000'),hi=BigInt(process.argv[5]||'0xffffffa004000000');
const rev=process.env.REV?BigInt(process.env.REV)&~0xfffn:null;
m.runCoproc(0,c=>{let run=null;const out=[];
 for(let va=lo;va<hi;va+=0x1000n){const pa=BigInt.asUintN(64,BigInt(c.exports.krnl_debug_va2pa(va)));const ok=pa!==(1n<<64n)-1n;
  if(rev!==null){if(ok&&(pa&~0xfffn)===rev)console.log('va',va.toString(16),'->',pa.toString(16));continue;}
  if(ok&&run&&run.pa+run.len===pa){run.len+=0x1000n;}else{if(run)out.push(run);run=ok?{va,pa,len:0x1000n}:null;}}
 if(run)out.push(run);for(const r of out)console.log(r.va.toString(16),'->',r.pa.toString(16),'len',r.len.toString(16));});
