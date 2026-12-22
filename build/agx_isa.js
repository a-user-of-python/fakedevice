'use strict';
// Parts of this file (Bits, deposit, bitstring, exactOf, the element and operand handling) are rewritten in JavaScript from Mesa's
// src/asahi/isa/isa.py and gen-disasm.py: Copyright 2016 Intel Corporation, 2016 Broadcom, 2020 Collabora, Ltd., 2025 Valve Corporation.
// SPDX-License-Identifier for those parts: MIT (full text: THIRD-PARTY-NOTICES.md). The rest: see LICENSE.
// AGX shader ISA decoder. Reads build/agx/AGX2.xml (Mesa src/asahi/isa, MIT, Copyright 2025 Valve Corporation) as
// data and reimplements the meaning of Mesa's isa.py / gen-disasm.py in JS: bit ranges (negative = counted from the
// end of the long form), exact/zero match bits written MSB-first, groups with per-ins substitutions, operand
// encodings with cases. decode(buf, off) -> { name, len, dests, srcs, imms, mods } with operands resolved to
// { kind: 'reg'|'uniform'|'imm'|'fimm'|'cf'|'ts'|'ss', value, size32, size64, abs, neg, sx, count, hint, ... }.
const fs = require('fs');
const path = require('path');

// ---- tiny XML reader (the file is regular: elements, attributes, text, comments) ----
function parseXml(src) {
  src = src.replace(/<!--[\s\S]*?-->/g, '');
  const root = { tag: '#root', attrib: {}, children: [], text: '' };
  const stack = [root];
  const re = /<(\/?)([A-Za-z_][\w-]*)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[5] !== undefined) { stack[stack.length - 1].text += m[5]; continue; }
    if (m[1]) { stack.pop(); continue; }
    const attrib = {};
    m[3].replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { attrib[k] = v; });
    const el = { tag: m[2], attrib, children: [], text: '' };
    stack[stack.length - 1].children.push(el);
    if (!m[4]) stack.push(el);
  }
  return root.children[0];
}

// ---- bits ----
class Bits {
  constructor(spec) { this.ranges = spec ? spec.split(' ').map(r => { const [a, b] = r.includes(':') ? r.split(':').map(Number) : [Number(r), Number(r)]; return [a, b]; }) : []; }
  specialize(len) { const o = new Bits(); o.ranges = this.ranges.map(([a, b]) => [((a % len) + len) % len, ((b % len) + len) % len]); return o; }
  size() { return this.ranges.reduce((s, [a, b]) => s + b - a + 1, 0); }
  mask() { let m = 0n; for (const [a, b] of this.ranges) m |= ((1n << BigInt(b - a + 1)) - 1n) << BigInt(a); return m; }
  extract(x) { let acc = 0n, n = 0n; for (const [a, b] of this.ranges) { const sz = BigInt(b - a + 1); acc |= ((x >> BigInt(a)) & ((1n << sz) - 1n)) << n; n += sz; } return acc; }
}
function deposit(mask, value) { let acc = 0n, vi = 0n; for (let m = 0n; m < 128n; m++) if (mask & (1n << m)) { if (value & (1n << vi)) acc |= 1n << m; vi++; } return acc; }
function bitstring(s) { let v = 0n; const r = s.split('').reverse(); r.forEach((c, i) => { if (c === '1') v |= 1n << BigInt(i); else if (c !== '0') throw new Error('bad bitstring ' + s); }); return v; }
function exactOf(el, subst) {
  const mask = new Bits(el.attrib.bit).mask();
  let bits = 0n;
  if (el.tag !== 'zero') { let t = el.text.trim(); if (subst && t in subst) t = subst[t]; bits = bitstring(t); }
  return { mask, value: deposit(mask, bits) };
}

function load(file = path.join(__dirname, 'agx', 'AGX2.xml')) {
  const root = parseXml(fs.readFileSync(file, 'utf8'));
  const defs = {}, encodings = {}, enums = {}, instrs = [];
  const mkCase = el => {
    const c = { mask: 0n, value: 0n, kind: null, mods: [], props: {} };
    for (const ch of el.children) {
      if (ch.tag === 'exact' || ch.tag === 'zero') { const e = exactOf(ch, {}); c.mask |= e.mask; c.value |= e.value; }
      else if (ch.tag === 'immediate') c.kind = { name: ch.attrib.name, kind: ch.attrib.kind || 'int', bits: new Bits(ch.attrib.bit), shift: Number(ch.attrib.shift || 0) };
      else if (ch.tag === 'modifier') c.mods.push({ name: ch.attrib.name, kind: ch.attrib.kind || 'int', bits: new Bits(ch.attrib.bit) });
      else if (ch.tag === 'property') c.props[ch.attrib.name] = ch.text.trim() || '1';
    }
    return c;
  };
  for (const ch of root.children) {
    if (ch.tag === 'define') {
      const a = ch.attrib;
      if (a.src) defs[a.src] = { op: true, dest: false, kind: a.kind, bits: new Bits(a.bit) };
      else if (a.dest) defs[a.dest] = { op: true, dest: true, kind: a.kind, bits: new Bits(a.bit) };
      else if (a.modifier) defs[a.modifier] = { mod: true, name: a.modifier, kind: a.kind || 'int', bits: new Bits(a.bit), display: a.display || a.modifier };
      else if (a.immediate) defs[a.immediate] = { imm: true, name: a.immediate, kind: a.kind || 'int', bits: new Bits(a.bit), shift: Number(a.shift || 0) };
    } else if (ch.tag === 'encoding') {
      const base = mkCase(ch);
      const cases = ch.children.filter(c => c.tag === 'case').map(mkCase);
      encodings[ch.attrib.name] = cases.length ? cases.map(c => ({ mask: c.mask | base.mask, value: c.value | base.value, kind: c.kind || base.kind,
        mods: base.mods.concat(c.mods), props: Object.assign({}, base.props, c.props) })) : [base];
    } else if (ch.tag === 'enum') {
      const vals = {}; for (const v of ch.children) vals[Number(v.attrib.value)] = v.text.trim(); enums[ch.attrib.kind] = vals;
    } else if (ch.tag === 'ins') instrs.push(mkIns(ch, ch.attrib.name, ch.attrib.display, {}, defs));
    else if (ch.tag === 'group') for (const c of ch.children) if (c.tag === 'ins') instrs.push(mkIns(ch, c.attrib.name, c.attrib.display, c.attrib, defs));
  }
  return { encodings, enums, instrs };
}

function mkIns(xml, name, display, subst, defs) {
  const length = xml.attrib.length.split('/').map(Number);
  const longBits = length[length.length - 1] * 8;
  let mask = 0n, value = 0n; const mods = [], dests = [], srcs = [], imms = [];
  for (const el of xml.children) {
    if (el.tag === 'exact' || el.tag === 'zero') { const e = exactOf(el, subst); mask |= e.mask; value |= e.value; }
    else if (el.tag === 'immediate') imms.push({ name: el.attrib.name, kind: el.attrib.kind || 'int', bits: new Bits(el.attrib.bit), shift: Number(el.attrib.shift || 0) });
    else if (el.tag === 'src') srcs.push({ kind: el.attrib.kind, bits: new Bits(el.attrib.bit).specialize(longBits) });
    else if (el.tag === 'dest') dests.push({ kind: el.attrib.kind, bits: new Bits(el.attrib.bit).specialize(longBits) });
    else if (el.tag === 'modifier') mods.push({ name: el.attrib.name, kind: el.attrib.kind || 'int', bits: new Bits(el.attrib.bit) });
    else if (el.tag in defs) {
      const d = defs[el.tag];
      if (d.op) (d.dest ? dests : srcs).push({ kind: d.kind, bits: d.bits.specialize(longBits) });
      else if (d.mod) mods.push(d); else if (d.imm) imms.push(d);
    } else if (el.tag !== 'ins') throw new Error('unknown element ' + el.tag + ' in ' + name);
  }
  if (length.length > 1 && !mods.some(m => m.name === 'length')) mods.push(defs.length);
  const lm = mods.find(m => m.name === 'length');
  return { name, display: display || name, short: length[0], long: length[length.length - 1], lengthBit: lm ? lm.bits.ranges[0][0] : 0,
    mask, value, dests, srcs, imms, mods: mods.filter(m => m.name !== 'length') };
}

let ISA = null;
function isa() { return ISA || (ISA = load()); }

function readBits(buf, off, n) { let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(off + i < buf.length ? buf[off + i] : 0); return v; }

function operand(enc, v) {
  for (const c of isa().encodings[enc] || []) {
    if ((v & c.mask) !== c.value) continue;
    const o = {};
    if (c.kind) {
      let x = c.kind.bits.extract(v) << BigInt(c.kind.shift);
      if (c.kind.kind === 'signed') { const sz = BigInt(c.kind.bits.size() + c.kind.shift); if (x & (1n << (sz - 1n))) x -= 1n << sz; }
      o.kind = c.kind.name; o.value = Number(x);
    } else o.kind = 'none';
    for (const m of c.mods) {
      const x = Number(m.bits.extract(v));
      if (m.name === 'mask') { let n = 0; for (let b = x; b; b >>= 1) n += b & 1; o.count = n; o.mask = x; }
      else if (m.name === 'count') o.count = x || 4;
      else if (m.name === 'zx') o.sx = x ^ 1;
      else o[m.name] = x;
    }
    for (const [k, p] of Object.entries(c.props)) o[k] = isNaN(Number(p)) ? p : Number(p);
    return o;
  }
  return { kind: 'invalid', raw: v };
}

// Decode one instruction at buf[off]. Returns null if nothing matches.
function decode(buf, off = 0) {
  const raw = readBits(buf, off, 16);
  for (const I of isa().instrs) {
    const n = (raw >> BigInt(I.lengthBit)) & 1n ? I.long : I.short;
    const x = n >= 16 ? raw : raw & ((1n << BigInt(n * 8)) - 1n);
    if ((x & I.mask) !== I.value) continue;
    const out = { name: I.name, display: I.display, len: n, dests: [], srcs: [], imms: {}, mods: {} };
    for (const d of I.dests) out.dests.push(operand(d.kind, d.bits.extract(x)));
    for (const s of I.srcs) out.srcs.push(operand(s.kind, s.bits.extract(x)));
    for (const im of I.imms) {
      let v = im.bits.extract(x) << BigInt(im.shift || 0);
      if (im.kind === 'signed') { const sz = BigInt(im.bits.size() + (im.shift || 0)); if (v & (1n << (sz - 1n))) v -= 1n << sz; }
      out.imms[im.name] = Number(v);
    }
    for (const m of I.mods) { const v = Number(m.bits.extract(x)); out.mods[m.name] = (isa().enums[m.kind] && isa().enums[m.kind][v]) || v; }
    // r165: modes 4 and 5 are f_to_u16 / f_to_s16 in Mesa and applegpu (no reference case has them). A13 kernels use mode 5 with rounding to nearest even on integers made from thread numbers and take the
    // 32-bit result as a texture coordinate, so with that rounding it is the conversion to float; every float to integer conversion seen rounds toward zero.
    if (out.mods.round === 'rte' && (out.name === 'f_to_s16' || out.name === 'f_to_u16')) out.name = out.display = out.name === 'f_to_s16' ? 's16_to_f' : 'u16_to_f';
    return out;
  }
  return null;
}

function fmtOperand(o) {
  if (!o || o.kind === 'none') return '_';
  if (o.kind === 'imm') return String(o.value);
  if (o.kind === 'fimm') return 'f' + o.value;
  if (o.kind === 'cf' || o.kind === 'ts' || o.kind === 'ss') return o.kind + o.value;
  if (o.kind === 'invalid') return '?' + o.raw.toString(16);
  const size = o.size64 ? 64 : o.size32 ? 32 : 16;
  const p = o.kind === 'uniform' ? 'u' : 'r';
  const whole = o.value >> 1, part = o.value & 1;
  let s = size === 16 ? p + whole + 'lh'[part] : (size === 64 ? 'd' : '') + p + whole;
  if (o.count > 1) s += '..' + o.count;
  if (o.abs) s += '.abs'; if (o.neg) s += '.neg'; if (o.sx) s += '.sx';
  return s;
}
function disasm(buf, off = 0, end = buf.length) {
  const lines = [];
  while (off < end) {
    const d = decode(buf, off);
    if (!d) { lines.push(off.toString(16).padStart(4) + ': <unknown ' + buf[off].toString(16) + ' ' + (buf[off + 1] || 0).toString(16) + '>'); off += 2; continue; }
    const ops = d.dests.concat(d.srcs).map(fmtOperand).concat(Object.entries(d.imms).map(([k, v]) => k + '=' + v))
      .concat(Object.entries(d.mods).filter(([, v]) => v && v !== 'none').map(([k, v]) => k + (v === 1 ? '' : '=' + v)));
    lines.push(off.toString(16).padStart(4) + ': ' + d.display + ' ' + ops.join(', '));
    off += d.len;
    if (d.name === 'stop') break;
  }
  return lines.join('\n');
}


// ---- encoder (inverse of decode; used to build test shaders) ----
function deposit2(bits, v) { let out = 0n, n = 0n; for (const [a, b] of bits.ranges) { const sz = BigInt(b - a + 1); out |= ((v >> n) & ((1n << sz) - 1n)) << BigInt(a); n += sz; } return out; }
function encodeOperand(enc, o) {
  // o: { kind: 'reg'|'uniform'|'imm'|'fimm'|'cf'|..., value, size32, size64, count, mask, abs, neg, sx, hint }
  for (const c of isa().encodings[enc] || []) {
    if ((c.kind ? c.kind.name : 'none') !== (o.kind || 'none')) continue;
    let v = c.value;
    if (c.kind) v |= deposit2(c.kind.bits, BigInt(o.value >> c.kind.shift) & ((1n << BigInt(c.kind.bits.size())) - 1n));
    let okMods = true;
    for (const m of c.mods) {
      let x = 0;
      if (m.name === 'hint') x = o.hint || 1;
      else if (m.name === 'count') x = (o.count || 4) & 3;
      else if (m.name === 'zx') x = o.sx ? 0 : 1;
      else if (m.name === 'mask') x = o.mask !== undefined ? o.mask : ((1 << (o.count || 1)) - 1);
      else x = o[m.name] ? Number(o[m.name]) : 0;
      v |= deposit2(m.bits, BigInt(x));
    }
    for (const [k, p] of Object.entries(c.props)) if (k in o && String(o[k]) !== String(p)) okMods = false;
    if (okMods && (v & c.mask) === c.value) return v;
  }
  throw new Error('cannot encode ' + JSON.stringify(o) + ' as ' + enc);
}
// encode(name, { dests: [op], srcs: [op], imms: {name: v}, mods: {name: v or enum label} }) -> Buffer
function encode(name, f = {}) {
  const I = isa().instrs.find(i => i.name === name); if (!I) throw new Error('no instruction ' + name);
  const n = I.long; let x = I.value;
  if (I.long !== I.short) x |= 1n << BigInt(I.lengthBit);
  (f.dests || []).forEach((o, k) => { x |= deposit2(I.dests[k].bits, encodeOperand(I.dests[k].kind, o)); });
  (f.srcs || []).forEach((o, k) => { x |= deposit2(I.srcs[k].bits, encodeOperand(I.srcs[k].kind, o)); });
  for (const im of I.imms) if (f.imms && im.name in f.imms) x |= deposit2(im.bits, BigInt.asUintN(im.bits.size(), BigInt(f.imms[im.name] >> (im.shift || 0))));
  for (const m of I.mods) if (f.mods && m.name in f.mods) {
    let v = f.mods[m.name];
    if (typeof v === 'string') { const e = isa().enums[m.kind]; const k = e && Object.keys(e).find(k => e[k] === v); if (k === undefined) throw new Error('enum ' + v); v = Number(k); }
    x |= deposit2(m.bits, BigInt(v));
  }
  const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn); return b;
}

module.exports = { isa, decode, disasm, fmtOperand, Bits, readBits, encode, encodeOperand, parseXml };
