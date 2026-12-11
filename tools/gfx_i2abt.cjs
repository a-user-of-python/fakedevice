// gfx_i2abt.cjs <snap>: AP backtrace (frame pointers) at each AP read of the I2A mailbox pop register (asc +0x8838) after the snapshot; shows the kext's firmware-message handler.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const rd=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===(1n<<64n)-1n?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};
const asc=m.dev.gfx,r=asc.read.bind(asc);let n=0;
asc.read=(o,sz)=>{const v=r(o,sz);if(Number(o)===0x8838&&n++<Number(process.env.MAX||6)){let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),out=[hx(m.pc),hx(e.krnl_get_x(30))];for(let i=0;i<14&&fp;i++){const lr=rd(fp+8n),nx=rd(fp);if(lr===null||nx===null)break;out.push(hx(lr));fp=nx;}console.log('i2a pop ic',m.icount,'val',hx(v),'bt',out.join(' '));}return v;};
const T=m.icount+Number(process.env.RUN||4e8);while(m.icount<T)m.run(1e6);
