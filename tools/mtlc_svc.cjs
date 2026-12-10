// mtlc_svc.cjs <snap> <maxic> [bpOffsetHex=2e84]: follow each MTLCompilerService exec: find the main-exe slide (header compare against the on-disk
// binary), then break at the service's reply function (error code in w1, message char* in x4) and log every call.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const fs=require('fs'); const S=require('../build/snap.cjs'); const [file,maxic,bpo]=process.argv.slice(2);
const ref=fs.readFileSync('/tmp/mcs').slice(0,0x200);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const cs=a=>{try{const b=m.peekQuiet(BigInt.asUintN(64,BigInt(a)),160);let t='';for(const c of b){if(!c)break;t+=String.fromCharCode(c);}return t;}catch(x){return '?'}};
const EX=0x1c0b1dee0n; const OFF=BigInt('0x1000'+(bpo||'02e84').padStart(5,'0'));
function findSlide(){ const pc=m.pc; if(pc<0x100000000n||pc>=0x180000000n) return null; let a=pc&~0x3fffn; for(let k=0;k<0x2000&&a>=0x100000000n;k++,a-=0x4000n){ let b; try{b=m.peekQuiet(a,0x200);}catch(x){break;} if(b&&b[0]===0xcf&&b[1]===0xfa&&Buffer.from(b).slice(0,0x40).equals(ref.slice(0,0x40))&&Buffer.from(b).slice(0x20,0x100).equals(ref.slice(0x20,0x100))) return a-0x100000000n; } return null; }
let slides=0;
function dump(){ console.log('DUMP ic',m.icount,'pc',m.pc.toString(16),'sp',m.sp.toString(16)); console.log('regs',Array.from({length:31},(_, i)=>'x'+i+'='+hx(m.regs[i])).join(' '));
  let fp=BigInt.asUintN(64,BigInt(m.regs[29])),ch=[]; for(let j=0;j<40&&fp>0n;j++){ let b; try{b=m.peekQuiet(fp,16);}catch(x){break;} let nf=0n,lr=0n; for(let q=7;q>=0;q--){nf=(nf<<8n)|BigInt(b[q]);lr=(lr<<8n)|BigInt(b[8+q]);} ch.push(hx(lr)); fp=nf; }
  console.log('bt(raw signed lr)',ch.join(' ')); }
while(m.icount<Number(maxic)){
  e.krnl_set_bp(EX); m.run(300000);
  if(!e.krnl_bp_hit()) continue;
  const p=cs(e.krnl_get_x(1)); e.krnl_set_bp(0n); e.krnl_set_status(0);
  if(!/MTLCompilerService/.test(p)){ m.run(1); continue; }
  console.log('execve ic',m.icount,p); m.run(1);
  let sl=null; const lim=m.icount+3e8; while(sl===null&&m.icount<lim){ m.run(20000); sl=findSlide(); }
  if(sl===null){ console.log('slide not found'); continue; } console.log('slide',sl.toString(16),'ic',m.icount);
  const asid=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16); console.log('service asid',asid,'pc',m.pc.toString(16));
  const ev=[]; let lastSeen=m.icount, firstOther=0; const lim2=m.icount+Number(process.env.WATCH||3e9); const CH=Number(process.env.CHUNK||20000);
  while(m.icount<lim2){ m.run(CH); const a=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16);
    if(a===asid && process.env.TAILFROM && m.icount>=Number(process.env.TAILFROM)){ console.log('T',m.icount,m.pc<0x800000000n?'U':'K',m.pc.toString(16),hx(m.regs[0]),hx(m.regs[30])); }
    if(a===asid){ ev.push([m.icount,m.pc<0x800000000n?'U':'K',m.pc.toString(16)]); lastSeen=m.icount; }
    else if(!process.env.NOBREAK && m.icount-lastSeen>3e7 && ev.length>5) break;
    if(process.env.STOP && m.icount>=Number(process.env.STOP)){ dump(); break; } }
  console.log('service samples',ev.length,'first',ev[0]&&ev[0][0],'last',lastSeen,'life',lastSeen-ev[0][0]);
  const eu=ev.filter(x=>x[1]==='U'); console.log('last user pcs:',eu.slice(-12).map(x=>x[0]+':'+x[2]).join(' '));
  console.log('last 8 samples:',ev.slice(-40).map(x=>x.join(':')).join(' '));
  console.log('slide',sl.toString(16));
  e.krnl_set_bp(0n); console.log('watch over');
}
console.log('end',m.icount);
