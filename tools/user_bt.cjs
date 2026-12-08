// user_bt.cjs <snap> <vaHex> <len>: resume until an EL0 pc lands in [va, va+len), then print the user frame chain
// (x29 walk) and, for each frame, the 64 bytes of strings near the return address' image (best effort).
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(false);
const va = BigInt('0x' + process.argv[3]), len = BigInt(process.argv[4]);
let n = 0; while (!(m.pc >= va && m.pc < va + len) && n++ < 3e7) m.run(1);
console.log('pc', m.pc.toString(16), 'ic', m.icount, 'x0', m.regs[0].toString(16), 'lr', m.regs[30].toString(16));
const strip = v => v & 0x0000007FFFFFFFFFn;
let fp = m.regs[29];
for (let i = 0; i < 24 && fp; i++) { let nfp, lr; try { nfp = m.readMem(fp, 8); lr = m.readMem(fp + 8n, 8); } catch (e) { break; } console.log(' #' + i, strip(lr).toString(16)); fp = nfp; }
