// bbd_exitbt.cjs <snap> <maxic> <pcHex>: run to a breakpoint (EL0 stub), print user frame chain (fp walk), argv-ish strings near sp, and the main Mach-O ident.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pc]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
e.krnl_set_bp(BigInt('0x'+pc)); while(!e.krnl_bp_hit() && m.icount<Number(maxic)) m.run(300000);
console.log('ic',m.icount,'x0',hx(m.regs[0]),'lr',hx(m.regs[30]),'sp',hx(m.sp));
let fp=m.regs[29],ch=[]; for(let j=0;j<24&&fp;j++){const b=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let q=7;q>=0;q--){nf=(nf<<8n)|BigInt(b[q]);lr=(lr<<8n)|BigInt(b[8+q]);} ch.push(hx(lr&0x7FFFFFFFFFn)); fp=nf;}
console.log('bt',ch.join(' '));
// scan stack for printable strings (argv/env/progname)
const sp=m.sp; const b=m.peekQuiet(sp,4096); let s='',out=[]; for(const c of b){ if(c>=32&&c<127)s+=String.fromCharCode(c); else{ if(s.length>=8)out.push(s); s=''; } } console.log('stackstr',out.slice(0,20).join(' | '));
// main exe path: find 'executable_path' apple string by scanning up from sp 64K
const hi=m.peekQuiet(sp,0x20000); let t='',o2=[]; for(const c of hi){ if(c>=32&&c<127)t+=String.fromCharCode(c); else{ if(/^\/(usr|System|sbin|bin)\//.test(t))o2.push(t); t=''; } } console.log('paths',[...new Set(o2)].slice(0,6).join(' | '));
