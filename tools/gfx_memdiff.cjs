process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>'0x'+BigInt(v).toString(16);
const A=BigInt(process.env.A||"0x80cf00000"),B=BigInt(process.env.B||"0x80d100000");
function snap(){const a=new Map();for(let p=A;p<B;p+=64n){let z=false;const w=[];for(let k=0n;k<64n;k+=8n){const v=m.readPhys(p+k,8);w.push(v);if(v)z=true;}if(z)a.set(p,w);}return a;}
const a=snap();
while(m.icount<Number(process.env.AT)*1e6)m.run(1e6);
const b=snap();const ch=[];
for(const [p,w] of b){const o=a.get(p);if(!o||w.some((v,i)=>v!==o[i]))ch.push([p,w]);}
console.log('changed 64B blocks',ch.length);
let last=-1n;let n=0;
for(const [p,w] of ch){ if(n++<Number(process.env.MAX||80)) console.log(hex(p),w.map(v=>v.toString(16)).join(' '));}
