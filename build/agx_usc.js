'use strict';
// AGX shader core (USC) interpreter: runs one SIMD group (32 lanes) of a shader decoded by build/agx_isa.js.
// Register file: per lane 256 16-bit halves (r0l = half 0, r0h = half 1, r0 (32-bit) = halves 0..1). Uniforms are
// shared (512 halves). Control flow follows the hardware nesting counter in r0l (Mesa agx_opt_empty_else.c):
// a lane executes iff r0l == 0; if_* / else_* / while_* / pop_exec update it; jmp_none / jmp_any test it.
// Semantics come from the Mesa compiler's use of each opcode. Anything not modelled throws
// AgxUnimplemented with the opcode name, so a gap shows up instead of silently wrong output.
// Unverified (logged in STAGE5-LOG r103): memory index scaling (index * element size << shift), while_* edge cases,
// G12 vs G13 encoding differences.
const { decode } = require('./agx_isa.js');
const { makeJit } = require('./agx_jit.js');

class AgxUnimplemented extends Error {}
const LANES = 32;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const bitsToF = b => { u32[0] = b >>> 0; return f32[0]; };
const fToBits = f => { f32[0] = f; return u32[0]; };
function halfToFSlow(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  if (e === 0) return s * m * 2 ** -24; if (e === 31) return m ? NaN : s * Infinity; return s * (1 + m / 1024) * 2 ** (e - 15);
}
const HALF = new Float64Array(65536); for (let i = 0; i < 65536; i++) HALF[i] = halfToFSlow(i);   // every half value, exact
const halfToF = h => HALF[h & 0xffff];
function fToHalf(f) {
  const b = fToBits(f), s = (b >>> 16) & 0x8000, e = ((b >>> 23) & 255) - 127 + 15, m = b & 0x7fffff;
  if (((b >>> 23) & 255) === 255) return s | 0x7c00 | (m ? 0x200 : 0);
  if (e >= 31) return s | 0x7c00; if (e <= 0) return s | Math.min(0x400, Math.round(Math.abs(f) / 2 ** -24));   // subnormal (0x400 = smallest normal)
  let r = s | (e << 10) | (m >> 13); const rem = m & 0x1fff; if (rem > 0x1000 || (rem === 0x1000 && (r & 1))) r++; return r;
}
function minifloat(imm) { const s = imm & 0x80 ? -1 : 1, e = (imm & 0x70) >> 4, m = imm & 15; return e ? s * (m | 16) * 2 ** (e - 7) : s * m * 2 ** -6; }
const fround = Math.fround;

const SCRATCH = 4096;                            // bytes of scratch memory per thread that this model keeps
const REGPOOL = [];                              // register files of finished groups, reused (release())
const DECODED = new WeakMap();                   // code buffer -> pc -> decoded instruction (programs are immutable while a job runs)
const jit = makeJit({ HALF, fToHalf, minifloat });
const sinFold = a => a < 1 ? a : a < 3 ? 2 - a : a - 4;
const STORES = new Set(['store', 'lstore', 'imgw', 'imgwblk', 'st_tile', 'st_var']);
const signedCond = c => c[0] === 's' || c === 'nseq';
class SimdGroup {
  // mem: { read(addr: bigint, n) -> BigInt little-endian, write(addr, n, value: bigint) }
  constructor({ code, pc = 0, mem, uniforms, sr = () => 0, tile, block, varyings, vary, sample, imageWrite, groupHooks, local = null, helpers = 0, quad = false, lanesActive = 0xffffffff }) {
    this.imageWrite = imageWrite; this.scratch = null; this.local = local; this.helpers = helpers; this.quad = quad;
    this.sample = sample; this.code = code; this.pc = pc; this.mem = mem; this.sr = sr; this.tile = tile; this.block = block; this.varyings = varyings; this.vary = vary;
    // groupHooks (optional): { iter, sample, tile } taking (G, I), which do an I/O instruction for all active lanes at once.
    this.hooks = groupHooks;
    if (REGPOOL.length) { this.regs = REGPOOL.pop(); this.file = this.regs.file; this.file.fill(0); }
    else { const file = this.file = new Uint16Array(LANES * 256); this.regs = Array.from({ length: LANES }, (_, l) => file.subarray(l * 256, l * 256 + 256)); this.regs.file = file; }
    this.uni = uniforms || new Uint16Array(512);
    this.live = lanesActive >>> 0;               // lanes that exist at all (dispatch size)
    this.execMask = this.live;                       // execution mask: changed only by control-flow instructions
    this.steps = 0; this.trace = null;
  }
  // The hardware keeps the execution mask itself; control-flow instructions update r0l and the mask together. A plain
  // write to r0l (G12 programs without control flow use it as a normal register, capture 4 preshader) must not mask
  // the lane, so the mask is recomputed from r0l only after control flow (r138; was r0l == 0 on every instruction).
  active(l) { return ((this.execMask >>> l) & 1) === 1; }
  syncExec() { let m = 0; for (let l = 0; l < LANES; l++) if (((this.live >>> l) & 1) && this.regs[l][0] === 0) m |= 1 << l; this.execMask = m >>> 0; }
  // ---- operand access ----
  getHalves(l, o, n) {                            // n halves starting at operand o
    const src = o.kind === 'uniform' ? this.uni : this.regs[l];
    let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 16n) | BigInt(src[o.value + i] | 0); return v;
  }
  read(l, o, want) {                              // integer read; want = 16 | 32 | 64 result width
    if (o.kind === 'imm') return BigInt(o.value);
    if (o.kind === 'none' || o.kind === undefined) return 0n;
    const size = o.size64 ? 64 : o.size32 ? 32 : 16;
    let v = this.getHalves(l, o, size / 16);
    if (size === 16 && want > 16 && o.sx) v = BigInt.asIntN(16, v) & ((1n << BigInt(want)) - 1n);
    if (size === 32 && want > 32 && o.sx) v = BigInt.asIntN(32, v) & ((1n << 64n) - 1n);
    return v;
  }
  readF(l, o) {                                   // float read with abs/neg
    let f;
    if (o.kind === 'fimm') f = minifloat(o.value);
    else if (o.kind === 'imm') f = o.value;      // integer immediates in float slots are rare; treat literally
    else { const src = o.kind === 'uniform' ? this.uni : this.regs[l], v = o.value; f = o.size32 ? bitsToF((src[v] | src[v + 1] << 16) >>> 0) : halfToF(src[v]); }   // Number path (no BigInt)
    if (o.abs) f = Math.abs(f); if (o.neg) f = -f; return f;
  }
  write(l, o, v, width) {                         // integer write of the destination's size
    if (!o || o.kind === 'none') return;
    const size = o.size64 ? 64 : o.size32 ? 32 : 16; v = BigInt.asUintN(size, BigInt(v));
    const dst = o.kind === 'uniform' ? this.uni : this.regs[l];
    for (let i = 0; i < size / 16; i++) dst[o.value + i] = Number((v >> BigInt(16 * i)) & 0xffffn);
  }
  writeF(l, o, f, sat) {
    if (sat) f = Number.isNaN(f) ? 0 : Math.min(1, Math.max(0, f));
    if (!o || o.kind === 'none') return;
    const dst = o.kind === 'uniform' ? this.uni : this.regs[l];
    if (o.size32) { const b = fToBits(fround(f)); dst[o.value] = b & 0xffff; dst[o.value + 1] = b >>> 16; } else dst[o.value] = fToHalf(f);
  }
  dsize(o) { return o.size64 ? 64 : o.size32 ? 32 : 16; }

  // ---- run ----
  run(maxSteps = 1e6) {
    while (this.steps++ < maxSteps) {
      let dc = DECODED.get(this.code); if (!dc) { dc = new Map(); DECODED.set(this.code, dc); }
      let I = dc.get(this.pc); if (I === undefined) { I = decode(this.code, this.pc); if (I) I.fast = jit(I); dc.set(this.pc, I); }   // decoded once per program
      // G12 (A13) ends every program with the 16-bit word 0x0108 where Mesa's G13 stop is 0x0088 (capture 4, r138:
      // all 7 shader heap allocations end in it, followed by padding). Treated as stop.
      if (!I && this.code[this.pc] === 0x08 && this.code[this.pc + 1] === 0x01) return 'stop';
      if (!I) throw new AgxUnimplemented('undecodable at ' + this.pc.toString(16));
      if (this.trace) this.trace(this.pc, I);
      if (I.fast !== null) { I.fast(this.file, this.uni, this.execMask, this); this.pc += I.len; continue; }
      const next = this.pc + I.len;
      let r; if (this.helpers && STORES.has(I.name)) { const e = this.execMask; this.execMask = (e & ~this.helpers) >>> 0; r = this.exec(I); this.execMask = e; } else r = this.exec(I);   // helper pixels store nothing (r167)
      if (r === 'stop' || r === 'barrier') return r;
      this.pc = typeof r === 'number' ? r : next;
    }
    return 'steps';
  }
  release() { if (this.regs && REGPOOL.length < 8) REGPOOL.push(this.regs); this.regs = this.file = null; }   // call when the group's registers are no longer read
  forLanes(f) { for (let l = 0; l < LANES; l++) if (this.active(l)) f(l); }
  // Operand of an integer compare: a signed condition extends a 16-bit register by its sign (applegpu icompare_thread), without an sx flag on the operand (r168).
  readC(l, o, cond) { const v = this.read(l, o, 32); return signedCond(cond) && (o.kind === 'reg' || o.kind === 'uniform') && !o.size32 && !o.size64 ? BigInt.asUintN(32, BigInt.asIntN(16, v)) : v; }
  icmp(cond, a, b, w) {
    const sa = BigInt.asIntN(w, a), sb = BigInt.asIntN(w, b);
    switch (cond) {
      case 'ieq': case 'seq': return a === b; case 'ine': case 'nseq': return a !== b;
      case 'ult': return a < b; case 'ugt': return a > b; case 'ugte': return a >= b; case 'ulte': return a <= b;
      case 'slt': return sa < sb; case 'sgt': return sa > sb; case 'sgte': return sa >= sb; case 'slte': return sa <= sb;
    }
    throw new AgxUnimplemented('icond ' + cond);
  }
  fcmp(cond, a, b) {
    const neg = cond.startsWith('fn'); const c = neg ? 'f' + cond.slice(2) : cond; let r;
    switch (c) {
      case 'feq': r = a === b; break; case 'flt': r = a < b; break; case 'fgt': r = a > b; break;
      case 'fgte': r = a >= b; break; case 'flte': r = a <= b; break;
      case 'fltn': r = a < b || Number.isNaN(a) || Number.isNaN(b); break;   // "n" = unordered-true variants
      case 'fgtn': r = a > b || Number.isNaN(a) || Number.isNaN(b); break;
      case 'fgten': r = a >= b || Number.isNaN(a) || Number.isNaN(b); break;
      default: throw new AgxUnimplemented('fcond ' + cond);
    }
    return neg ? !r : r;
  }
  exec(I) {
    const n = I.name, D = I.dests[0], S = I.srcs, M = I.mods, IM = I.imms;
    const sat = !!M.saturate;
    const ibin = f => this.forLanes(l => { const w = this.dsize(D); this.write(l, D, f(this.read(l, S[0], w), this.read(l, S[1], w), w, l), w); });
    const fbin = f => this.forLanes(l => this.writeF(l, D, f(this.readF(l, S[0]), this.readF(l, S[1])), sat));
    const fun = f => this.forLanes(l => this.writeF(l, D, f(this.readF(l, S[0])), sat));
    const shiftOf = () => BigInt(typeof M.shift === 'number' ? M.shift : (String(M.shift).match(/\d+/) || [0])[0]);
    switch (n) {
      case 'stop': return 'stop';
      case 'trap': throw new AgxUnimplemented('trap at ' + this.pc.toString(16));
      case 'ldimm16': case 'ldimm32': this.forLanes(l => this.write(l, D, BigInt(IM.imm >>> 0))); return;
      case 'mfsr': this.forLanes(l => this.write(l, D, BigInt(this.sr(M.sr, l) >>> 0))); return;
      case 'mov': case 'mov_a': case 'uniform_store': this.forLanes(l => this.write(l, D, this.read(l, S[0], this.dsize(D)))); return;
      case 'not': case 'not_a': this.forLanes(l => this.write(l, D, ~this.read(l, S[0], this.dsize(D)))); return;
      case 'iadd': case 'isub': case 'imadd': case 'imsub': case 'imul':
        this.forLanes(l => {
          const w = this.dsize(D);
          let r;
          if (n === 'iadd' || n === 'isub') { const b = this.read(l, S[1], w) << shiftOf(); r = n === 'iadd' ? this.read(l, S[0], w) + b : this.read(l, S[0], w) - b; }
          else { const p = this.read(l, S[0], w) * this.read(l, S[1], w); if (n === 'imul') r = p; else { const c = this.read(l, S[2], w) << shiftOf(); r = n === 'imadd' ? p + c : c - p; } }
          if (sat) { const max = (1n << BigInt(w)) - 1n; r = r < 0n ? 0n : r > max ? max : r; }
          this.write(l, D, r);
        }); return;
      case 'fadd': fbin((a, b) => fround(a + b)); return;
      case 'fmul': fbin((a, b) => fround(a * b)); return;
      case 'hadd': fbin((a, b) => a + b); return;
      case 'hmul': fbin((a, b) => a * b); return;
      case 'ffma': case 'hfma': this.forLanes(l => this.writeF(l, D, fround(this.readF(l, S[0]) * this.readF(l, S[1]) + this.readF(l, S[2])), sat)); return;
      case 'floor': fun(Math.floor); return; case 'ceil': fun(Math.ceil); return; case 'trunc': fun(Math.trunc); return;
      case 'rint': fun(x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : r; }); return;
      case 'rcp': fun(x => 1 / x); return; case 'rsqrt': fun(x => 1 / Math.sqrt(x)); return;
      case 'log2': fun(Math.log2); return; case 'exp2': fun(x => 2 ** x); return;
      // sine in two steps (r163; applegpu's sin_pt_1 and sin_pt_2, same opcodes): sinr folds an angle in quarter turns, 0 to 4, into -1..1; sinc gives sin(pi/2 * r) / r. Their product is the sine
      case 'sinr': fun(sinFold); return; case 'sinc': fun(r => r === 0 ? Math.PI / 2 : Math.sin(r * Math.PI / 2) / r); return;
      case 'and': ibin((a, b) => a & b); return; case 'or': ibin((a, b) => a | b); return; case 'xor': ibin((a, b) => a ^ b); return;
      case 'nor': ibin((a, b) => ~(a | b)); return; case 'xnor': ibin((a, b) => ~(a ^ b)); return; case 'nand': ibin((a, b) => ~(a & b)); return;
      case 'andn1': ibin((a, b) => ~a & b); return; case 'andn2': ibin((a, b) => a & ~b); return;
      case 'orn1': ibin((a, b) => ~a | b); return; case 'orn2': ibin((a, b) => a | ~b); return;
      case 'zero': ibin(() => 0n); return; case 'one': ibin(() => -1n); return;
      case 'shl': ibin((a, b, w) => a << (b & BigInt(w - 1))); return;
      case 'shr': ibin((a, b, w) => BigInt.asUintN(w, a) >> (b & BigInt(w - 1))); return;
      case 'asr': this.forLanes(l => { const w = this.dsize(D); this.write(l, D, BigInt.asIntN(w, this.read(l, S[0], w)) >> (this.read(l, S[1], w) & BigInt(w - 1))); }); return;
      case 'popcnt': this.forLanes(l => { let v = this.read(l, S[0], 32), c = 0n; while (v) { c += v & 1n; v >>= 1n; } this.write(l, D, c); }); return;
      case 'bitrev': this.forLanes(l => { const w = this.dsize(D); let v = this.read(l, S[0], w), r = 0n; for (let i = 0; i < w; i++) { r = (r << 1n) | (v & 1n); v >>= 1n; } this.write(l, D, r); }); return;
      case 'ffs': this.forLanes(l => { const v = this.read(l, S[0], 32); let i = 0n; if (!v) i = -1n; else while (!((v >> i) & 1n)) i++; this.write(l, D, i); }); return;
      case 'bfeil': case 'extr': this.forLanes(l => {    // extract: (src1:src0 >> src2) & mask(bitmask); bitmask 0 = 32
        const lo = this.read(l, S[0], 32), hi = n === 'extr' ? this.read(l, S[1], 32) : 0n, sh = this.read(l, S[n === 'extr' ? 2 : 1], 32) & 63n;
        const width = BigInt(IM.bitmask || 32); this.write(l, D, (((hi << 32n) | lo) >> sh) & ((1n << width) - 1n));
      }); return;
      case 'bfi': this.forLanes(l => { const w = this.dsize(D), base = this.read(l, S[0], w), ins = this.read(l, S[1], w), sh = this.read(l, S[2], w) & 31n; const m = ((1n << BigInt(IM.bitmask || 32)) - 1n) << sh; this.write(l, D, (base & ~m) | ((ins << sh) & m)); }); return;
      case 'u32_to_f': case 'u16_to_f': case 'u8_to_f': case 's32_to_f': case 's16_to_f': case 's8_to_f':
        this.forLanes(l => { const bits = n[1] === '3' ? 32 : n[1] === '1' ? 16 : 8; let v = this.read(l, S[0], 32) & ((1n << BigInt(bits)) - 1n); if (n[0] === 's') v = BigInt.asIntN(bits, v); this.writeF(l, D, Number(v)); }); return;
      case 'f_to_u32': case 'f_to_s32': case 'f_to_u16': case 'f_to_s16':
        this.forLanes(l => { let f = this.readF(l, S[0]); f = M.round === 'rte' ? Math.round(f) : Math.trunc(f); const bits = n.endsWith('32') ? 32 : 16;
          const lo = n[5] === 's' ? -(2 ** (bits - 1)) : 0, hi = n[5] === 's' ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
          this.write(l, D, BigInt(Number.isNaN(f) ? 0 : Math.min(hi, Math.max(lo, f)))); }); return;
      case 'dfdx': case 'dfdy': {                         // difference to the neighbour in a 2x2 quad (r167): lanes 4q + dx + 2dy
        if (!this.quad) throw new AgxUnimplemented(n + ' outside a quad'); const bit = n === 'dfdx' ? 1 : 2, v = new Float64Array(LANES); for (let l = 0; l < LANES; l++) v[l] = this.readF(l, S[0]);
        this.forLanes(l => this.writeF(l, D, v[l | bit] - v[l & ~bit], sat)); return;
      }
      case 'icsel': this.forLanes(l => { const w = this.dsize(D); const c = this.icmp(M.condition, this.readC(l, S[0], M.condition), this.readC(l, S[1], M.condition), 32);
        this.write(l, D, this.read(l, c ? S[2] : S[3], w)); }); return;
      case 'fcsel': this.forLanes(l => { const w = this.dsize(D); const c = this.fcmp(M.condition, this.readF(l, S[0]), this.readF(l, S[1]));
        this.write(l, D, this.read(l, c ? S[2] : S[3], w)); }); return;
      // ---- control flow: nesting counter in r0l (half 0); live lanes only ----
      case 'if_icmp': case 'if_fcmp': case 'else_icmp': case 'else_fcmp': case 'while_icmp': case 'while_fcmp': {
        const nest = IM.nest | 0, isF = n.endsWith('fcmp');
        for (let l = 0; l < LANES; l++) {
          if (!((this.live >>> l) & 1)) continue;
          const R = this.regs[l];
          const cond = () => isF ? this.fcmp(M.cond, this.readF(l, S[0]), this.readF(l, S[1])) : this.icmp(M.cond, this.readC(l, S[0], M.cond), this.readC(l, S[1], M.cond), 32);
          if (n.startsWith('if')) { if (R[0] === 0) { if (!cond()) R[0] = nest; } else R[0] += nest; }
          else if (n.startsWith('else')) { if (R[0] === 0) R[0] = nest; else if (R[0] === nest) R[0] = cond() ? 0 : nest; }
          else { if (R[0] === 0 && !cond()) R[0] = nest; }                    // while: lanes failing the test leave
        }
        this.syncExec(); return;
      }
      case 'pop_exec': { const k = IM.nest | 0; for (let l = 0; l < LANES; l++) if ((this.live >>> l) & 1) { const R = this.regs[l]; R[0] = R[0] > k ? R[0] - k : 0; } this.syncExec(); return; }
      case 'jmp_none': case 'jmp_any': {
        let any = false; for (let l = 0; l < LANES; l++) if (this.active(l)) { any = true; break; }
        if ((n === 'jmp_none') !== any) return this.pc + IM.offset;
        return;
      }
      case 'call': case 'jmp_incomplete': throw new AgxUnimplemented(n);
      case 'barrier': if (this.local) { this.pc += I.len; return 'barrier'; } return;   // threadgroup barrier: the caller runs the other SIMD groups up to it first (r165)
      case 'wait': case 'memory_barrier': case 'memory_barrier_2': case 'memory_barrier_3': case 'device_barrier_1': case 'device_barrier_2':
      case 'image_barrier_1': case 'image_barrier_2': case 'image_barrier_3': case 'image_barrier_4': case 'flush_memory_to_texture':
      case 'unknown_barrier_1': case 'unknown_barrier_2': case 'pixwait': case 'pixrel': case 'no_var':
        return;                                         // single group, in-order memory: nothing to wait for
      // ---- device memory ----
      case 'load': case 'store': {
        const fmt = M.format, mask = typeof M.mask === 'string' ? M.mask : 'x';
        const comps = mask === 'none' ? [] : [...mask].map(c => 'xyzw'.indexOf(c));
        const esz = { i8: 1, u8norm: 1, s8norm: 1, srgba8: 1, i16: 2, f16: 2, u16norm: 2, s16norm: 2, i32: 4 }[fmt];
        if (!esz) throw new AgxUnimplemented(n + ' format ' + fmt);
        const reg = I.name === 'load' ? D : S[0], base = S[I.name === 'load' ? 0 : 1], idx = S[I.name === 'load' ? 1 : 2];
        const rsz = fmt === 'i32' ? 2 : 1;                                   // register halves per component
        // Address bits 27..28 = 2 (r157): the thread's own scratch memory at the index, no base register (1 = uniform base, 0 = register base). Seen in VideoToolbox's
        // kernel, whose threads all store at the same few offsets and read them back as other types (four u8norm in, one i32 out).
        if (((this.code[this.pc + 3] >> 3) & 3) === 2) {
          const M8 = this.scratch || (this.scratch = new Uint8Array(LANES * SCRATCH)), sh = Number(shiftOf());
          this.forLanes(l => {
            const F = this.regs[l], at = Number(BigInt.asIntN(32, this.read(l, idx, 32))) * esz * 2 ** sh;
            for (let k = 0; k < comps.length; k++) {
              const o = at + comps[k] * esz, q = l * SCRATCH + o, r = reg.value + k * rsz; if (o < 0 || o + esz > SCRATCH) throw new AgxUnimplemented('scratch offset ' + o);
              if (n === 'store') { let v = rsz === 2 ? (F[r] | F[r + 1] << 16) >>> 0 : F[r]; if (fmt === 'u8norm') { const f = halfToF(v); v = f > 0 ? Math.round(Math.min(1, f) * 255) : 0; } for (let b = 0; b < esz; b++) M8[q + b] = v >>> (8 * b); }
              else { let v = 0; for (let b = esz - 1; b >= 0; b--) v = (v << 8 | M8[q + b]) >>> 0; if (fmt === 'u8norm') v = fToHalf(v / 255); F[r] = v; if (rsz === 2) F[r + 1] = v >>> 16; }
            }
          }); return;
        }
        this.forLanes(l => {
          const b = base.kind === 'uniform' || base.kind === 'reg' ? this.getHalves(l, base, 4) : BigInt(base.value || 0);
          const addr0 = b + ((BigInt.asIntN(32, this.read(l, idx, 32)) * BigInt(esz)) << shiftOf());
          comps.forEach((c, k) => {
            const a = addr0 + BigInt(c * esz), r = { kind: reg.kind, value: reg.value + k * rsz, size32: rsz === 2 };
            if (n === 'load') { let v = this.mem.read(a, esz); if (fmt === 'u8norm') v = BigInt(fToHalf(Number(v) / 255)); this.write(l, r, v); }
            else { let v = this.read(l, r, 32); if (fmt === 'u8norm') v = BigInt(Math.round(Math.min(1, Math.max(0, halfToF(Number(v)))) * 255)); this.mem.write(a, esz, v & ((1n << BigInt(8 * esz)) - 1n)); }
          });
        }); return;
      }
      // ---- threadgroup memory (r165) ----
      // base (bytes) + index * unit. Bits 40..46 hold the unit in components, which build/agx/AGX2.xml does not name. Read from the framework's 7-tap blur kernel (first boot, 2.46e11), which reads
      // two half4 at once in both ways: i32 x4 with unit 2 at base u6 and pixel index i (8 bytes a pixel), and i32 x4 with unit 4 at base u6 + 8i and index 1 (pixels i+2 and i+3).
      case 'lload': case 'lstore': {
        const M8 = this.local; if (!M8) throw new AgxUnimplemented(n + ' without threadgroup memory');
        const fmt = M.format, esz = { i8: 1, i16: 2, i32: 4 }[fmt]; if (!esz) throw new AgxUnimplemented(n + ' format ' + fmt);
        const ld = n === 'lload', reg = ld ? D : S[0], base = S[ld ? 0 : 1], idx = S[ld ? 1 : 2], comps = [...M.mask].map(c => 'xyzw'.indexOf(c)), rsz = esz === 4 ? 2 : 1, unit = (this.code[this.pc + 5] & 0x7f) * esz;
        if (!unit) throw new AgxUnimplemented(n + ' index unit 0');
        this.forLanes(l => {
          const F = this.regs[l], at = Number(this.read(l, base, 16)) + Number(BigInt.asIntN(16, this.read(l, idx, 16))) * unit;
          for (let k = 0; k < comps.length; k++) {
            const o = at + comps[k] * esz, r = reg.value + k * rsz; if (o < 0 || o + esz > M8.length) throw new AgxUnimplemented('threadgroup memory offset ' + o);
            if (ld) { let v = 0; for (let b = esz - 1; b >= 0; b--) v = (v << 8 | M8[o + b]) >>> 0; F[r] = v; if (rsz === 2) F[r + 1] = v >>> 16; }
            else { const v = rsz === 2 ? (F[r] | F[r + 1] << 16) >>> 0 : F[r]; for (let b = 0; b < esz; b++) M8[o + b] = v >>> (8 * b); }
          }
        }); return;
      }
      // ---- fragment I/O hooks (supplied by the caller: S6) ----
      case 'iter': case 'iterproj': case 'ldcf':
        if (!this.varyings) throw new AgxUnimplemented(n + ' without varyings');
        if (this.hooks && this.hooks.iter) { this.hooks.iter(this, I); return; }
        this.forLanes(l => this.varyings(this, l, I)); return;
      case 'smpf': case 'smpi':                          // texture sample: the caller's hook reads the texture (r141)
        if (!this.sample) throw new AgxUnimplemented(n + ' without textures');
        if (this.hooks && this.hooks.sample) { this.hooks.sample(this, I); return; }
        this.forLanes(l => this.sample(this, l, I)); return;
      case 'st_var':                                     // vertex output: srcs[0] = 32-bit value, srcs[1] = output slot (r139)
        if (!this.vary) throw new AgxUnimplemented(n + ' without vertex outputs');
        this.forLanes(l => this.vary(this, l, I)); return;
      case 'st_tile': case 'ld_tile':
        if (!this.tile) throw new AgxUnimplemented(n + ' without tile buffer');
        if (this.hooks && this.hooks.tile) { this.hooks.tile(this, I); return; }
        this.forLanes(l => this.tile(this, l, I)); return;
      case 'imgw':                                       // image write (compute, r157): the caller's hook stores one texel per lane
        if (!this.imageWrite) throw new AgxUnimplemented(n + ' without images');
        this.forLanes(l => this.imageWrite(this, l, I)); return;
      case 'imgwblk': {                                   // block image store (end-of-tile): the whole tile block at once,
        if (!this.block) throw new AgxUnimplemented(n + ' without block store');   // so it is done once per group, for the
        for (let l = 0; l < LANES; l++) if (this.active(l)) { this.block(this, l, I); return; }   // first active lane
        return;
      }
    }
    throw new AgxUnimplemented(n);
  }
}

module.exports = { SimdGroup, AgxUnimplemented, HALF, halfToF, fToHalf, minifloat, bitsToF, fToBits, LANES };
