// Draws one colour-interpolated triangle through build/agx_raster.js with a real AGX fragment shader
// (iter 4 varyings -> st_tile u8norm), checks pixels, writes runs/agx_triangle.ppm.
const A = require('../build/agx_isa.js'); const { Raster } = require('../build/agx_raster.js'); const fs = require('fs');
const frag = Buffer.concat([
  A.encode('iter', { dests: [{ kind: 'reg', value: 8, size32: 0, count: 4 }], srcs: [{ kind: 'cf', value: 0 }, { kind: 'none' }] }),   // r4l..: rgba (f16)
  A.encode('st_tile', { srcs: [{ kind: 'reg', value: 8, size32: 0, mask: 15 }, { kind: 'imm', value: 0 }, { kind: 'imm', value: 0 }], imms: { offset: 0 }, mods: { format: 'u8norm', mask: 'xyzw' } }),
  A.encode('stop')]);
console.log(A.disasm(frag));
const W = 96, H = 64, rt = { width: W, height: H, stride: W * 4, data: new Uint8Array(W * H * 4), format: 'rgba8' };
const R = new Raster({ rt, frag, clear: [0, 0, 0.25, 1] });
R.draw([{ v: [{ x: 8, y: 4, var: [1, 0, 0, 1] }, { x: 88, y: 20, var: [0, 1, 0, 1] }, { x: 30, y: 60, var: [0, 0, 1, 1] }] }]);
const px = (x, y) => [...rt.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
let fails = 0; const chk = (what, ok, got) => { if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + ' ' + JSON.stringify(got)); };
chk('outside = clear (0,0,64,255)', JSON.stringify(px(90, 60)) === '[0,0,64,255]', px(90, 60));
const near0 = px(10, 5); chk('near red vertex is mostly red', near0[0] > 200 && near0[1] < 60, near0);
const mid = px(42, 28); chk('centroid is a mix (all channels 40..140)', mid.slice(0, 3).every(v => v > 40 && v < 140), mid);
console.log('stats', JSON.stringify(R.stats));
const ppm = Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), Buffer.from(Array.from({ length: W * H }, (_, i) => [rt.data[i * 4], rt.data[i * 4 + 1], rt.data[i * 4 + 2]]).flat())]);
fs.mkdirSync('runs', { recursive: true }); fs.writeFileSync('runs/agx_triangle.ppm', ppm);
console.log(fails ? fails + ' failures' : 'all ok'); process.exit(fails ? 1 : 0);
