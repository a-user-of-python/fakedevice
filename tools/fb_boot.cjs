// fb_boot.cjs: boot with the N104 framebuffer handed over in boot_args.Video and save what the guest drew there.
//   CORE=wasm node tools/fb_boot.cjs <instruction cap> [png out, default runs/fb.png] [every N instructions]
// Writes the PNG each time the framebuffer changes (sampled every N instructions) and prints the non-black pixel count.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const root = path.join(__dirname, '..');
process.env.OVERLAY = process.env.OVERLAY || path.join(root, 'rootfs/volumes-kb.overlay');
process.env.EXTRA_TC = process.env.EXTRA_TC || path.join(root, 'shell/out/krnl11.tc');
const S = require('../build/snap.cjs'), B = require('../build/boot.js');
const FB = B.FRAMEBUFFER_N104;
let uart = ''; const m = S.machine(ch => { uart += String.fromCharCode(ch); });
const cap = Number(process.argv[2] || 3e9), OUT = process.argv[3] || path.join(root, 'runs/fb.png'), every = Number(process.argv[4] || 2e8);

function grab() {
  const w = FB.width, h = FB.height, px = new Uint8Array(w * h * 4); let lit = 0;
  for (let i = 0; i < w * h; i += 2) {
    const v = m.readPhys(BigInt(FB.base) + BigInt(i * 4), 8);
    for (let k = 0; k < 2; k++) {
      const p = Number((v >> BigInt(32 * k)) & 0xFFFFFFFFn), o = (i + k) * 4;   // BGRA in memory, little endian
      px[o] = (p >> 16) & 255; px[o + 1] = (p >> 8) & 255; px[o + 2] = p & 255; px[o + 3] = 255;
      if ((p & 0xFFFFFF) !== (process.env.FB_FILL ? 0xff00 : 0)) lit++;
    }
  }
  return { px, lit };
}
function png(px, w, h) {
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); Buffer.from(d).copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(px.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', [])]);
}
if (process.env.FB_FILL) for (let i = 0; i < FB.width * FB.height; i += 2) m.writePhys(BigInt(FB.base) + BigInt(i * 4), 0x0000ff000000ff00n, 8);   // green marker
let lastLit = -1;
while (m.icount < cap && (m.status === 'ready' || m.status === 'wfi')) {
  const stop = Math.min(cap, m.icount + every);
  while (m.icount < stop && (m.status === 'ready' || m.status === 'wfi')) m.run(2e6);
  const { px, lit } = grab();
  console.log('ic', m.icount, 'lit', lit, 'uart', uart.length);
  if (lit !== lastLit) { fs.writeFileSync(OUT, png(px, FB.width, FB.height)); lastLit = lit; }
}
if (process.env.FB_TYPE) {   // type a line on the serial RX after the cap and keep running (input path check)
  m.queueUartRx(process.env.FB_TYPE + '\r');
  const end = m.icount + Number(process.env.FB_TYPE_RUN || 1e9);
  while (m.icount < end && (m.status === 'ready' || m.status === 'wfi')) m.run(2e6);
  const { px, lit } = grab(); console.log('after type ic', m.icount, 'lit', lit); fs.writeFileSync(OUT.replace(/\.png$/, '-typed.png'), png(px, FB.width, FB.height));
}
fs.writeFileSync(OUT.replace(/\.png$/, '.uart.txt'), uart);
console.log('END status', m.status, m.trapInfo || '', 'ic', m.icount);
