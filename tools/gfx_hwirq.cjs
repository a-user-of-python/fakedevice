process.env.CORE='wasm';process.env.GFX_MBOX='1';
const S=require('../../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));const s=S.load(process.argv[2]);m.restore(s.snap);u=s.uart;
const g=m.dev.gfxCpu,hw=g.hw,mb=g.mbox;const hex=v=>'0x'+BigInt(v).toString(16);
const asc=hw.blocks.find(b=>b.name==='gfx-asc');const which=(process.env.IRQS||'').split(',').filter(x=>x!=='').map(Number);const seenk=new Set();
const hwq=[];const log=[];let rec=true;
const rd=asc.rd.bind(asc),wr=asc.wr.bind(asc);
asc.wr=(off,v)=>{const was=asc.mask[0];wr(off,v);if(off===0x80*0+0xa80){const nm=asc.mask[0];const cleared=was&~nm;for(const k of which)if((cleared>>BigInt(k))&1n){hwq.push(k);log.push('QUEUE irq '+k+' at ic '+m.icount);m.setCoprocIrq(true);}}};
const rd2=asc.rd;
const sgx=hw.blocks.find(b=>b.name==='sgx');const BIT=process.env.BIT;let armed=false;
if(BIT){const sr=sgx.rd.bind(sgx);sgx.rd=(off,sz)=>{if(off===0x10a08&&armed){armed=false;log.push('INJECT 10a08 bit '+BIT);return 1n<<BigInt(BIT);}return sr(off,sz);};}
asc.rd=(off,sz)=>{if(off===0x81c&&hwq.length){const k=hwq.shift();log.push('DELIVER irq '+k);armed=true;if(!hwq.length)m.setCoprocIrq(false);return (1n<<16n)|BigInt(k);}return rd2(off,sz);};
for(const b of hw.blocks){const r=b.read.bind(b),w=b.write.bind(b);b.read=(o,sz)=>{const v=r(o,sz);if(rec&&b.name!=='gfx-asc-mbox(stand-in)')if(!seenk.has('r'+b.name+o+v)){seenk.add('r'+b.name+o+v);log.push('r '+b.name+' '+Number(o).toString(16)+' '+hex(v)+' pc '+hex(m.pc)+' lr '+hex(m.exports.krnl_get_x(30)));}return v;};b.write=(o,v,sz)=>{if(rec&&!seenk.has('w'+b.name+o+v)){seenk.add('w'+b.name+o+v);log.push('w '+b.name+' '+Number(o).toString(16)+' '+hex(v));}return w(o,v,sz);};}
const T=m.icount+Number(process.env.RUN||1e8);let i2a=mb.i2aCount;while(m.icount<T){m.run(1e4);if(log.length>3000){log.length=3000;rec=false;}}
require('fs').writeFileSync('runs/hwirq.out',log.join('\n'));console.log('fw',g.status,hex(g.pc),'i2a',mb.i2aCount-i2a,'a2i',mb.a2iCount,'log',log.length,'exc',g.trace.exc.length);
require('fs').writeFileSync('runs/hwirq.out',log.join('\n'));
console.log(mb.log.slice(-6).map(e=>e.join(' ')).join(' | '));
