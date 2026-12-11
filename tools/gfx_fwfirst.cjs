process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs'),fs=require('fs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu;const seen=new Set(),order=[];let rec=false;
g.step=n=>{ if(!g.running)return 'idle'; let st='ready';
  if(!rec) { st=m.runCoproc(n,c=>{g.icount=c.icount;g.pc=c.pc;}); g.status=st; return st; }
  for(let i=0;i<n&&st==='ready';i++){ st=m.runCoproc(1,c=>{g.icount=c.icount;g.pc=c.pc;const k=c.pc;if(!seen.has(k)){seen.add(k);order.push(k);}}); }
  g.status=st; return st; };
while(m.icount<11.6446e9)m.run(1e6);
rec=true;while(m.icount<11.6475e9)m.run(1e5);
console.log('distinct',order.length);
fs.writeFileSync('runs/fwfirst.out',order.map(v=>'0x'+BigInt(v).toString(16)).join('\n'));
