#!/usr/bin/env node
// agx_job_run.cjs: run the 3D (fragment) job saved in a gpucapture file through build/agx_job.js and report the pixels
// the emulated GPU's shader programs write to the render target (r138).
// Usage: node tools/agx_job_run.cjs fakedevice-gpu-capture.txt [--expect r,g,b,a] [--ppm out.ppm] [--frag cmd.fragN]
// r139: also runs the frame's TA job (build/agx_ta.js) and shades its triangles.
// Follows cmd.frag2 +0 -> stamp, stamp +0x68 -> 3D record (firmware VAs saved as ptr1 blocks), and reads GPU memory from
// the saved "gpu" pages (GPU VA; pages not saved were all zero when captured). Writes go to a private copy.
// The capture holds guest memory of the user's own boot: read it locally, keep it out of the repo.
const fs = require('fs'), path = require('path');
const { runFragmentJob } = require(path.join(__dirname, '..', 'build', 'agx_job.js'));
const { runVertexJob } = require(path.join(__dirname, '..', 'build', 'agx_ta.js'));
const args = process.argv.slice(2), file = args[0];
if (!file) { console.error('usage: agx_job_run.cjs CAPTURE [--expect r,g,b,a] [--ppm out.ppm]'); process.exit(2); }
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const lines = fs.readFileSync(file, 'utf8').split('\n'), gpuBlocks = [], fw = [];
for (let i = 0; i < lines.length; i++) {
  const m = /^BLOCK (.*) va=(0x[0-9a-f]+) pa=(0x[0-9a-f]+) len=(0x[0-9a-f]+)$/.exec(lines[i]); if (!m) continue;
  let b64 = ''; for (let j = i + 1; j < lines.length && /^[A-Za-z0-9+/=]{1,120}$/.test(lines[j]); j++) b64 += lines[j];
  const buf = Buffer.from(b64, 'base64'), va = BigInt(m[2]);
  if (/^gpu /.test(m[1])) gpuBlocks.push({ name: m[1], va, buf: Uint8Array.from(buf) }); else fw.push({ name: m[1], va, buf });
}
// r139: captures with more than one GPU context (capture 5: ctx1 = another app's full-screen frame, ctx2 = gputest) keep
// each context's pages apart; the job's record says its context (+0x04). "gpu ctxN page" blocks and "gpu root R" blocks
// (R = that context's TTBR0 root from the "GPU contexts" line) belong to context N; captures 3/4 have one context.
const ctxRoots = new Map(); for (const l of lines) { const m = /^GPU contexts with their own tables: (.*)$/.exec(l); if (m) for (const c of m[1].matchAll(/ctx(\d+) TTBR0 (0x[0-9a-f]+)/g)) ctxRoots.set(Number(c[1]), (BigInt(c[2]) & 0x0000ffffffffc000n).toString(16)); }
const ctxOf = name => { let m = /^gpu ctx(\d+) /.exec(name); if (m) return Number(m[1]); m = /^gpu root 0x([0-9a-f]+)/.exec(name); if (m) for (const [k, r] of ctxRoots) if (r === m[1]) return k; return null; };
const fwRead = (va, n) => { for (const b of fw) if (va >= b.va && va + BigInt(n) <= b.va + BigInt(b.buf.length)) return b.buf.subarray(Number(va - b.va), Number(va - b.va) + n); return null; };
const fwU64 = va => { const b = fwRead(va, 8); if (!b) throw new Error('firmware VA 0x' + va.toString(16) + ' not in the capture'); return b.readBigUInt64LE(0); };
const recordOf = cmd => { const stamp = cmd.buf.readBigUInt64LE(0), recVA = fwU64(stamp + 0x68n); return { stamp, recVA, rec: fwRead(recVA, 0x800) || fwRead(recVA, 0x700) }; };
const want = opt('--frag');                                     // which frag command (block name), default: the last one in the capture
const frags = fw.filter(b => /^cmd\.frag\d+(\.e\d+)?$/.test(b.name)); if (!frags.length) { console.error('no cmd.frag block (needs capture v4 or later)'); process.exit(1); }
const jobs = frags.map(f => ({ f, ...recordOf(f) })).filter(j => j.rec);
jobs.forEach(j => console.log(`frag command ${j.f.name} 0x${j.f.va.toString(16)} -> stamp 0x${j.stamp.toString(16)} -> 3D record 0x${j.recVA.toString(16)}: context ${j.rec.readUInt32LE(4)}, ${j.rec.readUInt32LE(0xb0)}x${j.rec.readUInt32LE(0xb4)}`));
const job = want ? jobs.find(j => j.f.name === want) : jobs.find(j => j.rec.readUInt32LE(0xb0) <= 4096 && j.rec.readUInt32LE(0xb0) * j.rec.readUInt32LE(0xb4) <= 1 << 16) || jobs[0];
if (!job) { console.error('no 3D record saved'); process.exit(1); }
const record = job.rec, ctx = record.readUInt32LE(4);
const gpu = new Map(); for (const b of gpuBlocks) { const c = ctxOf(b.name); if (c === null || c === ctx || ctxRoots.size <= 1) gpu.set(b.va, b.buf); }
console.log(`running ${job.f.name} (context ${ctx}, ${gpu.size} GPU pages)`);
const PAGE = 0x4000n, written = new Set();
const page = va => { const p = va & ~(PAGE - 1n); if (!gpu.has(p)) gpu.set(p, new Uint8Array(Number(PAGE))); return gpu.get(p); };
const mem = {
  bytes(va, n) { const out = new Uint8Array(n); for (let i = 0; i < n; i++) { const a = va + BigInt(i); const p = gpu.get(a & ~(PAGE - 1n)); out[i] = p ? p[Number(a & (PAGE - 1n))] : 0; } return out; },
  write(va, data) { for (let i = 0; i < data.length; i++) { const a = va + BigInt(i); page(a)[Number(a & (PAGE - 1n))] = data[i]; } written.add(va & ~(PAGE - 1n)); },
  read(va, n) { const b = this.bytes(va, n); let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; },
};
// the TA job of the same frame: a vtx command whose TA record has this 3D record's tiler buffer (+0x40 / +0x38) and context
const tvb = record.readBigUInt64LE(0x38);
let prims = [];
for (const v of fw.filter(b => /^cmd\.vtx\d+(\.e\d+)?$/.test(b.name))) {
  const t = recordOf(v); if (!t.rec || t.rec.readUInt32LE(4) !== ctx || t.rec.readBigUInt64LE(0x40) !== tvb) continue;
  console.log(`TA command ${v.name} 0x${v.va.toString(16)} -> TA record 0x${t.recVA.toString(16)} (tiler buffer 0x${tvb.toString(16)})`);
  prims = runVertexJob({ mem, record: Uint8Array.from(t.rec), log: s => console.log(s) }).prims; break;
}
const r = runFragmentJob({ mem, record: Uint8Array.from(record), log: s => console.log(s), prims });
const t = r.textures[0]; if (!t) { console.error('no render target'); process.exit(1); }
const px = mem.bytes(t.addr, t.width * t.height * 4), counts = new Map();
for (let i = 0; i < px.length; i += 4) { const k = Array.from(px.subarray(i, i + 4), v => v.toString(16).padStart(2, '0')).join(' '); counts.set(k, (counts.get(k) || 0) + 1); }
console.log(`render target 0x${t.addr.toString(16)} after the job (bytes B G R A, count): ` + [...counts].map(([k, n]) => `${k} x${n}`).join(', '));
const exp = opt('--expect');
if (exp) {
  const [R, G, B, A] = exp.split(',').map(Number), want = [B, G, R, A].map(f => Math.round(f * 255).toString(16).padStart(2, '0')).join(' ');
  const ok = counts.size === 1 && counts.has(want); console.log((ok ? 'PASS' : 'FAIL') + `: every pixel ${want} (clear colour ${exp} as BGRA8)`); if (!ok) process.exitCode = 1;
}
const ppm = opt('--ppm');
if (ppm) { const hdr = Buffer.from(`P6\n${t.width} ${t.height}\n255\n`), body = Buffer.alloc(t.width * t.height * 3);
  // linear readback through the same twiddle the job used
  const { morton } = require(path.join(__dirname, '..', 'build', 'agx_tex.js'));
  for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) { const o = morton(x % 64, y % 64) * 4 + (Math.floor(y / 64) * Math.ceil(t.width / 64) + Math.floor(x / 64)) * 16384, d = (y * t.width + x) * 3; body[d] = px[o + 2]; body[d + 1] = px[o + 1]; body[d + 2] = px[o]; }
  fs.writeFileSync(ppm, Buffer.concat([hdr, body])); console.log('wrote ' + ppm); }
