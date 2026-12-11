process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);
const T=Number(process.argv[3]);while(m.icount<T)m.run(6e6);
// advance fw to the loop pc
let reg=null;
for(let i=0;i<3000000&&!reg;i++){m.runCoproc(1,c=>{if(c.pc>=0xffffff8000013c14n&&c.pc<=0xffffff8000013c24n){reg=Array.from({length:31},(_,k)=>c.regs[k]);}});}
console.log(reg?'in loop':'not in loop','fw pc',hex(g.pc));
if(reg){console.log('x8',hex(reg[8]),'x24',hex(reg[24]),'x23',hex(reg[23]));
 const rd=a=>{try{const pa=g.fw.base+(a-g.fw.vbase);return m.readPhys(pa,8)}catch(e){return null}};
 const o=BigInt.asUintN(64,reg[24])+928n;const obj=rd(o);console.log('[x24+928]=',obj&&hex(obj));
 if(obj)for(let k=0n;k<80n;k+=8n)console.log('obj+'+k,hex(rd(obj+k)));
 console.log('x23+2660',hex(rd(BigInt.asUintN(64,reg[23])+2660n)));}
if(reg){let pa=null;m.runCoproc(0,c=>{pa=c.exports.krnl_debug_va2pa(0xffffffa0000d0000n);});console.log('pa',pa===null?null:hex(pa));
 if(pa!==null&&BigInt.asUintN(64,pa)!==(1n<<64n)-1n){const P=BigInt.asUintN(64,pa);for(let k=0n;k<0x80n;k+=8n)console.log('PA+'+k.toString(16),hex(m.readPhys(P+k,8)));}}
if(reg){const tr=va=>{let pa=null;m.runCoproc(0,c=>{pa=BigInt.asUintN(64,BigInt(c.exports.krnl_debug_va2pa(va)));});return pa===(1n<<64n)-1n?null:pa;};
 for(const r of [19,21,22,20]){const va=BigInt.asUintN(64,reg[r]);const pa=tr(va);console.log('x'+r,hex(va),'pa',pa&&hex(pa));
  if(pa){let o='';for(let k=0n;k<0x80n;k+=8n){const v=m.readPhys(pa+k,8);if(v)o+=' +'+k.toString(16)+'='+v.toString(16);}console.log(o);}}}
