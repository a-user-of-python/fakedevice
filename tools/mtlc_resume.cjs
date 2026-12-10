// mtlc_resume.cjs <snap> <maxic> <ckptPrefix> <every>: resume (no new command), run in 5e7 slices, print UART, snapshot every <every>.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,maxic,pre,every]=process.argv.slice(2);
let u=''; const m=S.machine(c=>{u+=String.fromCharCode(c);}); const s=S.load(file); if(process.env.FORCE_BUILD) s.snap.build=null; m.restore(s.snap); u=s.uart||''; let shown=u.length; let next=m.icount+Number(every);
while(m.icount<Number(maxic)&&(m.status==='ready'||m.status==='wfi')){ m.run(5e7);
  if(u.length>shown){ process.stdout.write('[ic '+m.icount+'] '+u.slice(shown).replace(/\r/g,'')); shown=u.length; if(!u.endsWith('\n'))console.log(''); }
  if(m.icount>=next){ S.save(m,pre+'.'+m.icount+'.snap',u); console.log('saved',m.icount); next+=Number(every);} 
  if(/panic\(/.test(u.slice(-2000))){console.log('PANIC');break;} }
console.log('end',m.status,m.icount);
