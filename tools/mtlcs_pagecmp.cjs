// mtlcs_pagecmp.cjs <snap> <icFrom> <asidHex> <vaHex> <lenHex> [dscOffsetDelta=0x180000000]: restore, run to the first EL0 sync exception of that ASID after icFrom,
// then compare guest memory [va, va+len) (read in that ASID's address space) with the same range of rootfs/dsc/dsc (va - 0x180000000 = file offset).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const fs=require('fs'); const S=require('../build/snap.cjs'); const [file,from,as,va,len]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const V=m.sysregs.get('3,0,12,0,0')+0x400n; const A=BigInt('0x'+as);
while(true){ e.krnl_set_bp(V); m.run(200000); if(e.krnl_bp_hit()&&m.icount>=Number(from)&&(m.sysregs.get('3,0,2,0,0')>>48n)===A) break; e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); }
console.log('at ic',m.icount);
const base=BigInt('0x'+va), L=Number('0x'+len); const fd=fs.openSync('rootfs/dsc/dsc','r');
let bad=[]; for(let o=0;o<L;o+=0x1000){ let g; try{g=Buffer.from(m.peekQuiet(base+BigInt(o),0x1000));}catch(x){bad.push([o,'unmapped']);continue;} const f=Buffer.alloc(0x1000); fs.readSync(fd,f,0,0x1000,Number(base+BigInt(o)-0x180000000n)); 
  if(!g.equals(f)){ let n=0,first=-1,last=-1; for(let i=0;i<0x1000;i++) if(g[i]!==f[i]){n++; if(first<0)first=i; last=i;} bad.push([o,'diff bytes',n,'first',first,'last',last, 'va',(base+BigInt(o)).toString(16), 'guest', g.slice(first,first+16).toString('hex'), 'file', f.slice(first,first+16).toString('hex')]); } }
console.log('pages',L/0x1000,'mismatching',bad.length); for(const b of bad.slice(0,40)) console.log(b.join(' '));
