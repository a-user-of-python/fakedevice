// bbd_kill.cjs <snap> <fromIc> <endIc> <mode> [pcHex]: kernel-side probes for "why does backboardd die" (one breakpoint per run, see build/BACKBOARDD.md).
//  mode exc : break at VBAR_EL1+0x400 (sync from EL0). Per ASID count EC; print every non-abort exception (UNDEF/BTI/PAC/BRK/alignment/FP...) and the
//             last 4 aborts per ASID with ESR/FAR/ELR, so a fatal fault in the dying process stands out. FROM filter = fromIc.
//  mode pc  : break at kernel address <pcHex>, print x0..x5 and (if they look like C strings) their text, plus icount. For memorystatus/AMFI/exit probes.
//             Addresses come from `python3 -I tools/kxref.py kernelcache/kernelcache.raw "<kernel string>"` (kernel is stripped).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,end,mode,pcHex]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16), X=i=>BigInt.asUintN(64,BigInt(e.krnl_get_x(i)));
const rb=(a,n)=>{try{return m.peekQuiet(a,n)}catch(x){return null}};
const cs=a=>{const b=rb(a,80);if(!b)return null;let t='';for(const c of b){if(!c)break;if(c<32||c>126)return null;t+=String.fromCharCode(c);}return t.length>2?t:null;};
while(m.icount<Number(from)) m.run(5e6);
const V=mode==='exc'?m.sysregs.get('3,0,12,0,0')+0x400n:BigInt('0x'+pcHex);
const cnt=new Map(), last=new Map(); let lastU=u.length;
const flushU=()=>{ if(u.length>lastU){ console.log('uart>',JSON.stringify(u.slice(lastU)).slice(0,400)); lastU=u.length; } };
while(m.icount<Number(end)){ e.krnl_set_bp(V); m.run(200000); flushU();
  if(e.krnl_bp_hit()){
    if(mode==='exc'){ const a=(m.sysregs.get('3,0,2,0,0')>>48n).toString(16); const esr=m.sysregs.get('3,0,5,2,0'); const ec=Number(esr>>26n);
      if(ec===0x15&&process.env.SYS){ const nr=Number(BigInt.asIntN(64,m.regs[16])); const want=process.env.SYS.split(',').map(Number); if(want.includes(nr)){
          let nm='?'; try{ const parts=[]; for(let o=0n;o<0x80000n;o+=0x1000n){ try{ parts.push(Buffer.from(m.peekQuiet((m.regs[29]&~0xfffn)+o,0x1000))); }catch(x){ break; } } const t=Buffer.concat(parts).toString('latin1'); const q=t.match(/executable_path=([\x21-\x7e]+)/); if(q) nm=q[1]; }catch(x){}
          console.log('ic',m.icount,'asid',a,'SYS',nr,'x0',hx(m.regs[0]),'x1',hx(m.regs[1]),'x2',hx(m.regs[2]),'lr',hx(m.regs[30]),'proc',nm); } }
      if(ec!==0x15){ const k=a+':'+ec.toString(16); cnt.set(k,(cnt.get(k)||0)+1);
        const rec='ic '+m.icount+' asid '+a+' EC '+ec.toString(16)+' esr '+esr.toString(16)+' far '+m.sysregs.get('3,0,6,0,0').toString(16)+' elr '+(m.sysregs.get('3,0,4,0,1')||0n).toString(16);
        let extra=''; if(ec!==0x24&&ec!==0x20){ const elr=m.sysregs.get('3,0,4,0,1')||0n; const iw=rb(elr,4); extra=' insn '+(iw?Buffer.from(iw).readUInt32LE(0).toString(16):'?')+' lr '+hx(m.regs[30])+' x0 '+hx(m.regs[0]);
          let nm='?'; try{ const sp=m.regs[29]; const parts=[]; for(let o=0n;o<0x80000n;o+=0x1000n){ let pg; try{ pg=Buffer.from(m.peekQuiet((sp&~0xfffn)+o,0x1000)); }catch(x){ break; } parts.push(pg);} const t=Buffer.concat(parts).toString('latin1'); const mm=[...t.matchAll(/\/(?:usr|System|Applications|bin|sbin|private|var)\/[\x21-\x7e]{3,120}/g)]; if(mm.length) nm=(t.match(/executable_path=([\x21-\x7e]+)/)||mm.slice(-1).map(x=>[0,x[0]]))[1]; }catch(x){} extra+=' proc '+nm; }
        if(ec===0x24||ec===0x20){ const l=last.get(a)||[]; l.push(rec); if(l.length>4)l.shift(); last.set(a,l);} else console.log(rec+extra); } }
    else { const r=[]; for(let i=0;i<6;i++){const v=X(i);const s=cs(v);r.push(hx(v)+(s?'="'+s+'"':''));} console.log('ic',m.icount,'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16),'x0-5',r.join(' '),'lr',hx(X(30))); }
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
flushU();
if(mode==='exc'){ console.log('counts asid:EC',[...cnt].map(x=>x.join('=')).join(' ')); for(const [a,l] of last) console.log('last aborts asid',a,'\n  '+l.join('\n  ')); }
console.log('end',m.icount);
