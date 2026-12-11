process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);const FF=(1n<<64n)-1n;
let rec=false,done=false,out=[];
const rd=(c,va,n)=>{const e=c.exports;const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===FF?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,n||8)));};
g.step=n=>{ if(!g.running)return 'idle'; let st='ready';
  if(!rec||done){ st=m.runCoproc(n,c=>{g.icount=c.icount;g.pc=c.pc;}); g.status=st; return st; }
  for(let i=0;i<n&&st==='ready'&&!done;i++){ st=m.runCoproc(1,c=>{g.icount=c.icount;g.pc=c.pc;
    if(c.pc===0xffffff8000025d50n){done=true;const x8=c.regs[8];out.push('x8 '+hex(x8));const p=rd(c,BigInt.asUintN(64,x8)+424n);out.push('init ptr '+hex(p));
      if(p){for(let k=0n;k<0x500n;k+=8n){const v=rd(c,p+k);if(v)out.push('+'+k.toString(16)+' '+hex(v));}}}}); }
  g.status=st; return st; };
while(m.icount<11.6446e9)m.run(1e6);
rec=true;while(m.icount<11.6475e9&&!done)m.run(1e5);
fs.writeFileSync('runs/fwinit.out',out.join('\n'));console.log('done',done,out.length);
