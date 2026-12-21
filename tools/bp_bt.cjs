// bp_bt.cjs <snap> <pcHex> <maxIc>: stop at pc, print x0..x7, lr and the x29 frame-chain backtrace (PAC bits stripped).
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(true);
m.addBreakpoint(BigInt('0x' + process.argv[3]));
while (m.status === 'ready' && m.icount < Number(process.argv[4])) m.run(Number(process.env.SLICE || 8e6));
console.log('ic', m.icount, 'pc', m.pc.toString(16), m.status);
const strip = v => v | 0xFFFFFF8000000000n;
let o = ''; for (let i = 0; i < 8; i++) o += `x${i}=${m.regs[i].toString(16)} `; console.log(o, 'lr', strip(m.regs[30]).toString(16));
let fp = m.regs[29];
for (let i = 0; i < 40 && fp; i++) { const nfp = m.readMem(fp, 8), lr = m.readMem(fp + 8n, 8); console.log(' #' + i, strip(lr).toString(16)); fp = nfp; }
