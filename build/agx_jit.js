'use strict';
// AGX shader core, fast path: turns one decoded instruction (build/agx_isa.js) into a JS function that runs it for all 32 lanes
// of a SIMD group. build/agx_usc.js is the reference: this file must give bit-identical results, and every instruction or
// operand form it does not cover (64-bit values, saturating integers, control flow, memory) returns null and runs there.
// Why it is faster: no BigInt, operand kinds resolved once instead of per lane, and uniforms / immediates read once per group.
// A generated function takes (F, U, em, G): F = register file (lane << 8 | half), U = uniforms, em = execution mask.
// AGX_JIT=0 (Node) turns it off, for comparing the two.
const ENV = typeof process !== 'undefined' && process.env ? process.env : {};
const FCOND = {                                    // as fcmp() in agx_usc.js, NaN cases included
  feq: 'a===b', flt: 'a<b', fgt: 'a>b', fgte: 'a>=b', flte: 'a<=b',
  fltn: '(a<b||a!==a||b!==b)', fgtn: '(a>b||a!==a||b!==b)', fgten: '(a>=b||a!==a||b!==b)',
};
const ICOND = { ieq: 'a===b', seq: 'a===b', ine: 'a!==b', nseq: 'a!==b', ult: 'a<b', ugt: 'a>b', ugte: 'a>=b', ulte: 'a<=b',
  slt: '(a|0)<(b|0)', sgt: '(a|0)>(b|0)', sgte: '(a|0)>=(b|0)', slte: '(a|0)<=(b|0)' };
const IBIN = { and: 'a&b', or: 'a|b', xor: 'a^b', nor: '~(a|b)', xnor: '~(a^b)', nand: '~(a&b)', andn1: '~a&b', andn2: 'a&~b', orn1: '~a|b', orn2: 'a|~b', zero: '0', one: '-1' };
const FUN1 = { floor: 'Math.floor(a)', ceil: 'Math.ceil(a)', trunc: 'Math.trunc(a)', rcp: '1/a', rsqrt: '1/Math.sqrt(a)', log2: 'Math.log2(a)', exp2: '2**a',
  sinr: '(a<1?a:a<3?2-a:a-4)', sinc: '(a===0?Math.PI/2:Math.sin(a*Math.PI/2)/a)',
  rint: '(Math.abs(a%1)===0.5?2*Math.round(a/2):Math.round(a))' };

function makeJit({ HALF, fToHalf, minifloat }) {
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  const isReg = o => o.kind === 'reg', isUni = o => o.kind === 'uniform';
  class No extends Error {}                        // operand form left to the interpreter
  function compile(I) {
    if (ENV.AGX_JIT === '0') return null;
    const n = I.name, D = I.dests[0], S = I.srcs, M = I.mods, IM = I.imms, pre = [];
    // float source as an expression; lane-independent ones are evaluated once, before the loop
    const F = o => {
      let e, once = false;
      if (o.kind === 'fimm') { e = lit(minifloat(o.value)); once = true; }
      else if (o.kind === 'imm') { e = lit(o.value); once = true; }
      else if (isReg(o) || isUni(o)) {
        if (o.size64) throw new No();
        const at = k => isUni(o) ? `U[${o.value + k}]` : `F[b+${o.value + k}]`; once = isUni(o);
        e = o.size32 ? `(u32[0]=${at(0)}|${at(1)}<<16,f32[0])` : `HALF[${at(0)}]`;
      } else throw new No();
      if (o.abs) e = `Math.abs(${e})`; if (o.neg) e = `-(${e})`;
      if (once) { const v = 'c' + pre.length; pre.push(`const ${v}=${e};`); return v; }
      return e;
    };
    const lit = v => Object.is(v, -0) ? '-0' : `(${v})`;
    // integer source as an unsigned number; want = 16 | 32 (as read() in agx_usc.js: 16-bit sources sign-extend only with sx)
    const N = (o, want) => {
      if (o.kind === 'imm') { if (o.value < 0 || o.value > 0xffffffff) throw new No(); return `${o.value}`; }
      if (o.kind === 'none' || o.kind === undefined) return '0';
      if (!(isReg(o) || isUni(o)) || o.size64) throw new No();
      const at = k => isUni(o) ? `U[${o.value + k}]` : `F[b+${o.value + k}]`;
      let e = o.size32 ? `((${at(0)}|${at(1)}<<16)>>>0)` : want > 16 && o.sx ? `((${at(0)}<<16>>16)>>>0)` : at(0);
      if (isUni(o)) { const v = 'c' + pre.length; pre.push(`const ${v}=${e};`); return v; }
      return e;
    };
    const dst = () => { if (!D || !isReg(D) || D.size64) throw new No(); return D; };
    const W = e => { const d = dst(); return d.size32 ? `{const v=${e};F[b+${d.value}]=v;F[b+${d.value + 1}]=v>>>16;}` : `F[b+${d.value}]=${e};`; };
    const WF = e => {
      const d = dst(); let s = `let r=${e};`; if (M.saturate) s += 'r=r!==r?0:Math.min(1,Math.max(0,r));';
      return d.size32 ? `{${s}f32[0]=r;const v=u32[0];F[b+${d.value}]=v;F[b+${d.value + 1}]=v>>>16;}` : `{${s}F[b+${d.value}]=fToHalf(r);}`;
    };
    const w = D && D.size32 ? 32 : 16;
    const shift = () => typeof M.shift === 'number' ? M.shift : Number((String(M.shift).match(/\d+/) || [0])[0]);
    let body;
    try {
      if (n === 'ldimm16' || n === 'ldimm32') body = W(String(IM.imm >>> 0));
      else if (n === 'mfsr') { dst(); body = `{const v=G.sr(${JSON.stringify(M.sr)},l)>>>0;F[b+${D.value}]=v;${D.size32 ? `F[b+${D.value + 1}]=v>>>16;` : ''}}`; }
      else if (n === 'mov' || n === 'mov_a') body = W(N(S[0], w));
      else if (n === 'not' || n === 'not_a') body = W(`~${N(S[0], w)}`);
      else if (IBIN[n]) body = `{const a=${N(S[0], w)},b_=${N(S[1], w)};${W(IBIN[n].replace(/\bb\b/g, 'b_'))}}`;
      else if (n === 'shl' && !M.saturate) body = `{const a=${N(S[0], w)},s=${N(S[1], w)}&${w - 1};${W('a<<s')}}`;
      else if (n === 'shr' && !M.saturate) body = `{const a=${N(S[0], w)}${w === 16 ? '&65535' : ''},s=${N(S[1], w)}&${w - 1};${W('a>>>s')}}`;
      else if (n === 'asr') body = `{const a=${N(S[0], w)},s=${N(S[1], w)}&${w - 1};${W(w === 16 ? '(a<<16>>16)>>s' : '(a|0)>>s')}}`;
      else if (['iadd', 'isub', 'imul', 'imadd', 'imsub'].includes(n)) {
        if (M.saturate) return null;
        const sh = shift(); if (sh > 31) return null;
        const a = N(S[0], w), c = N(S[1], w);
        if (n === 'iadd') body = W(`(${a}|0)+(${c}<<${sh})|0`); else if (n === 'isub') body = W(`(${a}|0)-(${c}<<${sh})|0`);
        else if (n === 'imul') body = W(`Math.imul(${a},${c})`);
        else { const k = N(S[2], w); body = W(n === 'imadd' ? `Math.imul(${a},${c})+(${k}<<${sh})|0` : `(${k}<<${sh})-Math.imul(${a},${c})|0`); }
      }
      else if (n === 'fadd') body = WF(`Math.fround(${F(S[0])}+${F(S[1])})`);
      else if (n === 'fmul') body = WF(`Math.fround(${F(S[0])}*${F(S[1])})`);
      else if (n === 'hadd') body = WF(`${F(S[0])}+${F(S[1])}`);
      else if (n === 'hmul') body = WF(`${F(S[0])}*${F(S[1])}`);
      else if (n === 'ffma' || n === 'hfma') body = WF(`Math.fround(${F(S[0])}*${F(S[1])}+${F(S[2])})`);
      else if (FUN1[n]) body = `{const a=${F(S[0])};${WF(FUN1[n])}}`;
      else if (/^[us](8|16|32)_to_f$/.test(n)) {
        const bits = Number(n.match(/\d+/)[0]), v = N(S[0], 32), t = bits === 32 ? (n[0] === 's' ? `${v}|0` : `(${v})>>>0`) : n[0] === 's' ? `${v}<<${32 - bits}>>${32 - bits}` : `${v}&${2 ** bits - 1}`;
        body = `{const a=${t};${WF('a')}}`;
      }
      else if (n === 'fcsel') {
        const neg = M.condition.startsWith('fn'), c = FCOND[neg ? 'f' + M.condition.slice(2) : M.condition]; if (!c) return null;
        body = `{const a=${F(S[0])},b_=${F(S[1])};${W(`(${neg ? '!' : ''}(${c.replace(/\bb\b/g, 'b_')})?${N(S[2], w)}:${N(S[3], w)})`)}}`;
      }
      else if (n === 'icsel') {
        const c = ICOND[M.condition]; if (!c) return null;
        const sg = o => (M.condition[0] === 's' || M.condition === 'nseq') && (isReg(o) || isUni(o)) && !o.size32 && !o.size64 ? { ...o, sx: 1 } : o;   // as readC() in agx_usc.js
        body = `{const a=${N(sg(S[0]), 32)},b_=${N(sg(S[1]), 32)};${W(`(${c.replace(/\bb\b/g, 'b_')}?${N(S[2], w)}:${N(S[3], w)})`)}}`;
      }
      else return null;
    } catch (e) { if (e instanceof No) return null; throw e; }
    return new Function('HALF', 'fToHalf', 'f32', 'u32', `'use strict';return function ${n}(F,U,em,G){${pre.join('')}for(let l=0,b=0;l<32;l++,b+=256){if((em>>>l&1)===0)continue;${body}}}`)(HALF, fToHalf, f32, u32);
  }
  return compile;
}
module.exports = { makeJit };
