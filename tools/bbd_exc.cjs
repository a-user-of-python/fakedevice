// bbd_exc.cjs <snap> <toIc> <endIc> <asidHex>: break at VBAR_EL1+0x400 (sync exception from EL0); log non-SVC exceptions (ESR class, FAR, ELR) for an ASID.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,to,end,as]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
while(m.icount<Number(to)) m.run(5e6);
const A=BigInt('0x'+as), V=m.sysregs.get('3,0,12,0,0')+0x400n; console.log('vbar+400',V.toString(16));
let n=0,svc=0; while(m.icount<Number(end)){ e.krnl_set_bp(V); m.run(200000);
 if(e.krnl_bp_hit()){ const a=m.sysregs.get('3,0,2,0,0')>>48n; const esr=m.sysregs.get('3,0,5,2,0'); const ec=Number(esr>>26n);
  if(process.env.ALL&&m.icount>Number(process.env.FROM)&&ec===0x15) console.log('ic',m.icount,'asid',a.toString(16),'x16',BigInt.asIntN(64,m.regs[16]),'x0',m.regs[0].toString(16));
  if(a===A){ if(ec===0x15){ svc++; if(m.icount>Number(process.env.FROM||1e99)) console.log('ic',m.icount,'svc x16',BigInt.asIntN(64,m.regs[16]),'x0',m.regs[0].toString(16),'elr',(m.sysregs.get('3,0,4,0,1')||0n).toString(16)); } else if(!process.env.FROM || m.icount>Number(process.env.FROM)) console.log('ic',m.icount,'EC',ec.toString(16),'esr',esr.toString(16),'far',(m.sysregs.get('3,0,6,0,0')).toString(16),'elr',(m.sysregs.get('3,0,4,0,1')||0n).toString(16),'svcs',svc); }
  e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);} }
console.log('end',m.icount,'svc',svc);
