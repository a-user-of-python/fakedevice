// Browser shims for build/devices.js (embedded in docs/index.html by build_site.mjs; never loaded by Node).
// devices.js uses a handful of Node Buffer methods (GPT, ADT reg parsing) and require('fs'/'path') for the
// disk image. In the page there is no disk image (Apple's root filesystem is never hosted), so fs reports
// nothing and the NVMe namespace reads zeros; crypto is absent, so the SEP ROM model reports the image as
// unverifiable instead of checking its signature.
if (typeof Buffer === "undefined") {
  var Buffer = class Buffer extends Uint8Array {
    static alloc(n) { return new Buffer(n); }
    static from(v, enc) {
      if (typeof v === "string") {
        if (enc === "hex") { const b = new Buffer(v.length >> 1); for (let i = 0; i < b.length; i++) b[i] = parseInt(v.substr(i * 2, 2), 16); return b; }
        if (enc === "utf16le") { const b = new Buffer(v.length * 2); for (let i = 0; i < v.length; i++) { b[i * 2] = v.charCodeAt(i) & 0xFF; b[i * 2 + 1] = v.charCodeAt(i) >> 8; } return b; }
        if (enc === "latin1") { const b = new Buffer(v.length); for (let i = 0; i < v.length; i++) b[i] = v.charCodeAt(i) & 0xFF; return b; }
        const u = new TextEncoder().encode(v); const b = new Buffer(u.length); b.set(u); return b;
      }
      const b = new Buffer(v.length); b.set(v); return b;
    }
    static concat(list) { let n = 0; for (const x of list) n += x.length; const b = new Buffer(n); let o = 0; for (const x of list) { b.set(x, o); o += x.length; } return b; }
    get dv() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
    readBigUInt64LE(o = 0) { return this.dv.getBigUint64(o, true); }
    readUInt16BE(o = 0) { return this.dv.getUint16(o, false); }
    readUInt32BE(o = 0) { return this.dv.getUint32(o, false); }
    writeBigUInt64LE(v, o = 0) { this.dv.setBigUint64(o, BigInt.asUintN(64, BigInt(v)), true); return o + 8; }
    writeUInt16LE(v, o = 0) { this.dv.setUint16(o, v, true); return o + 2; }
    writeUInt32LE(v, o = 0) { this.dv.setUint32(o, v >>> 0, true); return o + 4; }
    write(s, o = 0) { for (let i = 0; i < s.length && o + i < this.length; i++) this[o + i] = s.charCodeAt(i) & 0xFF; return s.length; }
    copy(t, ts = 0, ss = 0, se = this.length) { const p = this.subarray(ss, se); t.set(p.subarray(0, Math.max(0, t.length - ts)), ts); return p.length; }
    equals(o) { if (o.length !== this.length) return false; for (let i = 0; i < o.length; i++) if (o[i] !== this[i]) return false; return true; }
  };
}
if (typeof require === "undefined") {
  var require = function (name) {
    if (name === "fs") return { existsSync: f => typeof __pageFiles !== "undefined" && f in __pageFiles,   // data files embedded by build_site.mjs
      readFileSync(f) { if (typeof __pageFiles !== "undefined" && f in __pageFiles) return __pageFiles[f]; throw new Error("no filesystem in the page"); }, writeFileSync() { throw new Error("no filesystem in the page"); } };
    if (name === "path") return { join: (...p) => p.join("/") };
    if (typeof __pageModules !== "undefined" && __pageModules[name]) {       // build/coproc.js, build/agx_hw.js (see build_site.mjs)
      const e = __pageModules[name]; if (!e.done) { e.done = true; const mod = { exports: {} }; e.fn(mod, mod.exports); e.exports = mod.exports; } return e.exports;
    }
    throw new Error(name + " is not available in the page");
  };
}
if (typeof __dirname === "undefined") { var __dirname = "."; }
