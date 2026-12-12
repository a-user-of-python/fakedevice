// agx_status_test.cjs (r129): register semantics of the GPU interrupt status banks in build/agx_hw.js, no firmware or Apple files needed.
// Checks: post() raises the firmware's interrupt 0 (ASC event (1<<16)|0 = fw irq id 0x10000, handler fw 0x28808); +0x10a08 shows the bit;
// the sub-status register holds the mask; write-1-to-clear on +0x10a10 and on sub-status+8 drops them; bit 35 (power-up) is unchanged.
'use strict';
process.env.GFX_IRQ = '1';
const { attachAgxHw, SUB_STATUS } = require('../build/agx_hw.js');
let line = false, fails = 0;
const m = { coproc: { devices: [] }, setCoprocIrq(v) { line = !!v; } };
const hw = attachAgxHw(m, {});
const [asc, , sgx, sgxId] = hw.blocks;
const ok = (c, what) => { console.log((c ? 'PASS ' : 'FAIL ') + what); if (!c) fails++; };
asc.wr(0xa80, 1n);                                   // firmware unmasks its source 0 (MASK_CLR word 0 bit 0)
ok(!line && sgx.read(0x10a08, 8) === 0n, 'idle: no status, IRQ line low');
hw.postStatus(17, 0x2n);
ok(line, 'post(17, 0x2) raises the coprocessor IRQ line');
ok(sgx.read(0x10a08, 8) === (1n << 17n), 'status +0x10a08 = bit 17');
ok(sgx.read(SUB_STATUS[17], 4) === 0x2n, 'sub-status +0x10ac8 = 0x2');
ok(asc.read(0x81c, 4) === 0x10000n, 'ASC event register reports type 1 source 0 (fw irq id 0x10000)');
sgx.write(SUB_STATUS[17] + 8, 0x2n, 4);              // firmware acknowledges the sub-status (fw 0x2d564: str [x8,#0xc0])
ok(sgx.read(SUB_STATUS[17], 4) === 0n, 'write-1-to-clear on +0x10ad0 clears the sub-status');
sgx.write(0x10a10, 1n << 17n, 8);                    // firmware acknowledges the main status (fw 0x2d55c)
ok(sgx.read(0x10a08, 8) === 0n, 'write-1-to-clear on +0x10a10 clears status bit 17');
asc.wr(0xa80, 1n);                                   // firmware re-enables source 0 after its handler
ok(!line, 'IRQ line low again after the acknowledge');
sgxId.write(0x1401c, 1n, 4);                         // power-up request (r123 path) still gives bit 35
ok(sgx.read(0x10a08, 8) === (1n << 35n), 'bit 35 power-up path unchanged');
hw.postStatus(2, 0x1n); sgx.write(0x10a10, 1n << 2n, 8);
ok(sgx.read(0x10a08, 8) === (1n << 35n) && sgx.read(SUB_STATUS[2], 4) === 0x1n, 'clearing bit 2 keeps bit 35 and leaves the bit-2 sub-status until its own acknowledge');
let threw = false; try { hw.postStatus(9, 1n); } catch (e) { threw = true; } ok(threw, 'post with a sub-mask on a bit without a sub-status register throws');
console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
