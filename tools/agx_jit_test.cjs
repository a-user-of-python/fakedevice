// agx_jit_test.cjs [rounds=400]: the generated shader functions (build/agx_jit.js) and the fast texture paths (build/agx_tex.js) against
// their reference (SimdGroup.exec, G12Surface.sample / write) on random registers, operand forms, execution masks and textures.
const { SimdGroup, HALF, fToHalf, minifloat } = require('../build/agx_usc.js'), { makeJit } = require('../build/agx_jit.js'), { G12Surface } = require('../build/agx_tex.js');
const jit = makeJit({ HALF, fToHalf, minifloat }), R = Number(process.argv[2] || 400);
let seed = 1; const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); }, pick = a => a[rnd(a.length)];
const SPECIAL = [0, 0x8000, 0x3c00, 0xbc00, 0x7c00, 0xfc00, 0x7e00, 1, 0x3ff, 0x400, 0x3f80, 0x7f80, 0x7fc0, 0xffff, 0x7fff];
const fill = a => { for (let i = 0; i < a.length; i++) a[i] = rnd(4) ? rnd(65536) : pick(SPECIAL); };
const reg = extra => { const size32 = rnd(2); return { kind: pick(['reg', 'reg', 'uniform']), value: rnd(120) * 2, size32, ...extra }; };
const fsrc = () => rnd(5) ? reg({ abs: rnd(2), neg: rnd(2) }) : { kind: 'fimm', value: rnd(256), neg: rnd(2) }, isrc = () => rnd(5) ? reg({ sx: rnd(2) }) : { kind: 'imm', value: rnd(256) };
const FC = ['feq', 'flt', 'fgt', 'fgte', 'flte', 'fltn', 'fgtn', 'fgten'], IC = ['ieq', 'ine', 'ult', 'ugt', 'ugte', 'ulte', 'slt', 'sgt', 'sgte', 'slte'];
const rep = (n, f) => Array.from({ length: n }, f);
const OPS = {};
for (const n of ['fadd', 'fmul', 'hadd', 'hmul']) OPS[n] = () => ({ srcs: rep(2, fsrc), mods: { saturate: rnd(2) } });
for (const n of ['ffma', 'hfma']) OPS[n] = () => ({ srcs: rep(3, fsrc), mods: { saturate: rnd(2) } });
for (const n of ['floor', 'ceil', 'trunc', 'rint', 'rcp', 'rsqrt', 'log2', 'exp2', 'sinr', 'sinc']) OPS[n] = () => ({ srcs: [fsrc()], mods: {} });
for (const n of ['and', 'or', 'xor', 'nor', 'xnor', 'nand', 'andn1', 'andn2', 'orn1', 'orn2', 'zero', 'one', 'shl', 'shr', 'asr']) OPS[n] = () => ({ srcs: rep(2, isrc), mods: {} });
for (const n of ['iadd', 'isub', 'imul']) OPS[n] = () => ({ srcs: rep(2, isrc), mods: { shift: rnd(5) } });
for (const n of ['imadd', 'imsub']) OPS[n] = () => ({ srcs: rep(3, isrc), mods: { shift: rnd(5) } });
for (const n of ['mov', 'not']) OPS[n] = () => ({ srcs: [isrc()], mods: {} });
for (const n of ['u8_to_f', 's8_to_f', 'u16_to_f', 's16_to_f', 'u32_to_f', 's32_to_f']) OPS[n] = () => ({ srcs: [isrc()], mods: {} });
OPS.fcsel = () => ({ srcs: [fsrc(), fsrc(), isrc(), isrc()], mods: { condition: pick(FC) } }); OPS.icsel = () => ({ srcs: rep(4, isrc), mods: { condition: pick(IC) } });
OPS.ldimm32 = () => ({ srcs: [], mods: {}, imms: { imm: rnd(4294967296) } }); OPS.mfsr = () => ({ srcs: [], mods: { sr: 'x' } });
let ok = 0, bad = 0;
for (const [name, mk] of Object.entries(OPS)) {
  let fail = null, ran = 0;
  for (let k = 0; k < R && !fail; k++) {
    const I = { name, imms: {}, ...mk(), dests: [{ kind: 'reg', value: rnd(120) * 2, size32: rnd(2) }] }, f = jit(I); if (!f) continue; ran++;
    const uni = new Uint16Array(512); fill(uni); const live = pick([0xffffffff, 1, 0x80000001, rnd(4294967296)]), mk2 = () => new SimdGroup({ code: new Uint8Array(4), uniforms: uni, lanesActive: live, sr: (n, l) => l * 0x12345 });
    const A = mk2(), B = mk2(); fill(A.file); B.file.set(A.file);
    A.exec(I); f(B.file, B.uni, B.execMask, B);
    // NaN payloads are not defined by the reference (JS engines may differ): compare NaN as NaN
    const D = I.dests[0], nan = (F, b) => (F[b + D.value + 1] & 0x7f80) === 0x7f80 && ((F[b + D.value + 1] & 0x7f) | F[b + D.value]) !== 0;
    if (D.size32) for (let b = 0; b < A.file.length; b += 256) if (nan(A.file, b) && nan(B.file, b)) A.file[b + D.value] = B.file[b + D.value] = A.file[b + D.value + 1] = B.file[b + D.value + 1] = 0x7fc0;
    const nanH = h => (h & 0x7c00) === 0x7c00 && (h & 0x3ff) !== 0;
    if (!D.size32) for (let i = D.value; i < A.file.length; i += 256) if (nanH(A.file[i]) && nanH(B.file[i])) A.file[i] = B.file[i] = 0x7e00;
    for (let i = 0; i < A.file.length && !fail; i++) if (A.file[i] !== B.file[i]) fail = JSON.stringify(I) + ` lane ${i >> 8} half ${i & 255}: ${A.file[i].toString(16)} vs ${B.file[i].toString(16)}`;
  }
  if (fail || !ran) { bad++; console.log('FAIL', name, fail || 'never compiled'); } else ok++;
}
// textures: every modelled format, twiddled and linear, odd sizes
const ram = new Uint8Array(1 << 22); for (let i = 0; i < ram.length; i++) ram[i] = rnd(256);
const mem = { bytes: (va, n) => ram.slice(Number(va), Number(va) + n), write: (va, d) => ram.set(d, Number(va)) };
const put = (at, v) => { for (let i = 0; i < 8; i++) ram[at + i] = Number((v >> BigInt(8 * i)) & 255n); };
for (const [ch, ty] of [[0x19, 5], [0x19, 4], [0x13, 5], [0x14, 0], [0, 0], [5, 0]]) for (const layout of [0, 1]) for (const [w, h] of [[128, 1], [129, 158], [900, 70], [7, 9], [40, 33]]) {
  const bpp = { 0x19: 8, 0x13: 4, 0x14: 4, 0: 1, 5: 2 }[ch], stride = Math.ceil(w * bpp / 16) * 16, addr = 0x10000n;
  put(0, BigInt(2 | layout << 4 | ch << 6 | ty << 12) | 0x60an << 15n | BigInt(w - 1) << 27n | BigInt(h - 1) << 41n); put(8, (addr >> 4n) << 2n | BigInt((stride - 16) >> 4) << 46n); put(16, 0n);
  const S = new G12Surface(mem, 0n, 'tex'); let fail = null; const out = [0, 0, 0, 0];
  for (const sw of [0n, 1n << 23n, 1n << 23n | 1n << 38n, 1n << 29n | 1n << 32n | 1n << 23n]) { const f = S.sampler(sw), pix = !!((sw >> 38n) & 1n);
    for (let k = 0; k < 60 && !fail; k++) { const u = (rnd(3000) / 1000 - 1) * (pix ? w : 1), v = (rnd(3000) / 1000 - 1) * (pix ? h : 1), r = S.sample(sw, u, v); f(u, v, out); if (r.some((x, i) => !Object.is(x, out[i]) && !(x !== x && out[i] !== out[i]))) fail = `sampler ${sw.toString(16)} at ${u},${v}: ${r} vs ${out}`; } }
  for (const swz of [0xc6n, 0x06n]) {      // BGRA, and BGR with alpha naming channel 0
    put(0, BigInt(2 | layout << 4 | ch << 6 | ty << 12) | swz << 15n | BigInt(w - 1) << 23n | BigInt(h - 1) << 37n); put(8, addr >> 4n | BigInt((stride - 16) >> 4) << 44n);
    const P = new G12Surface(mem, 0n, 'pbe'), t16 = new Uint16Array(4096); fill(t16); const keep = ram.slice();
    for (let by = 0; by * 32 < h; by++) for (let bx = 0; bx * 32 < w; bx++) {
      ram.set(keep); if (!P.writeHalfBlock(bx, by, t16, 0, 4)) continue; const a = ram.slice(); ram.set(keep);
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (bx * 32 + x < w && by * 32 + y < h) P.write(bx * 32 + x, by * 32 + y, [0, 1, 2, 3].map(c => HALF[t16[(y * 32 + x) * 4 + c]]));
      if (Buffer.compare(Buffer.from(a), Buffer.from(ram)) !== 0) fail = `block write ${bx},${by}`;
    }
  }
  if (fail) { bad++; console.log('FAIL texture', ch.toString(16) + ':' + ty, layout ? 'twiddled' : 'linear', w + 'x' + h, fail); } else ok++;
}
console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
