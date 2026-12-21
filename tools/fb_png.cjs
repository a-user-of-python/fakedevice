// fb_png.cjs <snap-or-'-'> <runIc> <out.png|.ppm>: boot/restore, run, write the framebuffer (PA 0x900000000, 828x1792) as PNG (python3 + Pillow) or PPM.
process.env.CORE = 'wasm'; process.env.GFX_MBOX = process.env.GFX_MBOX || '1';
const S = require('../build/snap.cjs'), fs = require('fs'), B = require('../build/boot.js'), cp = require('child_process');
const [file, ic, out] = process.argv.slice(2); let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
if (file !== '-') m.restore(S.load(file).snap);
while (m.icount < Number(ic) && m.status === 'ready') m.run(Number(process.env.SLICE || 8e6));
const FB = B.FRAMEBUFFER_N104, b = Buffer.from(m.readBlock(BigInt(FB.base), FB.width * FB.height * 4)); let lit = 0; for (let i = 0; i < b.length; i += 4) if (b[i] | b[i+1] | b[i+2]) lit++;
const rgb = Buffer.alloc(FB.width * FB.height * 3); for (let i = 0, j = 0; i < b.length; i += 4) { rgb[j++] = b[i+2]; rgb[j++] = b[i+1]; rgb[j++] = b[i]; }
const ppm = out.replace(/\.png$/, '') + '.ppm'; fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${FB.width} ${FB.height} 255\n`), rgb]));
if (out.endsWith('.png')) { cp.execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).save(sys.argv[2])', ppm, out]); fs.unlinkSync(ppm); }
console.log('ic', m.icount, 'lit', lit, '->', out);
