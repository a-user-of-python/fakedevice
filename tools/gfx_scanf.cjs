// gfx_scanf.cjs <snap> <N> <hexdword> [lo hi]: after Nth doorbell scan fw VA range for a 32-bit value
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const N=Number(process.argv[3]);const asc=m.dev.gfx,w=asc.write.bind(asc);let cnt=0,arm=false;asc.write=(o,v,sz)=>{if(Number(o)===0x8808&&++cnt===N)arm=true;return w(o,v,sz);};
const T=m.icount+3e9;while(m.icount<T&&!arm)m.run(1e5);
const want=BigInt(process.argv[4]);const lo=BigInt(process.argv[5]||'0xffffffa003000000'),hi=BigInt(process.argv[6]||'0xffffffa003400000');
m.runCoproc(0,c=>{for(let va=lo;va<hi;va+=0x1000n){const pa=BigInt.asUintN(64,BigInt(c.exports.krnl_debug_va2pa(va)));if(pa===(1n<<64n)-1n)continue;
 for(let i=0n;i<0x1000n;i+=8n){const v=BigInt(m.readPhys(pa+i,8)||0);if((v&0xffffffffn)===want||(v>>32n)===want)console.log((va+i).toString(16),v.toString(16));}}});
