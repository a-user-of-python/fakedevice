// disp_test.cjs [outPrefix]: checks the display scanout model without booting. (1) testPattern writes the pattern into the guest
// framebuffer (PA 0x900000000); (2) a synthetic surface placed in RAM is presented through the DISP_SCANOUT register block
// (guest-style MMIO writes) and must land in the framebuffer; writes <prefix>.ppm of the final frame. Exit code 1 on failure.
process.env.CORE = 'wasm'; process.env.DISP_SCANOUT = '1';
const S = require('../build/snap.cjs'), fs = require('fs');
const m = S.machine(() => {}); const D = m.dev.display, FB = D.fb, rowB = FB.width * 4;
const rd = (pa, n) => new Uint8Array(m.readBlock ? m.readBlock(BigInt(pa), n) : []).slice();
let bad = 0; const ok = (c, msg) => { console.log((c ? 'ok   ' : 'FAIL ') + msg); if (!c) bad++; };
D.testPattern();
let f = rd(FB.base, FB.width * FB.height * 4);
const px = (x, y) => [f[(y * FB.width + x) * 4 + 2], f[(y * FB.width + x) * 4 + 1], f[(y * FB.width + x) * 4]];
ok(px(0, 0).join() === '255,128,0', 'border pixel orange');
ok(px(50, 100).join() === '255,255,255' && px(FB.width - 20, 100).join() === '0,0,0', 'colour bars: first white, last black');
// synthetic surface at PA 0x880000000: 200x100 solid red with a blue stripe, stride 800
const SUR = 0x880000000n, w = 200, h = 100, sur = new Uint8Array(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (x < 20) { sur[i] = 255; sur[i+1] = 0; sur[i+2] = 0; } else { sur[i] = 0; sur[i+1] = 0; sur[i+2] = 255; } sur[i+3] = 255; }   // B,G,R,x: blue stripe then red
m.loadBytes(SUR, sur);
const W = (o, v) => m.writePhys(0x23ff00000n + BigInt(o), BigInt(v), 4);
W(0, Number(SUR & 0xFFFFFFFFn)); W(4, Number(SUR >> 32n)); W(8, w * 4); W(0xc, w); W(0x10, h); W(0x14, 0); W(0x18, 1);
const before = D.frames; f = rd(FB.base, FB.width * FB.height * 4);
ok(m.readPhys(0x23ff0001cn, 4) !== undefined, 'FRAMES register readable (' + m.readPhys(0x23ff0001cn, 4) + ')');
ok(px(5, 5).join() === '0,0,255' && px(100, 50).join() === '255,0,0', 'register commit drew the surface (blue stripe, red body)');
ok(px(300, 50).join() === '0,0,0', 'area outside the surface is cleared');
if (process.argv[2]) { const p = Buffer.alloc(FB.width * FB.height * 3); for (let i = 0, j = 0; i < f.length; i += 4) { p[j++] = f[i+2]; p[j++] = f[i+1]; p[j++] = f[i]; } fs.writeFileSync(process.argv[2] + '.ppm', Buffer.concat([Buffer.from(`P6 ${FB.width} ${FB.height} 255\n`), p])); }
process.exit(bad ? 1 : 0);
