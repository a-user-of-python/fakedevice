// kwatch_cold.cjs <vaHex> <len> <maxIc> [fromIc=1.4e9] [windowLo windowHi]: COLD boot (6e6 slices) polling kernel VA <va> (len 1..8 bytes) after each slice;
// prints every change with ic. With windowLo/windowHi (ic) it polls every 1e4 insns inside that window and prints pc, lr and a frame-pointer backtrace of each change.
// Needs the same env as long_run (OVERLAY, EXTRA_TC, SLICE=6e6, DISP_PIPE=1 ...). Deterministic cold boots make the two-pass narrowing possible.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [va,len,maxic,from,wlo,whi]=process.argv.slice(2);
const m=S.machine(()=>{}); const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); const A=BigInt('0x'+va), L=Number(len);
const rd=()=>{ try{ return Buffer.from(m.peekQuiet(A,L)).toString('hex'); }catch(x){ return 'unmapped'; } };
let last=null; const SL=Number(process.env.SLICE||6e6); const lo=Number(wlo||0), hi=Number(whi||0);
const bt=()=>{let fp=m.regs[29],ch=[];for(let j=0;j<10&&fp;j++){try{const q=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);}ch.push(hx(lr&0xffffffffffffn|0xffff000000000000n));if(nf<=fp)break;fp=nf;}catch(x){break}}return ch.join(' ');};
while(m.icount<Number(maxic)){
  const fine = hi && m.icount>=lo-SL && m.icount<hi;
  m.run(fine?1e4:SL);
  if(Number(m.icount)<Number(from||1.4e9)) continue;
  const v=rd(); if(v!==last){ console.log('ic',m.icount,'val',last,'->',v,fine?('pc '+hx(m.pc)+' lr '+hx(m.regs[30])+' bt '+bt()):''); last=v; }
}
