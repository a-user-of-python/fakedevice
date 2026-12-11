// gfx_pollpa.cjs <snap> <paHex> <len> <everyInsns> <runInsns>: poll a PA range every N AP instructions and report changes (ic, AP pc, new qwords). env STEP=1 uses slices of `every`.
process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const P=BigInt(process.argv[3]),L=Number(process.argv[4]),E=Number(process.argv[5]),R=Number(process.argv[6]);
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const rd=()=>{const a=[];for(let k=0;k<L;k+=8)a.push(m.readPhys(P+BigInt(k),8));return a;};
let prev=rd();const T=m.icount+R;let n=0;
while(m.icount<T){m.run(E);const cur=rd();const d=[];for(let i=0;i<cur.length;i++)if(cur[i]!==prev[i])d.push('+'+(i*8).toString(16)+'='+hx(prev[i])+'>'+hx(cur[i]));
 if(d.length&&n++<Number(process.env.MAX||60)){let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),out=[hx(m.pc),hx(e.krnl_get_x(30))];
  console.log('ic',m.icount,'el',m.curEl,'pc',hx(m.pc),'lr',hx(e.krnl_get_x(30)),d.slice(0,10).join(' '));}
 prev=cur;}
console.log('end',m.icount);
