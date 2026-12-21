// gfx_uat.cjs <snap> <N> <ttbrPaHex> <vaHex> [pages]: walk UAT 3-level 16K tables (L0 bits36-46, L1 25-35, L2 14-24).
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const N=Number(process.argv[3]);const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
const rd=p=>BigInt(m.readPhys(p,8)||0);
function walk(t,va){let tb=t;for(const sh of [36n,25n,14n]){const e=rd(tb+((va>>sh)&0x7ffn)*8n);if(!(e&1n))return null;tb=e&0x0000fffffffffc000n;if(sh===14n)return {pa:tb|(va&0x3fffn),e};}}
const T0=BigInt(process.argv[4]),va=BigInt(process.argv[5]),n=Number(process.argv[6]||1);
for(let i=0;i<n;i++){const v=va+BigInt(i)*0x4000n;const r=walk(T0,v);console.log(v.toString(16),r?r.pa.toString(16)+' pte='+r.e.toString(16):'unmapped');}
