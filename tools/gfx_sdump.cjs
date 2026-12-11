process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>v==null?'-':'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);const FF=(1n<<64n)-1n;
while(m.icount<11.7e9)m.run(1e6);
function rdv(va,n){let o=null;m.runCoproc(0,c=>{const e=c.exports;const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));if(pa!==FF)o=BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,n||8)));});return o;}
const base=BigInt(process.argv[3]||'0xffffffa003318000'),len=BigInt(process.argv[4]||'0x800');
const L=[];for(let k=0n;k<len;k+=8n){const v=rdv(base+k);if(v)L.push('+'+k.toString(16)+' '+hex(v));}console.log(L.join('\n'));
if(process.env.CH){const states=[];for(let k=0n;k<0x110n;k+=8n){const v=rdv(base+k);if(v)states.push([k,v]);}
 for(const [k,v] of states){let w='';for(let j=0n;j<0x30n;j+=4n){const x=rdv(v+j,4);w+=(x===null?'-':x.toString(16))+' ';}console.log('S+'+k.toString(16),hex(v),w);}}
