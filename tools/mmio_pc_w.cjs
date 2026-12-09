// mmio_pc_w.cjs <toIc> <devKey>: fresh boot; log PC (and LR) of every access to a logged MMIO window.
const S = require('../build/snap.cjs');
let uart = ''; const m = S.machine(c => { uart += String.fromCharCode(c); });
const to = Number(process.argv[2]), key = process.argv[3] || 'dart-sep#0';
const d = m.dev[key], ow = d.write.bind(d), orr = d.read.bind(d);
d.write = (o, v, s) => { console.log('w', Number(o).toString(16), BigInt(v).toString(16), 'pc', m.pc.toString(16), 'lr', BigInt.asUintN(64, BigInt(m.getReg ? m.getReg(30) : m.exports.krnl_get_x(30))).toString(16)); ow(o, v, s); };
d.read = (o, s) => { const v = orr(o, s); console.log('r', Number(o).toString(16), BigInt(v).toString(16), 'pc', m.pc.toString(16), 'lr', BigInt.asUintN(64, BigInt(m.getReg ? m.getReg(30) : m.exports.krnl_get_x(30))).toString(16)); return v; };
while (m.icount < to && m.status === 'ready' && !uart.includes('sks timeout strike 1')) m.run(2e6);
