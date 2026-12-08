// Differential fuzzer for the MMU / TLB / exception / system-register path.
// Each case: real page tables (4K granule, 39-bit VA via TTBR0 and TTBR1, 3 levels,
// a 2 MiB block, mixed AP/UXN, invalid entries, aliased pages) placed INSIDE the data
// window — random stores can rewrite live page tables, so stale-TLB behaviour is
// exercised too. A short random instruction sequence runs at EL0 or EL1, with VBAR
// armed or not, on emu.js and the WASM core; then everything is compared: X/SP/SP_alt/
// PC/NZCV/V regs, status, EL, DAIF, SPSel, MMU state, every system register, memory.
// Usage: node wasm_mmu_diff.mjs [cases=20000] [seed=1]
import { createRequire } from 'module';
import { createWasmMachine } from './wasm_core.mjs';
const require = createRequire(import.meta.url);
const { createMachine, DRAM_BASE } = require('./emu.js');

const N = +(process.argv[2] || 20000);
let seed = BigInt(process.argv[3] || 1);
const rnd64 = () => { seed ^= seed << 13n; seed &= (1n << 64n) - 1n; seed ^= seed >> 7n; seed ^= seed << 17n; seed &= (1n << 64n) - 1n; return seed; };
const rnd = n => Number(rnd64() % BigInt(n));

const DATA = DRAM_BASE + 0x40000n, DATA_LEN = 0x10000;       // tables + data pages
const BLOCK_PA = DRAM_BASE + 0x200000n, BLOCK_LEN = 0x10000;  // first 64K of the 2 MiB block
const CODE_PA = DRAM_BASE + 0x10000n;
const VA_DATA = 0x40000000n, VA_CODE = 0x40010000n, VA_BLOCK = 0x40200000n, VA_HOLE = 0x40400000n;
const UPPER = 0xFFFFFF8000000000n;                            // TTBR1 alias of the same tree
const TCR = 25n | (25n << 16n) | (2n << 30n);                 // T0SZ=T1SZ=25, TG0=4K, TG1=4K
const VBAR = UPPER + VA_CODE + 0x800n;
const AP = () => BigInt(rnd(4)) << 6n, UXN = () => (rnd(4) === 0 ? 1n : 0n) << 54n;

function buildTables(data) {
  const put = (off, v) => { for (let i = 0; i < 8; i++) data[off + i] = Number((v >> BigInt(8 * i)) & 0xFFn); };
  for (let i = 0; i < 0x3000; i++) data[i] = 0;
  put(0x0000 + 1 * 8, (DATA + 0x1000n) | 3n);                              // L1[1] -> L2
  put(0x1000 + 0 * 8, (DATA + 0x2000n) | 3n);                              // L2[0] -> L3
  put(0x1000 + 1 * 8, BLOCK_PA | 1n | (1n << 10n) | AP() | UXN());          // L2[1] = 2 MiB block
  for (let i = 0; i < 16; i++) {                                           // L3[0..15]: data pages
    if (rnd(6) === 0) continue;                                            // invalid
    put(0x2000 + i * 8, (DATA + 0x3000n + BigInt((i % 13) * 0x1000)) | 3n | (1n << 10n) | AP() | UXN());
  }
  put(0x2000 + 16 * 8, CODE_PA | 3n | (1n << 10n) | (1n << 6n));             // L3[16]: code, EL0 rw, exec
}

const SYSK = ['3,0,2,0,0', '3,0,2,0,1', '3,0,2,0,2', '3,0,1,0,0', '3,0,4,0,0', '3,0,4,0,1', '3,0,5,2,0', '3,0,6,0,0',
  '3,0,7,4,0', '3,0,12,0,0', '3,0,13,0,4', '3,0,4,1,0', '3,0,4,2,0', '3,3,4,2,1', '3,0,4,2,2', '3,0,4,2,3', '3,3,14,0,2',
  '3,3,14,3,1', '3,3,14,3,2', '3,3,14,3,0', '3,6,15,9,1', '3,4,15,0,4', '3,0,0,0,0', '3,0,10,2,0'];
const enc = s => { const [a, b, c, d, f] = s.split(',').map(Number); return ((a & 3) << 19) | (b << 16) | (c << 12) | (d << 8) | (f << 5); };
function randInsn() {
  const r = rnd(20), rt = rnd(31);
  if (r < 7) {                                                                // integer / SIMD loads & stores
    const cls = [[0x3B000000, 0x39000000], [0x3B000000, 0x38000000], [0x3A000000, 0x28000000], [0x3F000000, 0x08000000],
      [0x3F000000, 0x3D000000], [0x3F000000, 0x3C000000], [0xBF000000, 0x0C000000], [0x3F200C00, 0x38200000]][rnd(8)];
    return ((Number(rnd64() & 0xFFFFFFFFn) & ~cls[0]) | cls[1]) >>> 0;
  }
  if (r < 10) return (0xD5300000 | enc(SYSK[rnd(SYSK.length)]) | rt) >>> 0;          // MRS
  if (r < 13) return (0xD5100000 | enc(SYSK[rnd(SYSK.length)]) | rt) >>> 0;          // MSR
  if (r === 13) return (0xD5087800 | (rnd(2) << 8) | (rnd(4) << 5) | rt) >>> 0;       // AT S1E1R/W, S1E0R/W (+op2 variants)
  if (r === 14) return [0xD508871F, 0xD50887BF, 0xD508873F | (rt << 0)][rnd(3)] >>> 0;  // TLBI
  if (r === 15) return (0xD50B7420 | rt) >>> 0;                                       // DC ZVA
  if (r === 16) return [(0xD4000001 | (rnd(0x10000) << 5)) >>> 0, 0xD69F03E0][rnd(2)];  // SVC / ERET
  if (r === 17) return (0xD50340DF | (rnd(16) << 8) | (rnd(2) << 5)) >>> 0;           // DAIFSet/Clr
  if (r === 18) return [0xD50040BF | (rnd(2) << 8), 0xD500409F | (rnd(2) << 8)][rnd(2)] >>> 0;  // SPSel / PAN imm
  return [0x8B000000, 0xAA000000, 0xF1000000, 0x54000000][rnd(4)] | Number(rnd64() & 0x00FFFFFFn); // misc ALU/branch
}
function randBase() {
  switch (rnd(7)) {
    case 0: case 1: return VA_DATA + BigInt(rnd(0x10000));
    case 2: return VA_DATA + BigInt(rnd(16)) * 0x1000n + 0xFF8n + BigInt(rnd(8));  // page-crossing
    case 3: return VA_BLOCK + BigInt(rnd(0x10000));
    case 4: return UPPER + VA_DATA + BigInt(rnd(0x10000));
    case 5: return VA_HOLE + BigInt(rnd(0x1000));
    default: return rnd64();
  }
}

const j = createMachine(() => {}, () => {});
const w = await createWasmMachine(() => {});
const base = j.snapshot();
let ran = 0, mism = 0, excs = 0, traps = 0, skipped = 0;
for (let c = 0; c < N; c++) {
  const data = new Uint8Array(DATA_LEN), blk = new Uint8Array(BLOCK_LEN);
  for (let i = 0; i < DATA_LEN; i++) data[i] = rnd(256);
  for (let i = 0; i < BLOCK_LEN; i++) blk[i] = rnd(256);
  buildTables(data);
  const steps = 1 + rnd(6);
  const code = new Uint32Array(steps); for (let i = 0; i < steps; i++) code[i] = randInsn();
  const codeBytes = new Uint8Array(code.buffer);
  const regs = []; for (let i = 0; i < 31; i++) regs.push(rnd(3) ? randBase() : rnd64());
  const vregs = []; for (let i = 0; i < 32; i++) vregs.push(rnd64() | (rnd64() << 64n));
  const curEl = rnd(2), spsel = rnd(2), nz = rnd(16), daif = [0x3C0, 0, 0x80, 0x40][rnd(4)];
  const sp = randBase() & ~0xFn, spAlt = randBase() & ~0xFn;
  const sys = new Map([['3,0,2,0,2', TCR], ['3,0,2,0,0', DATA], ['3,0,2,0,1', DATA], ['3,0,1,0,0', 1n | (BigInt(rnd(2)) << 23n)],
    ['3,0,4,0,0', BigInt(rnd(2)) ? 0x3C5n : 0n], ['3,0,4,0,1', VA_CODE + 4n * BigInt(rnd(4))], ['3,0,4,2,3', BigInt(rnd(2))]]);
  if (rnd(3)) sys.set('3,0,12,0,0', VBAR);
  // JS side
  const s = { ...base, pages: [], x: regs, v: vregs, sp, spAlt, spsel, curEl, pc: VA_CODE, N: (nz >> 3) & 1, Z: (nz >> 2) & 1, C: (nz >> 1) & 1, V: nz & 1,
    icount: 0, status: 'ready', mmuOn: true, sysregs: [...sys], gxfBank: [], inGL: false, daif, irqPin: false, idleSkip: 0 };
  j.restore(s);
  j.loadBytes(DATA, data); j.loadBytes(BLOCK_PA, blk); j.loadBytes(CODE_PA, codeBytes);
  // WASM side
  w.clearRam(); w.clearSys();
  w.loadBytes(DATA, data); w.loadBytes(BLOCK_PA, blk); w.loadBytes(CODE_PA, codeBytes);
  for (let i = 0; i < 31; i++) w.setX(i, regs[i]);
  for (let i = 0; i < 32; i++) w.setV(i, vregs[i]);
  for (const [k, val] of sys) w.setSys(w.sysKey(k), val);
  w.setState(1, spsel); w.sp = sp; w.setState(2, spAlt); w.setState(0, curEl); w.setState(3, daif); w.setState(4, 1);
  w.pc = VA_CODE; w.nzcv = nz; w.setStatus('ready'); w.setState(8, 0); w.setState(12, 0);
  let jt = 'ok';
  for (let i = 0; i < steps; i++) {
    if (j.status !== 'ready') break;
    try { j.step(); } catch (e) { jt = 'throw:' + e.message; break; }
  }
  if (jt !== 'ok') { skipped++; continue; }
  for (let i = 0; i < steps; i++) { if (w.status !== 'ready') break; w.run(1); }
  ran++;
  if (j.exceptions) excs++;
  if (j.status === 'trap') traps++;
  const d = [];
  const cmp = (name, a, b) => { if (a !== b) d.push(`${name} js=${typeof a === 'bigint' ? a.toString(16) : a} wasm=${typeof b === 'bigint' ? b.toString(16) : b}`); };
  cmp('status', j.status, w.status); cmp('pc', j.pc, w.pc); cmp('sp', j.sp, w.sp); cmp('nzcv', j.nzcv, w.nzcv);
  cmp('el', j.curEl, Number(w.getState(0))); cmp('daif', j.daif, Number(w.getState(3))); cmp('mmu', j.mmuOn, w.getState(4) === 1n);
  cmp('icount', j.icount, w.icount); cmp('exc', j.exceptions, Number(w.getState(8)));
  const js = j.snapshot();
  cmp('spsel', js.spsel, Number(w.getState(1))); cmp('spAlt', js.spAlt, w.getState(2));
  for (let i = 0; i < 31; i++) cmp('x' + i, j.regs[i], w.getX(i));
  for (let i = 0; i < 32; i++) cmp('v' + i, j.vregs[i], w.getV(i));
  const keys = new Set([...j.sysregs.keys()].map(k => w.sysKey(k)));
  for (const k of w.sysKeys()) keys.add(k);
  const jsByKey = new Map([...j.sysregs].map(([k, v]) => [w.sysKey(k), v]));
  for (const k of keys) cmp('sys' + [k >> 14, (k >> 11) & 7, (k >> 7) & 15, (k >> 3) & 15, k & 7].join(','), BigInt.asUintN(64, jsByKey.get(k) || 0n) /* JS FAR can hold >64-bit or negative VAs */, w.getSys(k));
  for (const [b, len] of [[DATA, DATA_LEN], [BLOCK_PA, BLOCK_LEN], [CODE_PA, 0x1000]])
    for (let a = 0n; a < BigInt(len) && d.length < 12; a += 8n) cmp('mem' + (b + a).toString(16), j.readPhys(b + a, 8), w.readPhys(b + a, 8));
  if (d.length) {
    mism++;
    if (mism <= 12) console.log(`MISMATCH case ${c} el=${curEl} vbar=${sys.has('3,0,12,0,0')} code=[${[...code].map(x => x.toString(16)).join(' ')}] js:${j.status}/${j.lastException}\n   ` + d.slice(0, 8).join('\n   '));
  }
}
console.log(`mmu cases ${N}: compared ${ran}, mismatches ${mism}, with exceptions ${excs}, ending in trap ${traps}, skipped (emu.js threw) ${skipped}`);
process.exit(mism ? 1 : 0);
