// gfx_apcalls.cjs <snap> [nSteps]: after the AP's Nth read of the I2A pop register, single-step the AP and print the distinct kext-range PCs (0x92xxxxx-0x99xxxxx) with the first-time order,
// to see which kext functions run on a firmware message.
process.env.CORE='wasm';process.env.GFX_MBOX='1';process.env.GFX_IRQ='1';process.env.GFX_IRQ_MAX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));m.restore(S.load(process.argv[2]).snap);
const asc=m.dev.gfx,r=asc.read.bind(asc);let n=0,arm=false;const want=Number(process.env.NTH||2);
asc.read=(o,sz)=>{const v=r(o,sz);if(Number(o)===0x8838&&++n===want)arm=true;return v;};
const T=m.icount+4e8;while(m.icount<T&&!arm)m.run(1000);
const N=Number(process.argv[3]||200000);const seen=new Set(),order=[];let last=0n;
for(let i=0;i<N;i++){m.run(1);const pc=m.pc;if(pc>=0xfffffff0091d0000n&&pc<0xfffffff009a00000n){const f=pc&~0xfffn;const key=pc.toString(16);if(!seen.has(key)&&(pc-last>16n||pc<last)){seen.add(key);order.push(key);}last=pc;}}
console.log(order.slice(0,400).join(' '));
