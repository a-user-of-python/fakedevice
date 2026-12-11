// boot_save.cjs <out.snap> [maxic]: boot (GFX_MBOX=1, OVERLAY, EXTRA_TC in env) in 5e6 slices until the krnl11# prompt (or panic), then save a snapshot.
process.env.CORE='wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX ?? '1';
const S=require('../build/snap.cjs'); let u=''; const m=S.machine(c=>u+=String.fromCharCode(c));
const max=Number(process.argv[3]||6e9);
while(m.icount<max&&(m.status==='ready'||m.status==='wfi')){ m.run(Number(process.env.SL||6e6)); if(u.includes('krnl11#')||/panic\(/.test(u.slice(-3000))) break; }
console.log('ic',m.icount,'shell',u.includes('krnl11#'),'panic',/panic\(/.test(u));
if(u.includes('krnl11#')) { S.save(m,process.argv[2],u); console.log('saved',process.argv[2]); }
