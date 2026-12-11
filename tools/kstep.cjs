// kstep.cjs <snap> <cmd> <doneMarker> <pcHex> [maxSteps=30000] [skipHits=0]: type <cmd>, run until the console shows <doneMarker>, then on the next hit of kernel pc <pcHex> single-step
// and print the executed path as ranges of consecutive pcs (basic blocks, with call/return depth ignored) until the function returns to its caller (lr at entry) or maxSteps.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,cmd,marker,pc,maxs,skip]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); m.queueUartRx(cmd+'\n');
while(!u.includes(marker)&&m.icount<2e10) m.run(1e6);
console.log('marker at',m.icount);
let sk=Number(skip||0);
for(;;){ e.krnl_set_bp(BigInt('0x'+pc)); m.run(500000); if(!e.krnl_bp_hit()){ if(m.icount>3e10){console.log('no hit');process.exit(0);} continue; } e.krnl_set_bp(0n); e.krnl_set_status(0); if(sk--<=0) break; m.run(1); }
const lr=m.regs[30]&0xffffffffffffn, x0=hx(m.regs[0]); console.log('entry ic',m.icount,'lr',lr.toString(16),'x0',x0);
if(process.env.DUMP){ for(const t of process.env.DUMP.split(',')){ const o=parseInt(t,16); try{ const b=m.peekQuiet(m.regs[0]+BigInt(o),4); console.log('obj+'+t.trim(),'=',Buffer.from(b).readUInt32LE(0).toString(16)); }catch(x){ console.log('obj+'+t,'unreadable'); } } }
if(process.env.VMETH){ const rd8=a=>{const b=m.peekQuiet(a,8);let v=0n;for(let k=7;k>=0;k--)v=(v<<8n)|BigInt(b[k]);return v;}; const st=v=>(v&0x0000ffffffffffffn)|0xffff000000000000n; const dev=st(rd8(m.regs[0]+BigInt(parseInt(process.env.DEVOFF||'1240',16)))); const vt=st(rd8(dev)); for(const o of process.env.VMETH.split(',')){ const f=st(rd8(vt+BigInt(parseInt(o,16)))); console.log('devobj',dev.toString(16),'vtable',vt.toString(16),'method +'+o,'=',f.toString(16)); } }
let prev=-1n, start=null, ranges=[]; const N=Number(maxs||30000);
for(let i=0;i<N;i++){ const p=m.pc&0xffffffffffffn; if(prev<0n||p!==prev+4n){ if(start!==null) ranges.push([start,prev]); start=p; } prev=p; m.run(1); if((m.pc&0xffffffffffffn)===lr+0n&&i>5) { ranges.push([start,prev]); start=null; console.log('returned at step',i); break; } }
if(start!==null) ranges.push([start,prev]);
console.log(ranges.map(r=>r[0].toString(16)+(r[1]!==r[0]?'-'+r[1].toString(16):'')).join(' ').slice(0,12000));
