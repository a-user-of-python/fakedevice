// proc_events.cjs <snap> <fromIc> <endIc> <pathNeedle>: follow the process launchd posix_spawns with <pathNeedle> in its path.
// Finds its ASID (first new ASID after the spawn) and prints every EL0 svc (nr, path strings in x0/x1), every non-svc EL0 exception
// (EC, ESR, FAR, ELR) and the exit/abort syscalls with arguments. Slice-sensitive boots: snapshot should be near (<=3e8 insns before) the spawn.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,end,needle]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const cs=a=>{try{const b=m.peekQuiet(BigInt.asUintN(64,BigInt(a)),100);let t='';for(const c of b){if(!c)break;if(c<32||c>126)return null;t+=String.fromCharCode(c);}return t.length>2?t:null;}catch(x){return null}};
while(m.icount<Number(from)) m.run(5e6);
const V=m.sysregs.get('3,0,12,0,0')+0x400n; const seen=new Set(); let spawned=!!process.env.ASID, asid=process.env.ASID||null, n=0, last=0; const MAX=Number(process.env.MAX||400);
const asidNow=()=>(m.sysregs.get('3,0,2,0,0')>>48n).toString(16);
while(m.icount<Number(end)&&n<MAX){ e.krnl_set_bp(V); m.run(200000);
  if(u.length>last){ if(process.env.UART) console.log('uart>',JSON.stringify(u.slice(last)).slice(0,300)); last=u.length; }
  if(!e.krnl_bp_hit()) continue;
  const a=asidNow(); const esr=m.sysregs.get('3,0,5,2,0'); const ec=Number(esr>>26n); const nr=Number(BigInt.asIntN(64,m.regs[16]));
  if(!spawned){ if(ec===0x15&&nr===244){ const p=cs(m.regs[1]); if(p&&p.includes(needle)){ spawned=true; seen.add(a); console.log('ic',m.icount,'spawn by asid',a,p); } } else if(ec===0x15) { } }
  else if(asid===null){ if(!seen.has(a)&&a!=='0'){ asid=a; console.log('ic',m.icount,'child asid',a); } }
  if(asid==='*'&&ec===0x15){ const g=new RegExp(process.env.GREP||'backboardd'); const t=(cs(m.regs[0])||'')+' '+(cs(m.regs[1])||''); if(g.test(t)) console.log('ic',m.icount,'asid',a,'svc',nr,t); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); continue; }
  if(asid!==null&&asid!=='*'&&a===asid){ n++; if(process.env.QUIET){ const ok=(ec===0x15&&([1,328,330,361,244,220,59,60].includes(nr)))||(ec!==0x15&&ec!==0x20&&ec!==0x24); if(!ok){ e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); continue; } }
    if(process.env.MSG){ if(ec===0x15&&(nr===-31||nr===-32||nr===-34||nr===-35)){ try{ const b=Buffer.from(m.peekQuiet(m.regs[0],Math.min(256,Number(m.regs[2]&0xffffffffn)||256))); const id=b.readInt32LE(20), sz=b.readUInt32LE(4); const str=b.subarray(24,24+160).toString('latin1').replace(/[^\x20-\x7e]+/g,'.'); console.log('ic',m.icount,'msg nr',nr,'opt',hx(m.regs[1]),'id',id,'size',sz,'rport',b.readUInt32LE(8).toString(16),'lport',b.readUInt32LE(12).toString(16),str.slice(0,120)); }catch(x){ console.log('ic',m.icount,'msg?',nr);} } e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); continue; }
    if(ec===0x15) console.log('ic',m.icount,'svc',nr,'x0',hx(m.regs[0]),'x1',hx(m.regs[1]),'x2',hx(m.regs[2]),'lr',hx(m.regs[30]),cs(m.regs[0])||'',cs(m.regs[1])||'');
    else console.log('ic',m.icount,'EXC ec',ec.toString(16),'esr',hx(esr),'far',hx(m.sysregs.get('3,0,6,0,0')||0n),'elr',hx(m.sysregs.get('3,0,4,0,1')||0n)); }
  else if(!spawned&&ec===0x15) seen.add(a);
  e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); }
console.log('end',m.icount);
