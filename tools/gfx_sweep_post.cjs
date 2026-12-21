// gfx_sweep_post.cjs [bits] [masks]: from a snapshot where the firmware idles with jobs held (env SNAP, e.g. one saved by gfx_postinj.cjs), post each sgx status bit x sub-status mask and report which fw functions run.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const L=S.load(''+(process.env.SNAP||'/tmp/postinj.snap')+'');
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const W=new Set(['c698','1acdc','1b008','1df3c','8100','dd70','162d4'].map(s=>BigInt('0x'+s)|0xffffff8000000000n));
const bits=(process.argv[2]||'2,10,11,17').split(',').map(Number);
const masks=process.argv[3]?process.argv[3].split(',').map(s=>BigInt(s)):[...Array(32).keys()].map(k=>1n<<BigInt(k)).concat([0xffffffffn]);
for(const b of bits)for(const mk of masks){
  m.restore(S.load(''+(process.env.SNAP||'/tmp/postinj.snap')+'').snap);
  const g=m.dev.gfxCpu,hw=g.hw;hw.setIrqModel(true);hw.postStatus(b,mk);
  const pcs=new Set(),hit=[];let nm=g.trace.mmio.length,st='ready',n=0;
  for(;n<200000;n++){st=m.runCoproc(1,c=>{const p=BigInt.asUintN(64,BigInt(c.pc));pcs.add(Number(p&0xfffffn));if(W.has(p))hit.push(hx(p).slice(-5));});if(st==='wfi'&&n>20)break;if(st!=='ready'&&st!=='wfi')break;}
  const w=[];for(let i=nm;i<g.trace.mmio.length;i++){const e=g.trace.mmio[i];if(e[0]==='w')w.push(hx(e[1]).slice(-6)+'='+hx(e[3]));}
  console.log('bit',b,'mask',mk.toString(16),'n',n,st,'pcs',pcs.size,'hit',[...new Set(hit)].join(','),'w',w.filter(x=>!/^010a|^010ad|^010a[0-9a-f]0/.test(x)).slice(0,6).join(' '));
}
