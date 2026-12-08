// el0_faults_w.cjs <uartMarker> <maxSteps>: fresh boot until the console contains uartMarker, then single-step and
// log every exception taken from EL0 other than svc (pc, ESR_EL1 EC/ISS, FAR_EL1, lr, sp) until "panic(" appears.
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const marker = process.argv[2], N = Number(process.argv[3]);
while (!uart.includes(marker) && m.status === 'ready' && m.icount < 3e9) m.run(1e6);
console.log('marker at ic', m.icount);
const u32 = a => { const b = m.peekQuiet(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
const out = [];
for (let i = 0; i < N && !uart.includes('panic('); i++) {
  const el = m.curEl, pc = m.pc, insn = el === 0 ? u32(pc) : 0, lr = m.regs[30], sp = m.sp;
  m.run(1);
  if (el === 0 && m.curEl === 1 && insn !== 0xD4001001) {
    const esr = m.sysregs.get('3,0,5,2,0') || 0n, far = m.sysregs.get('3,0,6,0,0') || 0n, ec = Number(esr >> 26n) & 0x3f;
    if (ec !== 0) out.push(`ic ${m.icount} pc ${pc.toString(16)} insn ${insn.toString(16)} EC ${ec.toString(16)} ISS ${(esr & 0x1FFFFFFn).toString(16)} FAR ${far.toString(16)} lr ${lr.toString(16)} sp ${sp.toString(16)}`);
  }
}
console.log(out.slice(-40).join('\n'));
console.log('end ic', m.icount, 'faults', out.length);
