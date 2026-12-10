// Small checks of build/agx_usc.js on encodings taken from Mesa's case list (build/agx/isa-cases.txt).
const { SimdGroup } = require('../build/agx_usc.js');
const prog = hexes => Buffer.from(hexes.join('') + '8800', 'hex');   // + stop
let fails = 0; const eq = (what, got, want) => { const ok = got === want; if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + ' = ' + got + (ok ? '' : ' (want ' + want + ')')); };
// iadd r3, r2.sx, u3.sx (u3 = uniform halves 6..7); then fmul r4, r11, r9 and fadd r0-free float checks
{ const g = new SimdGroup({ code: prog(['0e0d446658000000']), lanesActive: 3 });
  for (let l = 0; l < 2; l++) g.regs[l][4] = 10 + l; g.uni[6] = 5;
  g.run(); eq('r3 = r2 + u3 (lane0)', g.regs[0][6], 15); eq('lane1', g.regs[1][6], 16); eq('lane2 not live', g.regs[2][6], 0); }
{ const { fToBits, bitsToF } = require('../build/agx_usc.js'); const g = new SimdGroup({ code: prog(['1a9156222500', '3a914602198c0100']), lanesActive: 1 });
  const set = (h, f) => { const b = fToBits(f); g.regs[0][h] = b & 0xffff; g.regs[0][h + 1] = b >>> 16; };
  set(22, 1.5); set(18, 4);                       // r11 = 1.5, r9 = 4 -> fmul r4 = 6
  g.uni[16] = fToBits(2) & 0xffff; g.uni[17] = fToBits(2) >>> 16; g.uni[12] = fToBits(0.5) & 0xffff; g.uni[13] = fToBits(0.5) >>> 16;
  set(6, 3);                                      // r3 = 3 ; ffma r4 = r3*u8 + u6 = 3*2+0.5
  g.run(); eq('ffma r4 = 6.5', bitsToF(g.regs[0][8] | (g.regs[0][9] << 16)), 6.5); }
{ const g = new SimdGroup({ code: prog(['0e014aa6e4000000']), lanesActive: 1 }); g.regs[0][10] = 7; g.run(); eq('r5+r5<<1 = 21', g.regs[0][0] | (g.regs[0][1] << 16), 21); }
console.log(fails ? fails + ' failures' : 'all ok'); process.exit(fails ? 1 : 0);
