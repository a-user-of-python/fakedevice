// disp_irq_probe.cjs <snap> <from>: at <from> raise each disp0 interrupt (ADT 'interrupts') one at a time for a short slice and log which display/DART
// registers the kernel reads or writes in response (finds the status/ack registers of the IOMFB interrupt handlers).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
while(m.icount<Number(from)) m.run(5e6);
const aic=m.dev.aic; let cur=null, out=[]; const bt={};
for(const nm of ['disp0#0','disp0#1','disp0#2','disp0#3','disp0#4','disp0#5','dart-disp0#0','dart-disp0#1','dapf-disp0#0']){ const d=m.dev[nm]; if(!d) continue; const rd=d.read.bind(d), wr=d.write.bind(d);
  d.read=(o,s)=>{ const v=rd(o,s); if(cur!==null){ out.push(`  r ${nm} ${Number(o).toString(16)} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`); if(!bt[cur]){ let fp=m.regs[29],ch=[m.regs[30]]; for(let j=0;j<8&&fp;j++){ try{ const q=m.peekQuiet(fp,16); let nf=0n,lr=0n; for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);} ch.push(lr); if(nf<=fp)break; fp=nf; }catch(x){break} } bt[cur]=ch.map(x=>(x&0xffffffffffffn|0xffff000000000000n).toString(16)).join(' '); } } return v; };
  d.write=(o,v,s)=>{ if(cur!==null) out.push(`  w ${nm} ${Number(o).toString(16)} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`); return wr(o,v,s); }; }
const irqs=(process.env.IRQS||'317,323,314,315,316,318,313,324,325').split(',').map(Number);
for(const irq of irqs){ cur=irq; out=[]; aic.raise(irq,1); m.run(400000); aic.raise(irq,0); m.run(400000); console.log('irq',irq,'accesses',out.length); { const c=[]; for(const l of out){ const k=l.replace(/ pc .*/,''); if(c.length&&c[c.length-1][0]===k) c[c.length-1][1]++; else c.push([k,1,l.replace(/.* pc /,'')]); } console.log(c.slice(0,25).map(x=>x[0]+(x[1]>1?' x'+x[1]:'')+' pc '+x[2]).join('\n')); } cur=null; console.log(' bt',bt[irq]); m.run(1e6); }
console.log('status',m.status);
