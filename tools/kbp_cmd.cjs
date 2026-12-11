// kbp_cmd.cjs <snap> <cmd> <budgetIc> <pcHex>: restore a krnl11# snapshot, type <cmd>, run; report every hit of kernel pc <pcHex> (x0..x3, icount).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'); const [file,cmd,budget,pc]=process.argv.slice(2);
let u=''; const m=S.machine(c=>u+=String.fromCharCode(c)); m.restore(S.load(file).snap); const e=m.exports;
const hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16); m.queueUartRx(cmd+'\n'); const end=m.icount+Number(budget); let n=0;
while(m.icount<end){ e.krnl_set_bp(BigInt('0x'+pc)); m.run(500000); if(e.krnl_bp_hit()){ n++; if(n<=Number(process.env.MAXHITS||10)) console.log('hit ic',m.icount,'x0',hx(e.krnl_get_x(0)),'x1',hx(e.krnl_get_x(1)),'x2',hx(e.krnl_get_x(2)),'x3',hx(e.krnl_get_x(3)),'lr',hx(m.regs[30]),'bt',(()=>{let fp=m.regs[29],ch=[];for(let j=0;j<8&&fp;j++){try{const q=m.peekQuiet(fp,16);let nf=0n,lr=0n;for(let k=7;k>=0;k--){nf=(nf<<8n)|BigInt(q[k]);lr=(lr<<8n)|BigInt(q[8+k]);}ch.push(hx(lr&0xffffffffffffn|0xffff000000000000n));if(nf<=fp)break;fp=nf;}catch(x){break}}return ch.join(' ')})()); e.krnl_set_bp(0n); e.krnl_set_status(0); m.run(1); } }
console.log('hits',n); console.log(u.split('\n').filter(l=>/fb:|IOMFB|CLCD/.test(l)).join('\n'));
