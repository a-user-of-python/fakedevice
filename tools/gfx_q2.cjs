process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);
const hex=v=>'0x'+BigInt(v).toString(16);const P=0x80cfb4000n;
for(const at of process.env.ATS.split(',').map(Number)){while(m.icount<at*1e6)m.run(1e6);
 let h='';for(let k=0n;k<0x20n;k+=4n)h+=hex(m.readPhys(P+0x80n+k,4))+' ';
 console.log('ic',m.icount,'hdr',h);
 for(let i=0n;i<4n;i++){let r='';for(let k=0n;k<20n;k+=4n)r+=hex(m.readPhys(P+0xc0n+i*20n+k,4))+' ';console.log(' e'+i,r);}}
