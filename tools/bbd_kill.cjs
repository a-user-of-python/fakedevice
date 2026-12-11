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
          if(nr===328&&process.env.BT&&nm.includes(process.env.BT)){ let fp=m.regs[29],ch=[hx(m.regs[30])]; for(let j=0;j<24&&fp;j++){ try{ const q=m.peekQuiet(fp,16); let nf=0n,lr=0n; for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);} ch.push(hx(lr)); if(nf<=fp)break; fp=nf;}catch(x){break;} } console.log('  BT',ch.join(' ')); try{ console.log('  CODE@lr-32',Buffer.from(m.peekQuiet(m.regs[30]-32n,64)).toString('hex')); }catch(x){}
            const strs=[]; try{ const base=(m.regs[29]&~0xfffn)-0x40000n; const b=Buffer.from(m.peekQuiet(base,0x44000)).toString('latin1'); for(const mm of b.matchAll(/[\x20-\x7e]{14,400}/g)) if(/Terminating|NSInternal|reason|exception|assert|failed|Assertion|\*\*\*/i.test(mm[0])) strs.push(mm[0]); }catch(x){} console.log('  STRS',JSON.stringify(strs.slice(0,20)));
            console.log('  REGS',[0,1,2,3,4,5,6,7,8,9,19,20,21,22].map(i=>'x'+i+'='+hx(m.regs[i])).join(' ')); }
          console.log('ic',m.icount,'asid',a,'SYS',nr,'x0',hx(m.regs[0]),'x1',hx(m.regs[1]),'x2',hx(m.regs[2]),'lr',hx(m.regs[30]),'proc',nm,'path',cs(m.regs[0])||'','path1',cs(m.regs[1])||'','argv',(()=>{try{const av=m.regs[3];const o=[];for(let i=0;i<4;i++){const q=m.peekQuiet(av+BigInt(8*i),8);let v=0n;for(let k=7;k>=0;k--)v=(v<<8n)|BigInt(q[k]);if(!v)break;o.push(cs(v)||'?');}return JSON.stringify(o)}catch(x){return '?'}})()); } }
      if(ec!==0x15){ const k=a+':'+ec.toString(16); cnt.set(k,(cnt.get(k)||0)+1);
        const rec='ic '+m.icount+' asid '+a+' EC '+ec.toString(16)+' esr '+esr.toString(16)+' far '+m.sysregs.get('3,0,6,0,0').toString(16)+' elr '+(m.sysregs.get('3,0,4,0,1')||0n).toString(16);
        let extra=''; if(ec!==0x24&&ec!==0x20){ const elr=m.sysregs.get('3,0,4,0,1')||0n; const iw=rb(elr,4); extra=' insn '+(iw?Buffer.from(iw).readUInt32LE(0).toString(16):'?')+' lr '+hx(m.regs[30])+' x0 '+hx(m.regs[0]);
          let nm='?'; try{ const sp=m.regs[29]; const parts=[]; for(let o=0n;o<0x80000n;o+=0x1000n){ let pg; try{ pg=Buffer.from(m.peekQuiet((sp&~0xfffn)+o,0x1000)); }catch(x){ break; } parts.push(pg);} const t=Buffer.concat(parts).toString('latin1'); const mm=[...t.matchAll(/\/(?:usr|System|Applications|bin|sbin|private|var)\/[\x21-\x7e]{3,120}/g)]; if(mm.length) nm=(t.match(/executable_path=([\x21-\x7e]+)/)||mm.slice(-1).map(x=>[0,x[0]]))[1]; }catch(x){} extra+=' proc '+nm; }
        if(ec===0x24||ec===0x20){ const l=last.get(a)||[]; l.push(rec); if(l.length>4)l.shift(); last.set(a,l);} else console.log(rec+extra); } }
    else if(process.env.MG){ const rd8=a=>{try{const q=m.peekQuiet(a,8);let v=0n;for(let k=7;k>=0;k--)v=(v<<8n)|BigInt(q[k]);return v;}catch(x){return 0n;}};
      const nmOf=()=>{ try{ const parts=[]; for(let o=0n;o<0x80000n;o+=0x1000n){ try{ parts.push(Buffer.from(m.peekQuiet((m.regs[29]&~0xfffn)+o,0x1000))); }catch(x){ break; } } const t=Buffer.concat(parts).toString('latin1'); const q=t.match(/executable_path=([\x21-\x7e]+)/); return q?q[1]:'?'; }catch(x){return '?';} };
      const nm=nmOf(); if(nm.includes(process.env.MG)){ const ao=X(Number(process.env.ARG||0)); const k=cs(rd8(ao+16n))||cs(ao+16n)||cs(ao+24n)||'?'; const lr=X(30), asid=m.sysregs.get('3,0,2,0,0'), a1=X(1), a0=X(0);
        if(process.env.NORET){ console.log('ic',m.icount,'ENTRY key',JSON.stringify(k),'lr',hx(lr),'x1',hx(a1)); } else {
        e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1);   // step past the entry bp
        e.krnl_set_bp(lr); let g=0; while(g++<50){ m.run(100000); if(e.krnl_bp_hit()&&m.sysregs.get('3,0,2,0,0')===asid) break; }
        const ret=X(0); let desc=''; const isa=rd8(ret); desc='obj '+hx(ret)+' w0..: '+Buffer.from(rb(ret,48)||[]).toString('hex'); console.log('ic',m.icount,'MG key',JSON.stringify(k),'->',hx(ret),desc.slice(0,60),'| x0in',hx(a0),'x1in',hx(a1),'*x1',Buffer.from(rb(a1,16)||[]).toString('hex'),'*x0',Buffer.from(rb(a0,16)||[]).toString('hex'),'s0',(()=>{try{const b=Buffer.alloc(4);b.writeUInt32LE(Number(m.getV(0)&0xffffffffn));return b.readFloatLE(0);}catch(x){return '?';}})()); } } }
    else if(process.env.NSEX){ const rd8=a=>{try{const q=m.peekQuiet(a,8);let v=0n;for(let k=7;k>=0;k--)v=(v<<8n)|BigInt(q[k]);return v;}catch(x){return 0n;}};
      const str=o=>{ if(!o) return '0'; const out=[]; for(const off of [0n,16n]){ const pp=rd8(o+off); if(off===16n&&pp>0x100000000n&&pp<0x400000000n){ const b=rb(pp,160); if(b){ let t='';for(const c of b){if(!c)break;t+=(c>=32&&c<127)?String.fromCharCode(c):'.';} if(t.length>2) out.push('p:'+t); } } }
        const raw=rb(o+16n,0x90); if(raw) out.push('i:'+Buffer.from(raw).toString('latin1').replace(/[^\x20-\x7e]/g,'.')); return out.join(' | '); };
      let nm='?'; try{ const parts=[]; for(let o=0n;o<0x80000n;o+=0x1000n){ try{ parts.push(Buffer.from(m.peekQuiet((m.regs[29]&~0xfffn)+o,0x1000))); }catch(x){ break; } } const t=Buffer.concat(parts).toString('latin1'); const q=t.match(/executable_path=([\x21-\x7e]+)/); if(q) nm=q[1]; }catch(x){}
      const ex=X(0); console.log('ic',m.icount,'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16),'proc',nm,'ex',hx(ex),'name',str(rd8(ex+8n)),'reason',str(rd8(ex+16n)),'lr',hx(X(30))); }
    else { const r=[]; for(let i=0;i<6;i++){const v=X(i);const s=cs(v);r.push(hx(v)+(s?'="'+s+'"':''));} console.log('ic',m.icount,'asid',(m.sysregs.get('3,0,2,0,0')>>48n).toString(16),'x0-5',r.join(' '),'lr',hx(X(30)), process.env.REGS?process.env.REGS.split(',').map(i=>'x'+i+'='+hx(X(Number(i)))).join(' '):''); }
    e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
flushU();
if(mode==='exc'){ console.log('counts asid:EC',[...cnt].map(x=>x.join('=')).join(' ')); for(const [a,l] of last) console.log('last aborts asid',a,'\n  '+l.join('\n  ')); }
console.log('end',m.icount);
