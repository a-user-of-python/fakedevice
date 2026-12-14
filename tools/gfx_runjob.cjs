// gfx_runjob.cjs <snap> [apInsns]: restore, run with GFX_CP=1 GFX_JOB=1, print job log lines and final guest console tail.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';process.env.GFX_CP='1';process.env.GFX_JOB='1';process.env.GFX_JOBLOG='1';process.env.GFX_TIMER=process.env.GFX_TIMER||'1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const T=m.icount+Number(process.argv[3]||2e8);while(m.icount<T)m.run(1e6);
console.log('ic',m.icount);
