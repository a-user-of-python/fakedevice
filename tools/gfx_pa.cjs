// gfx_pa.cjs <snap> <N> <paHex> <len>: run to Nth doorbell, print nonzero qwords at PA.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const N=Number(process.argv[3]);const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
const P=BigInt(process.argv[4]),L=Number(process.argv[5]);let c=0;
for(let k=0;k<L;k+=8){const v=m.readPhys(P+BigInt(k),8);if(v){console.log((P+BigInt(k)).toString(16),BigInt(v).toString(16));if(++c>400)break;}}
