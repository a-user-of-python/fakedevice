// convert_snap.cjs: wasm-core shell snapshot -> emu.js snapshot, via live extraction.
// Restores runs/ckpt/m13.shell.snap in a wasm machine, extracts AP architectural state
// (regs, sysregs, DRAM pages, device snapshots), builds an emu.js-format snapshot, saves
// runs/ckpt/m13.js.snap, then verifies: restore into a JS machine, queue `echo jsalive`,
// run until it answers. Env must match the m13 boot (GFX_MBOX/OVERLAY/EXTRA_TC).
const S = require('../build/snap.cjs'), fs = require('fs');
const log = s => console.log(new Date().toISOString(), s);

// --- wasm side ---
process.env.CORE = 'wasm';
let u = '';
const wm = S.machine(c => { u += String.fromCharCode(c); });
const s = S.load(__dirname + '/ckpt/m13.shell.snap');
wm.restore(s.snap); u = s.uart;
const e = wm.exports, st = i => BigInt.asUintN(64, e.krnl_get_state(i));
log('wasm restored ic ' + wm.icount + ' pc 0x' + wm.pc.toString(16) + ' status ' + wm.status +
    ' curEl ' + st(0) + ' spsel ' + st(1) + ' inGL ' + st(5) + ' tpi ' + st(11) + ' tpd ' + st(16));
log('wasm devices: ' + wm.devices.length + ' [' + wm.devices.map(d => d.name).join(',') + ']');
log('snapshot devices: ' + s.snap.devices.length + ', extras: ' + s.snap.extras.map(x => x[0]).join(','));

// DRAM pages (nonzero 4K pages only)
const DRAM_BASE = 0x800000000n, DRAM_END = 0x1000000000n, CH = 1 << 24;
const pages = [];
const t0 = Date.now();
for (let base = DRAM_BASE; base < DRAM_END; base += BigInt(CH)) {
  const view = wm.readBlock(base, CH);           // view valid until next core call
  const u32 = new Uint32Array(view.buffer, view.byteOffset, CH / 4);
  for (let p = 0; p < CH / 4096; p++) {
    let nz = false;
    const o = p * 1024;
    for (let i = 0; i < 1024; i++) if (u32[o + i]) { nz = true; break; }
    if (nz) pages.push([Number((base + BigInt(p * 4096)) >> 12n), view.slice(p * 4096, p * 4096 + 4096)]);
  }
}
log('DRAM scan: ' + pages.length + ' nonzero pages (' + (pages.length * 4 / 1024).toFixed(0) + ' MiB) in ' +
    ((Date.now() - t0) / 1000).toFixed(1) + 's');

const nzcv = e.krnl_get_nzcv();
const sysregs = [...wm.sysregs.entries()];
const cval = wm.sysregs.get('3,3,14,3,2');
log('sysregs: ' + sysregs.length + ' entries; CNTV_CVAL ' + (cval === undefined ? 'absent' : '0x' + cval.toString(16)));
const emuSnap = {
  pages,
  x: Array.from({ length: 31 }, (_, i) => BigInt.asUintN(64, e.krnl_get_x(i))),
  v: Array.from({ length: 32 }, (_, i) => wm.getV(i)),
  sp: wm.sp, pc: wm.pc, spsel: Number(st(1)), spAlt: st(2), curEl: Number(st(0)),
  N: (nzcv >>> 31) & 1, Z: (nzcv >>> 30) & 1, C: (nzcv >>> 29) & 1, V: (nzcv >>> 28) & 1,
  icount: wm.icount, status: wm.status === 'wfi' ? 'ready' : wm.status, trapInfo: '',
  mmuOn: st(4) !== 0n, sysregs, gxfBank: [], inGL: st(5) !== 0n, gxfEnters: Number(st(10)),
  uartRxQueue: (s.snap.uartRx || []).slice(),
  cntvDeadline: cval === undefined ? null : cval, zvaSize: 64,
  excCount: Number(st(8)), lastExc: null, daif: Number(st(3)),
  irqPin: !!s.snap.irqPin, idleSkip: Number(st(7)), asyncCount: Number(st(9)),
  devices: s.snap.devices,
};
log('NOTE dropped in conversion: gxfBank (no export; inGL=' + emuSnap.inGL + '), gfxCoproc extra, cpDevices, lastExc');
// save in snap.cjs format
const v8 = require('v8'), zlib = require('zlib');
fs.writeFileSync(__dirname + '/ckpt/m13.js.snap', zlib.gzipSync(v8.serialize({ snap: emuSnap, uart: u }), { level: 1 }));
log('saved ckpt/m13.js.snap');

// --- JS side verify ---
delete process.env.CORE;
let ju = '';
const jm = S.machine(c => { ju += String.fromCharCode(c); });
log('js devices: ' + jm.devices.length + ' [' + jm.devices.map(d => d.name).join(',') + ']');
log('js engine check: coproc=' + !!jm.coproc + ' wasmExports=' + !!jm.exports + ' tpi=' + jm.ticksPerInsn);
jm.restore(emuSnap); ju = u;
log('js restored ic ' + jm.icount + ' pc 0x' + jm.pc.toString(16) + ' status ' + jm.status);
jm.queueUartRx('echo jsalive\n');
const jt0 = Date.now(); let answered = false;
while (jm.icount < emuSnap.icount + 5e7 && (jm.status === 'ready' || jm.status === 'wfi')) {
  jm.run(2e6);
  if (ju.slice(u.length).includes('jsalive')) { answered = true; break; }
  if (/panic\(/.test(ju.slice(-3000))) break;
}
log('echo verify: answered=' + answered + ' after ' + (jm.icount - emuSnap.icount) + ' insns, wall ' +
    ((Date.now() - jt0) / 1000).toFixed(1) + 's, status ' + jm.status);
log('UART tail:\n' + ju.slice(-600));
log(answered ? 'CONVERTER VERIFIED' : 'CONVERTER FAILED VERIFY');
