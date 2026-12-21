#!/usr/bin/env node
// gpu_capture_shaders.cjs: disassemble the GPU shader heap saved in a gpucapture file (r137).
// Usage: node tools/gpu_capture_shaders.cjs fakedevice-gpu-capture.txt [heapVA, default 0x1100000000]
// Capture 3 (r137): the heap at GPU VA 0x1100000000 (the USC base the 3D and TA records point at, record +0x1b0 / +0xc8) is a list
// of allocations, each starting with a u64 size and its code at +0x40. Decoded with build/agx_isa.js (Mesa AGX2.xml).
// The capture holds guest memory of the user's own boot: read it locally, keep it out of the repo.
const fs = require('fs'), path = require('path');
const isa = require(path.join(__dirname, '..', 'build', 'agx_isa.js'));
const file = process.argv[2]; if (!file) { console.error('usage: gpu_capture_shaders.cjs CAPTURE [heapVA]'); process.exit(2); }
const heap = BigInt(process.argv[3] || '0x1100000000');
const lines = fs.readFileSync(file, 'utf8').split('\n'), pages = new Map();
for (let i = 0; i < lines.length; i++) {
  const m = /^BLOCK (.*) va=(0x[0-9a-f]+) pa=(0x[0-9a-f]+) len=(0x[0-9a-f]+)$/.exec(lines[i]); if (!m) continue;
  let b64 = ''; for (let j = i + 1; j < lines.length && /^[A-Za-z0-9+/=]{1,120}$/.test(lines[j]); j++) b64 += lines[j];
  if (/^gpu /.test(m[1])) pages.set(BigInt(m[2]), Buffer.from(b64, 'base64'));
}
const page = pages.get(heap); if (!page) { console.error('no saved GPU page at ' + '0x' + heap.toString(16)); process.exit(1); }
// follow pages after the first while they were saved
let buf = page; for (let va = heap + 0x4000n; pages.has(va); va += 0x4000n) buf = Buffer.concat([buf, pages.get(va)]);
let off = 0, n = 0;
while (off + 8 <= buf.length && n < 256) {
  const size = Number(buf.readBigUInt64LE(off)); if (!size || size & 0x3f || off + size > buf.length) break;
  console.log('== allocation ' + n + ' at heap +0x' + off.toString(16) + ' (GPU VA 0x' + (heap + BigInt(off)).toString(16) + '), size 0x' + size.toString(16));
  let out; try { out = isa.disasm(buf, off + 0x40, off + size); } catch (e) { out = 'decode error: ' + e.message; }
  console.log(typeof out === 'string' ? out : out.join('\n'));
  off += size; n++;
}
console.log('allocations: ' + n);
