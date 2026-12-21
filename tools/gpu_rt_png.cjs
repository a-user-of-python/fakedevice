// gpu_rt_png.cjs <raw> <width> <height> <out.png> [layout=twiddled|linear]: write a BGRA10_XR render target read back from guest
// memory (gpu_jobreplay.cjs RAW=, bytes in memory order) as an 8-bit PNG (XR values clamped to 0..1). Needs python3 + Pillow.
const fs = require('fs'), cp = require('child_process'), { G12Surface } = require('../build/agx_tex.js');
const [raw, W, H, out, layout] = process.argv.slice(2), buf = fs.readFileSync(raw), w = Number(W), h = Number(H);
const mem = { bytes: (va, n) => buf.subarray(Number(va), Number(va) + n), write() {} };
// a descriptor for the surface: channels 0x19 type 5, BGRA swizzle 0xc6, layout 1 (or 0), width/height
const w0 = 2n | (BigInt(layout === 'linear' ? 0 : 1) << 4n) | (0x19n << 6n) | (5n << 12n) | (0xc6n << 15n) | (BigInt(w - 1) << 23n) | (BigInt(h - 1) << 37n);
const d = Buffer.alloc(24); d.writeBigUInt64LE(w0, 0); const S = new G12Surface({ bytes: (va, n) => va >= 0x100000000n ? d.subarray(Number(va - 0x100000000n), Number(va - 0x100000000n) + n) : mem.bytes(va, n) }, 0x100000000n, 'pbe');
S.mem = mem; S.addr = 0n;
const rgb = Buffer.alloc(w * h * 3); const hist = new Map();
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = S.read(x, y), o = (y * w + x) * 3; for (let k = 0; k < 3; k++) rgb[o + k] = Math.max(0, Math.min(255, Math.round(c[k] * 255))); const key = rgb.subarray(o, o + 3).toString('hex'); hist.set(key, (hist.get(key) || 0) + 1); }
const ppm = out + '.ppm'; fs.writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${w} ${h} 255\n`), rgb]));
cp.execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).save(sys.argv[2])', ppm, out]); fs.unlinkSync(ppm);
console.log('wrote', out, 'top colours', [...hist].sort((a, b) => b[1] - a[1]).slice(0, 8).map(e => e.join('x')).join(' '));
