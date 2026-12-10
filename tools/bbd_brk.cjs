// bbd_brk.cjs <snap> <fromIc> <endIc> [ecHex=3c]: run to the first EL0 sync exception with that EC, then print what the process is: regs, SP_EL0, executable path (user stack scan), code at ELR.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,end,ecs]=process.argv.slice(2); const WANT=parseInt(ecs||'3c',16);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
while(m.icount<Number(from)) m.run(5e6);
const V=m.sysregs.get('3,0,12,0,0')+0x400n;
while(m.icount<Number(end)){ e.krnl_set_bp(V); m.run(200000);
  if(e.krnl_bp_hit()){ const esr=m.sysregs.get('3,0,5,2,0'), ec=Number(esr>>26n);
    if(ec===WANT){ const elr=m.sysregs.get('3,0,4,0,1'), spk=['3,0,4,1,0'];
      console.log('ic',m.icount,'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16),'ec',ec.toString(16),'elr',hx(elr),'sp_el0',hx(m.sysregs.get('3,0,4,1,0')||0n));
      console.log('x0-x8',[0,1,2,3,4,5,6,7,8].map(i=>hx(m.regs[i])).join(' '),'x29',hx(m.regs[29]),'x30',hx(m.regs[30]));
      const sp=m.regs[29]; const parts=[]; for(let o=0n;o<0x100000n;o+=0x1000n){ try{ parts.push(Buffer.from(m.peekQuiet((sp&~0xfffn)+o,0x1000))); }catch(x){ break; } }
      const t=Buffer.concat(parts).toString('latin1'); console.log('scanned',parts.length,'pages');
      for(const mm of [...t.matchAll(/[\x20-\x7e]{6,160}/g)].slice(-12)) console.log('  str',mm[0]);
      // frame chain
      let fp=m.regs[29],ch=[]; for(let j=0;j<10&&fp;j++){ try{ const q=m.peekQuiet(fp,16); let nf=0n,lr=0n; for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);} ch.push(hx(lr)); fp=nf;}catch(x){break;} } console.log('bt',ch.join(' '));
      process.exit(0); }
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('none');
