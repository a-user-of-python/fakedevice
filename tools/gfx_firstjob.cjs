// gfx_firstjob.cjs <snap> <budgetIc> <outSnapPrefix> [lead=8e6]: restore a (no-shortcut, no-vsync) boot snapshot, run in 8e6 slices until the firmware has
// consumed the first TA/3D command (g.draw sees taJobs/jobs change), and save a snapshot of the slice before it (<prefix>.pre.snap) and right after (<prefix>.post.snap).
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,budget,prefix]=process.argv.slice(2);
const u=[]; const m=S.machine(c=>u.push(c)); m.restore(S.load(file).snap); const g=m.dev.gfxCpu; const end=m.icount+Number(budget);
let prev=null;
while(m.icount<end){ const pre=m.snapshot(); const before=g.draw.taJobs+g.draw.jobs; m.run(8e6);
  if(g.draw.taJobs+g.draw.jobs>before){ console.log('first job seen by ic',m.icount,'ta',g.draw.taJobs,'frag',g.draw.jobs); S.save(m,prefix+'.post.snap',''); require('fs').writeFileSync('/dev/null',''); m.restore(pre); S.save(m,prefix+'.pre.snap',''); console.log('saved pre at ic',m.icount); process.exit(0); } }
console.log('no job through',m.icount);
