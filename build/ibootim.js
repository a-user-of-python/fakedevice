// iBootIm decoder (the image format iBoot uses for the boot logo, Firmware/all_flash/applelogo@1792~iphone.im4p after IM4P unwrap).
// Header (0x40 bytes): "iBootIm\0", crc32, compression fourcc ('lzss', stored reversed), colour fourcc ('grey' = gray+alpha, 2 bytes/pixel),
// u16 width, u16 height, then LZSS data (N=4096, F=18, threshold 2, ring buffer pre-filled with spaces). The asset is Apple's and is
// never committed; this file only decodes it. drawBootLogo() does what iBoot does: black screen, logo centred, white.
const IBootIm = (function () {
function lzss(src, n) {
  const N = 4096, T = 2, buf = new Uint8Array(N).fill(0x20), out = new Uint8Array(n); let r = N - 18, i = 0, o = 0;
  while (i < src.length && o < n) {
    const fl = src[i++];
    for (let b = 0; b < 8 && o < n && i < src.length; b++) {
      if (fl >> b & 1) { const c = src[i++]; out[o++] = c; buf[r] = c; r = (r + 1) & (N - 1); }
      else { if (i + 1 >= src.length) break; const a = src[i], c2 = src[i + 1]; i += 2; const pos = a | ((c2 & 0xF0) << 4), len = (c2 & 0xF) + T + 1;
        for (let k = 0; k < len && o < n; k++) { const c = buf[(pos + k) & (N - 1)]; out[o++] = c; buf[r] = c; r = (r + 1) & (N - 1); } }
    }
  }
  return out;
}
function decode(bytes) {
  for (let i = 0; i + 7 < Math.min(bytes.length, 4096); i++) if (bytes[i] === 0x69 && String.fromCharCode(...bytes.slice(i, i + 7)) === 'iBootIm') { bytes = bytes.subarray(i); break; }   // also inside its IM4P wrapper
  const s = String.fromCharCode(...bytes.slice(0, 7)); if (s !== 'iBootIm') throw new Error('not an iBootIm image');
  const f4 = o => String.fromCharCode(bytes[o + 3], bytes[o + 2], bytes[o + 1], bytes[o]);
  const comp = f4(12), col = f4(16), w = bytes[20] | bytes[21] << 8, h = bytes[22] | bytes[23] << 8;
  if (comp !== 'lzss' || col !== 'grey') throw new Error('unsupported iBootIm ' + comp + '/' + col);
  return { width: w, height: h, data: lzss(bytes.subarray(0x40), w * h * 2) };   // per pixel: gray (always 255), alpha (255 = outside the logo, 0 = inside, i.e. the logo is 255 - alpha on black)
}
// Black framebuffer (xRGB, B,G,R,x in memory) with the logo centred. fb = { width, height }.
function renderBootLogo(bytes, fb) {
  const im = decode(bytes), out = new Uint8Array(fb.width * fb.height * 4), x0 = (fb.width - im.width) >> 1, y0 = (fb.height - im.height) >> 1;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    const v = 255 - im.data[(y * im.width + x) * 2 + 1], i = ((y0 + y) * fb.width + x0 + x) * 4;
    out[i] = v; out[i + 1] = v; out[i + 2] = v; out[i + 3] = 255;
  }
  return out;
}
return { decode, renderBootLogo, lzss };
})();
if (typeof module !== 'undefined') module.exports = IBootIm;
