// proc_threads.cjs <snap> <nameRegex|pid,...>: offline look at a snapshot (nothing runs beyond the first syscall it needs to
// learn the kernel's struct offsets). Walks allproc and, for each matching process, prints every thread: the syscall it sits in
// (x16), its arguments, the kernel continuation / wait event, and the user frame chain read through the process's own page table.
const S=require('../build/snap.cjs'); const [file,want]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const K=v=>BigInt.asUintN(64,BigInt(v)), hx=v=>K(v).toString(16);
const pk=(a,n)=>{try{return m.peekQuiet(K(a),n)}catch(x){return null}};
const q=(b,o)=>{let v=0n;for(let j=7;j>=0;j--)v=(v<<8n)|BigInt(b[o+j]);return v};
const w=(b,o)=>(b[o]|b[o+1]<<8|b[o+2]<<16|b[o+3]<<24)>>>0;
const kp=v=>v|0xffffff8000000000n;                       // drop a pointer's signature (39-bit kernel VAs)
const isK=v=>{const h=kp(v)>>32n; return h>=0xffffffe0n&&(v>>39n)!==0n&&(v&7n)===0n;};
const str=(b,o)=>{let t='';for(let i=o;i<b.length&&b[i];i++){if(b[i]<32||b[i]>126)return null;t+=String.fromCharCode(b[i]);}return t};
// 1. thread -> task -> proc offsets, from whichever thread makes the next syscall
const V=m.sysregs.get('3,0,12,0,0')+0x400n; let O=null;
// one busy process can keep every known one off the CPU: start from the running thread with this kernel's offsets
{ const thr=m.sysregs.get('3,0,13,0,4'), tb=pk(thr,0x600), t=tb&&q(tb,0x408), b=t&&isK(t)&&pk(kp(t),0x800), p=b&&q(b,0x3b0), pb=p&&isK(p)&&pk(kp(p),0x600); if(pb&&q(pb,0x10)===t&&str(pb,0x240)){ O={thr,task:0x408,bsd:0x3b0,comm:0x240,proc:kp(p),t0:kp(t)}; console.log('running: '+w(pb,0x68)+' '+str(pb,0x240)+' thread '+hx(thr)); } }
const KNOWN=/^(launchd|backboardd|SpringBoard|configd|cfprefsd|runningboardd|logd|krnl11-sh|watchdogd|powerd|securityd|notifyd|locationd)$/;
for(let tries=0;tries<4000&&!O;tries++){ e.krnl_set_bp(V); m.run(2e6); if(!e.krnl_bp_hit()) continue;
  const thr=m.sysregs.get('3,0,13,0,4'); const tb=pk(thr,0x600);
  if(tb&&Number(m.sysregs.get('3,0,5,2,0')>>26n)===0x15) sea: for(let i=0;i<0x600;i+=8){ const t=q(tb,i); if(!isK(t)) continue; const b=pk(kp(t),0x800); if(!b) continue;
    for(let j=0;j<0x800;j+=8){ const p=q(b,j); if(!isK(p)) continue; const pb=pk(kp(p),0x600); if(!pb) continue;
      for(let k=0x100;k<0x5c0;k++){ if(pb[k-1]!==0) continue; const s=str(pb,k); if(s&&KNOWN.test(s)&&q(pb,0x10)===t){ O={thr,task:i,bsd:j,comm:k,proc:kp(p),t0:kp(t)}; break sea; } } } }
  e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); }
if(!O){ console.log('no offsets found'); process.exit(1); }
console.log('ic',m.icount,'thread.task',O.task.toString(16),'task.bsd_info',O.bsd.toString(16),'proc.p_comm',O.comm.toString(16));
// 2. every process, both ways along allproc
const procs=new Map(); const add=p=>{ const b=pk(p,0x600); if(!b) return null; if(!isK(q(b,0x10))) return null; procs.set(p,{p,task:kp(q(b,0x10)),pid:w(b,0x68),comm:str(b,O.comm)}); return b; };
for(let p=O.proc;p&&!procs.has(p);){ const b=add(p); if(!b) break; p=q(b,0)?kp(q(b,0)):0n; }
{ let p=O.proc; for(let n=0;n<600;n++){ const b=pk(p,16); const pv=b&&q(b,8); if(!pv||!isK(pv)) break; p=kp(pv); if(procs.has(p)) break; if(!add(p)) break; } }
// 3. the task's thread queue and the thread's link in it
const tb0=pk(O.t0,0x200); let TQ=-1,TL=-1;
for(let i=0;i<0x200&&TQ<0;i+=8){ const p=q(tb0,i); if(!isK(p)) continue; const b=pk(kp(p),0x800); if(b&&kp(q(b,O.task))===O.t0&&isK(q(b,O.task))) TQ=i; }
const threads=task=>{ const out=[]; let t=kp(q(pk(task+BigInt(TQ),8),0)); while(t!==task+BigInt(TQ)&&out.length<200){ const b=pk(t,0x800); if(!b||kp(q(b,O.task))!==task) break; out.push(t); 
  if(TL<0) for(const pr of procs.values()){ const head=pr.task+BigInt(TQ); const f=pk(head,16); if(!f) continue; const a=kp(q(f,0)),z=kp(q(f,8)); if(a!==z) continue; const c=pk(a,0x800); if(!c) continue; for(let i=0;i<0x7f0;i+=8) if(i!==O.task&&kp(q(c,i))===head&&kp(q(c,i+8))===head){TL=i;break;} if(TL>=0)break; }
  if(TL<0) break; t=kp(q(b,TL)); } return out; };
// 4. user memory through the process's pmap
const phys=(a,n)=>Buffer.from(m.readBlock(a,n));
const rp=a=>BigInt(phys(a,8).readBigUInt64LE(0));
let MP=null; // [task.map, map.pmap, pmap.ttep]
const ttepOf=task=>{ const t=pk(task,0x80); if(!MP){ out: for(let i=0x10;i<0x60;i+=8){ const mp=q(t,i); if(!isK(mp)) continue; const mb=pk(kp(mp),0x100); if(!mb) continue; for(let j=0;j<0x100;j+=8){ const pm=q(mb,j); if(!isK(pm)) continue; const pb=pk(kp(pm),0x20); if(!pb) continue; const tte=q(pb,0),pa=q(pb,8); if(isK(tte)&&pa>=0x800000000n&&pa<0xa00000000n&&(pa&0x3fn)===0n){ const a=pk(kp(tte),64); let b; try{b=phys(pa,64);}catch(x){continue} if(a&&Buffer.from(a).equals(b)){ MP=[i,j]; break out; } } } } if(!MP) return 0n; }
  const mb=pk(kp(q(t,MP[0]))+BigInt(MP[1]),8); return mb?q(pk(kp(q(mb,0)),16),8):0n; };
const uva=(tt,va)=>{ va&=0x7fffffffffn; let d=rp(tt+((va>>36n)&7n)*8n); if((d&3n)!==3n) return null; d=rp((d&0xffffffffc000n)+((va>>25n)&0x7ffn)*8n); if((d&1n)===0n) return null; if((d&3n)===1n) return (d&0xfffffe000000n)+(va&0x1ffffffn); d=rp((d&0xffffffffc000n)+((va>>14n)&0x7ffn)*8n); if((d&3n)!==3n) return null; return (d&0xffffffffc000n)+(va&0x3fffn); };
const ur=(tt,va,n)=>{ const pa=uva(tt,va); if(pa===null) return null; try{return phys(pa,Math.min(n,0x4000-Number(va&0x3fffn)))}catch(x){return null} };
const pat=want?new RegExp(/^[\d,]+$/.test(want)?'^('+want.split(',').join('|')+')$':want):null; const byPid=want&&/^[\d,]+$/.test(want);
console.log('procs',procs.size,'task.threads',TQ.toString(16));
for(const P of [...procs.values()].sort((a,b)=>a.pid-b.pid)){ if(pat&&!pat.test(byPid?String(P.pid):P.comm)) continue;
  const ths=threads(P.task), tt=ttepOf(P.task); console.log('\n== '+P.pid+' '+P.comm+' threads '+ths.length);
  if(!tt) console.log('  (no user page table)');
  const seen=new Map();
  for(const t of ths){ const b=pk(t,0x800); let ss=null; for(let i=0;i<0x800&&!ss;i+=8){ const v=q(b,i); if(!isK(v)) continue; const c=pk(kp(v),0x118); if(c&&w(c,0)===0x15&&w(c,4)>0x40&&w(c,4)<0x120) ss=c; }
    const kt=[]; for(let i=0;i<0x200;i+=8){ const v=kp(q(b,i)); if(v>=0xfffffff007000000n&&v<0xfffffff00a000000n&&q(b,i)>>40n) kt.push(i.toString(16)+':'+hx(v)); }
    if(!ss){ console.log('  thread',hx(t),'no user state',kt.join(' ')); continue; }
    const x=i=>q(ss,8+i*8); const nr=Number(BigInt.asIntN(64,x(16)));
    const bt=[]; const strip=v=>v&0x7fffffffffn; bt.push(strip(x(32)),strip(x(30))); let fp=x(29);
    for(let i=0;i<(Number(process.env.DEPTH)||24)&&fp&&tt;i++){ const f=ur(tt,fp,16); if(!f||f.length<16) break; const nf=f.readBigUInt64LE(0); bt.push(strip(f.readBigUInt64LE(8))); if(nf<=fp) break; fp=nf; }
    const line='  x16='+nr+' x0..5='+[0,1,2,3,4,5].map(i=>hx(x(i))).join(',')+(process.env.KT?'\n     k '+kt.join(' '):'')+'\n     bt '+bt.map(hx).join(' ');
    console.log('  thread',hx(t)); console.log(line);
    if(process.env.STR){ const found=new Set(); const look=(a,n)=>{ const mb=ur(tt,a&0x7fffffffffn,n); if(mb) for(const t of mb.toString('latin1').match(/[ -~]{8,}/g)||[]) if(/\//.test(t)) found.add(t.slice(0,200)); };   // STR=1: paths at x0..x5 and on the stack
      if(tt){ for(let i=0;i<6;i++) look(x(i),256); for(let a=x(31)&~0xfffn,k=0;k<40;k++,a+=0x1000n) look(a,0x1000); } for(const t of [...found].slice(0,40)) console.log('     str',t); }
    if(nr===-31){ const mb=ur(tt,x(0),64); if(mb) console.log('     msg',mb.toString('hex').replace(/(.{8})/g,'$1 ')); } } }
