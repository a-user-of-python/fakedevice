// gfx_precommit.cjs <shell.snap> <out.snap>: restore the shell snapshot, run `gputest clear`, save a snapshot just when the UART shows "gt: commit".
process.env.CORE='wasm';process.env.GFX_MBOX=process.env.GFX_MBOX??'1';
const S=require('../build/snap.cjs');let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
m.queueUartRx('gputest clear\n');const t0=Date.now();
while(m.icount<2e10&&!u.includes('gt: commit')&&!/panic\(/.test(u.slice(-3000)))m.run(1e6);
console.log('ic',m.icount,'s',(Date.now()-t0)/1e3);console.log(u.slice(-600));
if(u.includes('gt: commit')){S.save(m,process.argv[3],u);console.log('saved');}
