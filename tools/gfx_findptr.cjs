// gfx_findptr.cjs <pre_commit.snap> <paHexLo> <paHexHi>: run to the Nth (env N, default 2) AP doorbell, then scan A..B for 8-byte values that look like firmware VAs
// (0xffffffa0xxxxxxxx) which translate (firmware MMU) into [paLo,paHi): who points at that PA. Prints address of the pointer and whether it changed since the snapshot.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const A=BigInt(process.env.A||'0x800000000'),B=BigInt(process.env.B||'0x8c0000000');
const lo=BigInt(process.argv[3]),hi=BigInt(process.argv[4]);const N=Number(process.env.N||2);
const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;
asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
console.log('at doorbell',cnt,'ic',m.icount);
const chunk=1<<24;const hits=[];const cache=new Map();
m.runCoproc(0,c=>{const tr=va=>{if(cache.has(va))return cache.get(va);const pa=BigInt.asUintN(64,BigInt(c.exports.krnl_debug_va2pa(va)));const r=pa===(1n<<64n)-1n?null:pa;cache.set(va,r);return r;};
 for(let a=A;a<B;a+=BigInt(chunk)){const b=m.readBlock(a,chunk);const dv=new DataView(b.buffer,b.byteOffset,chunk);
  for(let k=0;k<chunk;k+=8){const hi32=dv.getUint32(k+4,true);if(hi32!==0xffffffa0)continue;const v=dv.getBigUint64(k,true);
   const pa=tr(v&~0xfffn);if(pa===null)continue;const full=pa+(v&0xfffn);if(full>=lo&&full<hi)hits.push([a+BigInt(k),v,full]);}}});
for(const h of hits.slice(0,Number(process.env.MAX||60)))console.log('ptr at',hx(h[0]),'=',hx(h[1]),'->',hx(h[2]));
console.log('hits',hits.length);
