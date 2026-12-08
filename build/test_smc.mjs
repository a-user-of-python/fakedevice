// Self-modifying code: a hot loop whose body is rewritten by a store, (a) from another
// block, (b) from inside the very block being patched. emu.js and the WASM core must agree.
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');
const B = DRAM_BASE;
const movz = (rd, imm, hw = 0) => (0xD2800000 | (hw << 21) | (imm << 5) | rd) >>> 0;
const ADD_X0_1 = 0x91000400, ADD_X0_100 = 0x91019000;   // add x0, x0, #1 / #100
// x1 = address of the patched word, w2 = new word, x3 = loop count
const prog = [
  movz(3, 50),                       // 0x00 x3 = 50
  0x10000101,                        // 0x04 adr x1, +0x20 (-> 0x24: patched word)
  movz(2, ADD_X0_100 & 0xFFFF), 0xF2A00000 | ((ADD_X0_100 >>> 16) << 5) | 2,   // 0x08,0x0c w2 = ADD_X0_100
  movz(0, 0),                        // 0x10
  // loop (0x14):
  0xF100287F,                        // 0x14 cmp x3, #10
  0x54000041,                        // 0x18 b.ne +8 (skip the store)
  0xB9000022,                        // 0x1c str w2, [x1]  (patch, inside the loop's own block)
  0xD503201F,                        // 0x20 nop
  ADD_X0_1,                          // 0x24 patched word
  0xF1000463,                        // 0x28 subs x3, x3, #1
  0x54FFFF41,                        // 0x2c b.ne 0x14
  0xD4400000,                        // 0x30 hlt
];
const bytes = new Uint8Array(new Uint32Array(prog.map(w => w >>> 0)).buffer);
const js = createMachine(() => {}, () => {});
js.loadBytes(B, bytes); js.pc = B; js.run(1e6);
const w = await createWasmMachine();
w.loadBytes(B, bytes); w.pc = B; w.run(1e6);
const jx0 = js.regs[0], wx0 = w.getX(0);
console.log('emu x0', jx0, 'icount', js.icount, '| wasm x0', wx0, 'icount', w.icount);
if (jx0 !== wx0 || js.icount !== w.icount) { console.log('SMC TEST FAIL'); process.exit(1); }
console.log('SMC TEST PASS');
