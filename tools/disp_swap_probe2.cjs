// disp_swap_probe.cjs <snap> <cmd> <budgetIc> [windows]: restore a krnl11# snapshot, type <cmd>, run <budgetIc> insns and print every guest write (and first reads of
// new offsets) to the display register windows, with kernel pc, after the command is typed. Use with `fbtest` to see an IOMFB swap's register traffic.
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,cmd,budget,win]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap);
const out=[]; let on=false; const seen=new Set();
for(const nm of (win||'disp0#0,disp0#1,disp0#2,disp0#3,disp0#4,disp0#5,dart-disp0#0,dart-disp0#1,dapf-disp0#0').split(',')){ const d=m.dev[nm]; if(!d) continue; const rd=d.read.bind(d), wr=d.write.bind(d);
  d.read=(o,s)=>{ const v=rd(o,s); const k=nm+o; if(on&&!seen.has(k)){ seen.add(k); out.push(`ic ${m.icount} ${nm} r ${Number(o).toString(16)} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`);} return v; };
  d.write=(o,v,s)=>{ if(on) out.push(`ic ${m.icount} ${nm} w ${Number(o).toString(16)} s${s} = ${BigInt(v).toString(16)} pc ${m.pc.toString(16)}`); return wr(o,v,s); }; }
on=true; m.queueUartRx(cmd+'\n'); const end=m.icount+Number(budget); while(m.icount<end) m.run(1e6);
console.log(u.split("\n").filter(l=>/IOMFB|CLCD|power/i.test(l)).slice(-15).join("\n")); console.log(out.length,'events'); console.log(out.join('\n'));
