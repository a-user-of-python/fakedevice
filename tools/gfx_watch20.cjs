process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const e=m.exports;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);
const P=0x80cfb4000n;const rd=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===(1n<<64n)-1n?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};
while(m.icount<11644000000)m.run(6e6);
let last=m.readPhys(P+0x20n,8),n=0;
while(m.icount<11700000000&&n<4){m.run(3000);const v=m.readPhys(P+0x20n,8);
 if(v!==last){let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),bt=[hex(e.krnl_get_x(30))];for(let i=0;i<14&&fp;i++){const lr=rd(fp+8n),nx=rd(fp);if(lr===null||nx===null)break;bt.push((lr|0xFFFFFF8000000000n).toString(16));fp=nx;}
  console.log('ic',m.icount,'[+0x20]',hex(last),'->',hex(v),'pc',hex(m.pc),'el',m.curEl,'bt',bt.join(' '));last=v;n++;}}
console.log('end',m.icount);
