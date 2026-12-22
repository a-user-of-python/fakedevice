process.env.CORE='wasm';if(process.argv[2])process.env.KRNL_WASM=process.argv[2];
const fs=require('fs'),{createMachine}=require('../../build/wasm_machine.cjs');const N=JSON.parse(fs.readFileSync('/tmp/isa_diff/nm.json'));
const b=fs.readFileSync('/tmp/isa_diff/out.bin');const m=createMachine(()=>{},()=>{}),e=m.exports;const P=0x800000000n;
const st=new Map();let last=0;const nanish=(a,b)=>{ // same except where both sides hold a NaN of 16/32/64 bits
 const n=(v,es)=>es===64?((v>>52n)&0x7ffn)===0x7ffn&&(v&0xfffffffffffffn)!==0n:es===32?((v>>23n)&0xffn)===0xffn&&(v&0x7fffffn)!==0n:((v>>10n)&31n)===31n&&(v&0x3ffn)!==0n;
 for(const es of[64,32,16]){let ok=true;for(let i=0n;i<128n;i+=BigInt(es)){const M=(1n<<BigInt(es))-1n,x=(a>>i)&M,y=(b>>i)&M;if(x!==y&&!(n(x,es)&&n(y,es))){ok=false;break}}if(ok)return true}return false};
for(let o=0;o<b.length;){const w=b.readUInt32LE(o),ok=b.readUInt32LE(o+4);const I=o+8,O=I+768;o=O+768;const k=N[w];let s=st.get(k);if(!s)st.set(k,s={n:0,undef:0,refill:0,bad:0,nan:0,ex:null});s.n++;
 if(!ok){s.refill++;continue}
 const c=Buffer.alloc(8);c.writeUInt32LE(w,0);c.writeUInt32LE(0xd4400000,4);m.loadBytes(P,new Uint8Array(c));
 for(let i=0;i<32;i++)e.krnl_set_v(i,b.readBigInt64LE(I+i*16),b.readBigInt64LE(I+i*16+8));for(let i=0;i<31;i++)m.regs[i]=b.readBigUInt64LE(I+512+i*8);
 const nz=Number(b.readBigUInt64LE(I+760)>>28n);if(m.setNzcv)m.setNzcv(nz);else e.krnl_set_nzcv&&e.krnl_set_nzcv(nz);
 e.krnl_set_status(0);m.pc=P;m.run(1);if(m.status==='undefined'){s.undef++;s.uw=w;continue}
 let bad=null,nan=false;for(let i=0;i<32;i++){const g=m.getV(i),x=b.readBigUInt64LE(O+i*16)|(b.readBigUInt64LE(O+i*16+8)<<64n);if(g!==x){if(nanish(g,x))nan=true;else bad='v'+i+' got '+g.toString(16)+' want '+x.toString(16)}}
 for(let i=0;i<31;i++){const g=BigInt.asUintN(64,m.regs[i]),x=b.readBigUInt64LE(O+512+i*8);if(g!==x)bad='x'+i+' got '+g.toString(16)+' want '+x.toString(16)}
 {const g=Number(e.krnl_get_nzcv()),x=Number(b.readBigUInt64LE(O+760)>>28n)&15;if(g!==x&&!bad)bad='nzcv got '+g.toString(2)+' want '+x.toString(2)}   // condition flags (not compared before r168: hid the FCCMP bug)
 if(bad){s.bad++;if(!s.ex)s.ex=w.toString(16)+' '+bad}else if(nan)s.nan++}
let t={ok:0,undef:0,bad:0,ref:0,nan:0};const A=[...st];for(const[k,s]of A){if(s.refill===s.n)t.ref++;else if(s.undef)t.undef++;else if(s.bad)t.bad++;else{t.ok++;if(s.nan)t.nan++}}
console.log('forms',A.length,JSON.stringify(t));const mode=process.argv[3]||'bad';
if(mode==='bad')for(const[k,s]of A)if(s.bad)console.log(k,s.bad+'/'+s.n,s.ex);
if(mode==='undef')console.log(A.filter(x=>x[1].undef).map(([k,s])=>k+' '+s.uw.toString(16)).join('\n'));
