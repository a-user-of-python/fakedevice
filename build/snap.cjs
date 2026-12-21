// Host tool: run the real kernel and save/restore machine snapshots.
//   node snap.cjs save <icount> <file>          boot from scratch, run to icount, save
//   node snap.cjs run <file|-> <icount> [uart]   resume (or boot fresh with '-') and run to icount
const fs = require('fs'), v8 = require('v8'), zlib = require('zlib');
const E = require('./emu.js'), B = require('./boot.js'), D = require('./devices.js');
const KC = process.env.KC || __dirname + '/../kernelcache/kernelcache.raw';
const FRAMEBUFFER = B.FRAMEBUFFER_N104;   // graphics mode (v_display 1): the kernel leaves iBoot's Apple logo on screen
// The boot logo is Apple's (never committed): BOOT_LOGO=<file>, default rootfs/applelogo@1792~iphone.im4p (tools/ipsw_entry.py Firmware/all_flash/applelogo@1792~iphone.im4p).
const BOOT_LOGO = process.env.BOOT_LOGO || (__dirname + '/../rootfs/applelogo@1792~iphone.im4p');
// BOOTARGS overrides the boot command line (e.g. without serial=3 so the console goes to the framebuffer).
const PACK = process.env.BOOTARGS ? { ...B.BUILTIN_PACK, bootArgs: { ...B.BUILTIN_PACK.bootArgs, commandLine: process.env.BOOTARGS } } : B.BUILTIN_PACK;
function machine(onUart) {
  if (process.env.BUTTONS === '1' || process.env.BUTTONS === 'force') B.BUILTIN_PACK.buttonsModel.enabled = true;   // opt-in hardware buttons (gpio model + 'buttons' ADT node)
  // CORE=wasm runs the Rust/WASM core (wasm_machine.cjs) instead of emu.js.
  const m = (process.env.CORE === 'wasm' ? require('./wasm_machine.cjs') : E).createMachine(onUart, () => {});
  const SEPFW = process.env.SEPFW ?? (__dirname + '/../rootfs/sep/sep-firmware.n104.RELEASE.im4p');   // local only, never committed
  B.bootKernel(m, fs.readFileSync(KC), () => {}, PACK, { sepFirmware: SEPFW && fs.existsSync(SEPFW) ? fs.readFileSync(SEPFW) : null, extraTrustCache: process.env.EXTRA_TC ? new Uint8Array(fs.readFileSync(process.env.EXTRA_TC)) : null, framebuffer: process.env.FB === '0' ? null : FRAMEBUFFER });
  m.dev = process.env.NODEV ? {} : D.attachDevices(m, B.BUILTIN_PACK, process.env.DEVLOG ? (s => console.log('[dev] ' + s)) : () => {}, { overlay: process.env.OVERLAY || (__dirname + '/../rootfs/volumes.overlay') });
  if (fs.existsSync(BOOT_LOGO) && m.dev && m.dev.display) m.dev.display.putFrame(require('./ibootim.js').renderBootLogo(fs.readFileSync(BOOT_LOGO), m.dev.display.fb));   // iBoot's boot logo (local asset, see build/ibootim.js)
  if (process.env.JIT) m.setJit(true);
  return m;
}
function runTo(m, n, tick) { let last = m.icount; while (m.icount < n && m.status === 'ready') { m.run(Math.min(2000000, n - m.icount)); if (tick && m.icount - last >= 50e6) { last = m.icount; tick(m); } } }
// Snapshot file: 'KSNP2\n', then length-prefixed gzip blocks: first the machine state without its memory, then memory chunks
// (u32 record count, then u64 offset, u32 length, bytes). Written and read block by block, so a save needs about 100 MB on top
// of the machine instead of two more copies of guest RAM. Files from before this format (one gzip of everything) still load.
const MAGIC = Buffer.from('KSNP2\n'), BLOCK = 64 << 20;
function save(m, file, uart) {
  const snap = m.snapshot(true), { chunks, ...meta } = snap, fd = fs.openSync(file + '.part', 'w');
  const put = raw => { const z = zlib.gzipSync(raw, { level: 1 }), h = Buffer.alloc(4); h.writeUInt32LE(z.length); fs.writeSync(fd, h); fs.writeSync(fd, z); };
  fs.writeSync(fd, MAGIC); put(v8.serialize({ snap: meta, uart }));
  const buf = Buffer.allocUnsafe(BLOCK); let p = 4, n = 0;
  const flush = () => { if (!n) return; buf.writeUInt32LE(n, 0); put(buf.subarray(0, p)); p = 4; n = 0; };
  for (const [o, c] of chunks) { if (p + 12 + c.length > BLOCK) flush(); buf.writeBigUInt64LE(BigInt(o), p); buf.writeUInt32LE(c.length, p + 8); buf.set(c, p + 12); p += 12 + c.length; n++; }
  flush(); fs.closeSync(fd); fs.renameSync(file + '.part', file);
}
function load(file) {
  const fd = fs.openSync(file, 'r'), mg = Buffer.alloc(6); fs.readSync(fd, mg, 0, 6, 0);
  if (!mg.equals(MAGIC)) { fs.closeSync(fd); return v8.deserialize(zlib.gunzipSync(fs.readFileSync(file))); }
  const get = at => { const h = Buffer.alloc(4); if (fs.readSync(fd, h, 0, 4, at) < 4) return null; const z = Buffer.alloc(h.readUInt32LE(0)); if (fs.readSync(fd, z, 0, z.length, at + 4) < z.length) throw new Error('snapshot is truncated: ' + file); return { raw: zlib.gunzipSync(z), next: at + 4 + z.length }; };
  const head = get(6), s = v8.deserialize(head.raw);
  s.snap.chunks = { *[Symbol.iterator]() { for (let at = head.next, b; (b = get(at)); at = b.next) for (let p = 4, n = b.raw.readUInt32LE(0); n--;) { const len = b.raw.readUInt32LE(p + 8); yield [Number(b.raw.readBigUInt64LE(p)), b.raw.subarray(p + 12, p + 12 + len)]; p += 12 + len; } } };
  return s;
}
function report(m) {
  if (!m.dev) return;
  if (m.dev && m.dev.iop) console.log('IOP log:\n' + m.dev.iop.log.filter((e, i, a) => !(e[0] === 'r' && i > 0 && a[i - 1][0] === 'r' && a[i - 1][1] === e[1])).slice(0, 80).map(e => e.join(' ')).join('\n'));
  for (const [k, d] of Object.entries(m.dev || {})) {
    if (k === 'iop' || k === 'disk' || !d) continue;
    if (k === 'nvme') { console.log('NVMe log:\n' + d.log.filter((e, i, a) => !(e[0] === 'r' && i > 0 && a[i - 1][0] === 'r' && a[i - 1][1] === e[1])).slice(0, 120).map(e => e.join(' ')).join('\n')); continue; }
    if (d.log && d.log.length) console.log('DEV', k, d.log.length, 'accesses; first:', d.log.slice(0, 12).map(e => e[0] + ' +0x' + e[1].toString(16) + '=' + (e[3] ?? '').toString(16)).join(' '));
    if (d.unknown && d.unknown.size) console.log('DEV', k, 'unmodelled:', [...d.unknown].slice(0, 20).map(e => e.join(':')).join(' '));
  }
  if (m.dev && m.dev.aic) console.log('AIC reads', m.dev.aic.reads, 'writes', m.dev.aic.writes, 'rh', [...(m.dev.aic.rh||[])].map(e=>e.join(':')).join(' '), 'events', [...(m.dev.aic.ev||[])].map(e=>e.join(':')).join(' '), 'wh', [...(m.dev.aic.wh||[])].map(e=>e.join(':')).join(' '), 'wl', (m.dev.aic.wl||[]).join(' '));
  console.log('STUB-MMIO', [...m.mmioLog].sort((a, b) => b[1] - a[1]).slice(0, 40).map(e => e.join(':')).join(' '));
  console.log('IRQ async', m.asyncExceptions, 'daif', m.daif.toString(16), 'idleSkip', m.idleSkip);
}
module.exports = { machine, runTo, save, load, report };
if (require.main === module) {
  const [cmd, a, b, c] = process.argv.slice(2);
  let uart = '';
  const m = machine(ch => { uart += String.fromCharCode(ch); });
  const tick = m2 => { console.log('ic', m2.icount, 'uart', uart.length, 'pc', m2.pc.toString(16), 'exc', m2.exceptions, 'async', m2.asyncExceptions, 'daif', m2.daif.toString(16)); if (process.env.UARTOUT) fs.writeFileSync(process.env.UARTOUT, uart); };
  if (cmd === 'save') { runTo(m, Number(a), tick); save(m, b, uart); console.log('saved', b, 'ic', m.icount, 'pc', m.pc.toString(16), 'uart', uart.length); }
  else if (cmd === 'saverun') {   // saverun <saveAt> <file> <runTo> [uart]
    runTo(m, Number(a), tick); save(m, b, uart); console.log('saved', b, 'ic', m.icount);
    runTo(m, Number(c), tick);
    console.log('END status', m.status, m.trapInfo, 'ic', m.icount, 'pc', m.pc.toString(16), 'uart', uart.length, 'exc', m.exceptions);
    if (process.argv[6]) fs.writeFileSync(process.argv[6], uart);
    report(m);
  }
  else if (cmd === 'run') {
    if (a !== '-') { const s = load(a); m.restore(s.snap); uart = s.uart; }
    runTo(m, Number(b), tick);
    console.log('END status', m.status, m.trapInfo, 'ic', m.icount, 'pc', m.pc.toString(16), 'uart', uart.length, 'exc', m.exceptions);
    if (c) fs.writeFileSync(c, uart);
    report(m);
  }
}
