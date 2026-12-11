// kstep_cold.cjs <pcHex> <maxIc> [maxSteps=4000] [hit=1]: COLD boot (6e6 slices, like long_run) with a kernel breakpoint at <pcHex>; on the <hit>th hit print x0..x3 and single-step the function,
// printing the executed pc ranges and the return value (x0) when it returns to its caller.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [pc,maxic,maxs,hit]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); const e=m.exports; const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
let n=0; const H=Number(hit||1);
for(;;){ e.krnl_set_bp(BigInt('0x'+pc)); m.run(Number(process.env.SLICE||6e6)); if(m.icount>Number(maxic)){ console.log('no hit by',m.icount); process.exit(1); } if(e.krnl_bp_hit()){ n++; if(n>=H) break; e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
e.krnl_set_bp(0n); e.krnl_set_status(0);
const lr=m.regs[30]&0xffffffffffffn; console.log('hit',n,'ic',m.icount,'x0..x3',[0,1,2,3].map(i=>hx(m.regs[i])).join(' '),'lr',lr.toString(16));
let prev=-1n,start=null,ranges=[]; const N=Number(maxs||4000);
for(let i=0;i<N;i++){ const p=m.pc&0xffffffffffffn; if(prev<0n||p!==prev+4n){ if(start!==null) ranges.push([start,prev]); start=p; } prev=p; m.run(1); if((m.pc&0xffffffffffffn)===lr&&i>3){ ranges.push([start,prev]); start=null; console.log('returned step',i,'x0',hx(m.regs[0])); break; } }
if(start!==null) ranges.push([start,prev]);
console.log(ranges.map(r=>r[0].toString(16)+(r[1]!==r[0]?'-'+r[1].toString(16):'')).join(' ').slice(0,9000));
