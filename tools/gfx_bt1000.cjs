// gfx_bt1000.cjs <snap> [runIc]: firmware backtrace (fp chain through fw memory) at each write to sgx-id+0x1000 (GPU power-state request). Needs GFX_MBOX=1.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const g=m.dev.gfxCpu,hw=g.hw;const hex=v=>'0x'+BigInt.asUintN(64,BigInt(v)).toString(16);
const e=m.exports;const rdfw=a=>{const pa=g.fw.base+(a-g.fw.vbase);return m.readPhys(pa,8)};
const sid=hw.blocks.find(b=>b.name==='sgx-id');const w0=sid.write.bind(sid);let n=0;
sid.write=(o,v,sz)=>{if(Number(o)===0x1000&&n<6){n++;let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),bt=[hex(e.krnl_get_x(30))];for(let i=0;i<12&&fp>=0xffffff8000000000n;i++){try{const lr=rdfw(fp+8n),nx=rdfw(fp);bt.push(hex(lr));fp=nx;}catch(x){break;}}console.log('write 1000',hex(v),'bt',bt.join(' '));}return w0(o,v,sz);};
const T=m.icount+Number(process.argv[3]||3e7);while(m.icount<T)m.run(6e6);
