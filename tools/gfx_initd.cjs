process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>v==null?'-':'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);const FF=(1n<<64n)-1n;
while(m.icount<11.7e9)m.run(1e6);
function rdv(va,n){let o=null;m.runCoproc(0,c=>{const e=c.exports;const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));if(pa!==FF)o=BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,n||8)));});return o;}
const S0=rdv(0xffffff80000b2660n);console.log('S',hex(S0));
const I=rdv(S0+424n);console.log('initdata',hex(I));
const lines=[];for(let k=0n;k<0x700n;k+=8n){const v=rdv(I+k);if(v)lines.push('+'+k.toString(16)+' '+hex(v));}
console.log(lines.join('\n'));
