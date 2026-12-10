'use strict';
// Unpacks AGX command/state structures described by build/agx/cmdbuf.xml (Mesa src/asahi/genxml, MIT): Texture,
// Sampler, PBE, PPP/VDM/CDM words, USC words. unpack('Texture', bytes) -> { Width: .., Layout: 'Twiddled', ... }.
// Field start is a bit number or "word:bit"; modifiers minus(n), shr(n), log2 are applied; enum types give names.
// Mesa documents G13+ (M1); G12 (A13) layouts are unverified until checked against captured command streams.
const fs = require('fs'), path = require('path');
const { parseXml } = require('./agx_isa.js');
let DB = null;
function db() {
  if (DB) return DB;
  const root = parseXml(fs.readFileSync(path.join(__dirname, 'agx', 'cmdbuf.xml'), 'utf8'));
  const enums = {}, structs = {};
  for (const el of root.children) {
    if (el.tag === 'enum') { const m = {}; for (const v of el.children) m[Number(v.attrib.value)] = v.attrib.name; enums[el.attrib.name] = m; }
    if (el.tag === 'struct') structs[el.attrib.name] = { size: Number(el.attrib.size), fields: el.children.filter(f => f.tag === 'field').map(f => {
      const s = f.attrib.start; const start = s.includes(':') ? Number(s.split(':')[0]) * 32 + Number(s.split(':')[1]) : Number(s);
      return { name: f.attrib.name, start, size: Number(f.attrib.size), type: f.attrib.type, modifier: f.attrib.modifier || '', def: f.attrib.default };
    }) };
  }
  return (DB = { enums, structs });
}
function bitsOf(buf, start, size) { let v = 0n; for (let i = 0; i < size; i++) { const b = start + i; if (buf[b >> 3] & (1 << (b & 7))) v |= 1n << BigInt(i); } return v; }
function unpack(name, buf, off = 0) {
  const S = db().structs[name]; if (!S) throw new Error('no struct ' + name);
  const b = buf.subarray ? buf.subarray(off, off + S.size) : buf.slice(off, off + S.size);
  const out = {};
  for (const f of S.fields) {
    let v = bitsOf(b, f.start, f.size);
    const m = /^(\w+)\((\d*)\)$/.exec(f.modifier);
    if (m && m[1] === 'minus') v += BigInt(m[2]); else if (m && m[1] === 'shr') v <<= BigInt(m[2]); else if (f.modifier === 'log2' || (m && m[1] === 'log2')) v = 1n << v;
    if (f.type === 'bool') out[f.name] = v !== 0n;
    else if (f.type === 'float') { const dv = new DataView(new ArrayBuffer(4)); dv.setUint32(0, Number(v)); out[f.name] = dv.getFloat32(0); }
    else if (db().enums[f.type]) out[f.name] = db().enums[f.type][Number(v)] !== undefined ? db().enums[f.type][Number(v)] : Number(v);
    else out[f.name] = v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
  }
  return out;
}
module.exports = { unpack, db };
