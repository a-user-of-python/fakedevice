process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);const g=m.dev.gfxCpu;const FF=(1n<<64n)-1n;
const e=m.exports;
const rd=(va,n)=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===FF?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,n||8)));};
const dump=(va,len)=>{let r='';for(let k=0n;k<len;k+=8n){const v=rd(va+k);if(v)r+=' +'+k.toString(16)+':'+hex(v);}return r;};
let n=0;
m.coproc.onMmio=(k,a,sz,v,d)=>{if(d)return;
  if(a===0x23bc34000n&&k==='w'){n++;console.log('KICK',n,'ic',m.icount,'val',hex(v));
    console.log(' stamp8000',dump(0xffffffa000008000n,0x80n));console.log(' stampA860',dump(0xffffffa00000a860n,0x80n));
    console.log(' ta',dump(0xffffffa003000000n,0x60n));console.log(' 3d',dump(0xffffffa0030028c0n,0x60n));}
  else console.log(k,hex(a),hex(v));};
const T=11.6475e9;while(m.icount<T)m.run(2e5);
