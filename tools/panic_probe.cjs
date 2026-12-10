// panic_probe.cjs: boot (BUTTONS=1|0, GFX_MBOX=1, MAXIC, SL slice) to a panic or the shell; prints panic text, idleSkip, pending devices, pmp log.
// Needs OVERLAY=rootfs/volumes-kb.overlay EXTRA_TC=shell/out/krnl11.tc.
process.env.CORE='wasm';process.env.BUTTONS=process.env.BUTTONS??'1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const SL=Number(process.env.SL||5e6);
while(m.icount<Number(process.env.MAXIC||3e9)&&!/panic\(/.test(u.slice(-4000))&&(m.status==='ready'||m.status==='wfi')){m.run(SL);if(u.includes('krnl11#'))break;}
console.log('ic',m.icount,'idleSkip',m.idleSkip,'status',m.status);
const i=u.lastIndexOf('panic(');console.log(i>=0?u.slice(i,i+500):'no panic; shell '+u.includes('krnl11#'));
for(const [k,d] of Object.entries(m.dev||{}))if(d&&typeof d.pending==='function')console.log('dev',k,'pending',d.pending());
const g=m.dev.gfxCpu;console.log('gfx',g&&g.status,g&&g.icount,'started',g&&g.started);
const p=m.dev.pmp;require('fs').writeFileSync('runs/pmp.'+process.env.BUTTONS+'.json',JSON.stringify((p.log||[]).filter(e=>e[0]==='a2i'||e[0]==='i2a'||e[0]==='i2a-later').map(e=>e.map(String))));
