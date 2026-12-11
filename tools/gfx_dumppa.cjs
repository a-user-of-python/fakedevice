// gfx_dumppa.cjs <snap> <paHex> <len> [N]: run to the Nth AP doorbell (default 0 = just restore) and dump qwords at PA (nonzero only), also at snapshot time for comparison.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const P=BigInt(process.argv[3]),L=Number(process.argv[4]),N=Number(process.argv[5]||0);
const dump=t=>{console.log('--',t);for(let k=0;k<L;k+=8){const v=m.readPhys(P+BigInt(k),8);if(v)console.log((P+BigInt(k)).toString(16),v.toString(16));}};
dump('snapshot');
const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
if(N){const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);dump('doorbell '+N+' ic '+m.icount);}
