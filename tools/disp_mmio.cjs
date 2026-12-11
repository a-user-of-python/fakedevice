// disp_mmio.cjs <snap> <from> <end> [window=disp0#0]: from <from> log every guest access to the display register window(s) (offset, size, value, kernel pc);
// consecutive repeats are collapsed. Finds the IOMFB interrupt/status registers a driver polls and what it writes.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,from,end,win]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
while(m.icount<Number(from)) m.run(5e6);
const names=(win||'disp0#0').split(','); const out=[]; let last='';
for(const nm of names){ const d=m.dev[nm]; if(!d){ console.log('no window',nm); continue; }
  const rd=d.read.bind(d), wr=d.write.bind(d);
  d.read=(o,s)=>{ const v=rd(o,s); const k=nm+' r '+Number(o).toString(16)+' '+s; if(k!==last){ out.push(`ic ${m.icount} ${nm} r ${Number(o).toString(16)} s${s} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`); last=k; } return v; };
  d.write=(o,v,s)=>{ out.push(`ic ${m.icount} ${nm} w ${Number(o).toString(16)} s${s} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`); last=''; return wr(o,v,s); }; }
while(m.icount<Number(end)) m.run(1e6);
const cnt=new Map(); for(const l of out){ const mm=l.match(/(disp0#\d|dart-disp0#\d|dapf-disp0#\d) (r|w) ([0-9a-f]+)/); if(mm){ const k=mm[1]+' '+mm[2]+' '+mm[3]; cnt.set(k,(cnt.get(k)||0)+1); } }
if(process.env.SUMMARY){ console.log([...cnt].sort((a,b)=>b[1]-a[1]).slice(0,80).map(x=>x[0]+' x'+x[1]).join('\n')); process.exit(0); }
console.log(out.length,'accesses'); console.log(out.slice(0,Number(process.env.N||300)).join('\n'));
