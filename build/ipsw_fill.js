// Completes a translator pack with the parts that are Apple's data and therefore are not in this repository: device-tree nodes and
// properties, and the static trust cache. Both come from the user's own IPSW:
//   Firmware/all_flash/DeviceTree.n104ap.im4p          (IM4P 'dtre')
//   Firmware/018-61920-016.dmg.trustcache              (IM4P 'trst')
// The pack only says WHICH nodes to take and what this machine changes in them (pack.fromIpsw, see PACK.md).
// fill(pack, deviceTreeBytes, trustCacheBytes): both are IM4P payloads, unwrapped and decompressed. Changes the pack in place.
const IpswFill = (function () {
  const FILES = { deviceTree: 'Firmware/all_flash/DeviceTree.n104ap.im4p', trustCache: 'Firmware/018-61920-016.dmg.trustcache' };
  const toHex = b => { let s = ''; for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; };
  // Flattened device tree: u32 property count, u32 child count, properties (32-byte name, u32 length, value padded to 4), children.
  function parseTree(b) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let o = 0;
    const cstr = (at, n) => { let s = ''; for (let i = 0; i < n && b[at + i]; i++) s += String.fromCharCode(b[at + i]); return s; };
    const node = () => {
      const np = dv.getUint32(o, true), nk = dv.getUint32(o + 4, true), n = { name: '', props: [], children: [] }; o += 8;
      for (let i = 0; i < np; i++) {
        const name = cstr(o, 32), len = dv.getUint32(o + 32, true) & 0x7fffffff; o += 36;
        if (o + len > b.length) throw new Error('device tree: a property runs past the end of the file');
        if (name === 'name') n.name = cstr(o, len); else n.props.push({ name, hex: toHex(b.subarray(o, o + len)) });
        o += (len + 3) & ~3;
      }
      for (let i = 0; i < nk; i++) n.children.push(node());
      return n;
    };
    return node();
  }
  const kid = (n, name) => { const k = n.children.find(c => c.name === name); if (!k) throw new Error('device tree: no node ' + name + ' under ' + (n.name || '/')); return k; };
  const val = (n, name) => { const p = n.props.find(q => q.name === name); if (!p) throw new Error('device tree: no property ' + name + ' in ' + n.name); return p.hex; };
  // One node by its recipe: { name, omit: [property], only: [child], omitChildren: [child], set: { property: hex }, add: [{ name, hex, why }], children: [recipes of children that change] }
  function take(real, r, remap) {
    const omit = new Set(r.omit || []), set = r.set || {}, omitKids = new Set(r.omitChildren || []);
    const props = real.props.filter(p => !omit.has(p.name)).map(p => ({ name: p.name, hex: p.name in set ? set[p.name] : remap(p) }));
    for (const k of Object.keys(set)) if (!props.some(p => p.name === k)) throw new Error('pack: set ' + k + ' is not a property of ' + real.name);
    const out = { name: real.name, props: props.concat((r.add || []).map(p => Object.assign({}, p))),
      children: real.children.filter(c => !omitKids.has(c.name)).map(c => take(c, (r.children || []).find(x => x.name === c.name) || {}, remap)) };
    if (r.note) out.note = r.note;
    return out;
  }
  const needs = pack => !!(pack && pack.fromIpsw);
  function fill(pack, dt, tc) {
    if (!needs(pack)) return pack;                                  // already complete (or a pack that carries everything itself)
    const F = pack.fromIpsw, root = parseTree(dt), io = kid(root, 'arm-io'), aic = kid(io, 'aic');
    // Interrupt references name the real interrupt controller's phandle; the machine's own has another one.
    const word = n => { let s = ''; for (let i = 0; i < 4; i++) s += ('0' + (n >>> (8 * i) & 255).toString(16)).slice(-2); return s; };
    const from = val(aic, 'AAPL,phandle'), to = word(pack.aic.phandle);
    const remap = p => F.remapToAic.includes(p.name) ? p.hex.replace(/.{8}/g, w => w === from ? to : w) : p.hex;
    const props = (n, names) => names.map(name => ({ name, hex: val(n, name) }));
    const done = {
      aicProps: props(aic, F.aicProps), armIoProps: props(io, F.armIoProps),
      ranges: val(kid(root, 'defaults'), 'pmap-io-ranges'),
      armIoMirror: F.armIo.map(r => take(kid(io, r.name), r, remap)), rootMirror: F.root.map(r => take(kid(root, r.name), r, remap)),
      filesystemsMirror: take(kid(root, 'filesystems'), {}, remap),
    };
    // The trust cache is a version 1 module: u32 version, 16-byte UUID, u32 count, then 22 bytes per entry.
    const n = tc.length >= 24 ? new DataView(tc.buffer, tc.byteOffset, tc.byteLength).getUint32(20, true) : -1;
    if (tc[0] !== 1 || tc.length !== 24 + 22 * n) throw new Error('that is not a trust cache');
    pack.aic.realProps = done.aicProps; pack.armIo.extraProps = done.armIoProps;
    const d = pack.defaults.extraProps, i = d.findIndex(p => p.name === 'pmap-io-ranges'); if (i < 0) throw new Error('pack: defaults has no pmap-io-ranges entry');
    d[i] = { name: 'pmap-io-ranges', hex: done.ranges + (d[i].addHex || '') };
    pack.armIoMirror = done.armIoMirror; pack.rootMirror = done.rootMirror; pack.filesystemsMirror = done.filesystemsMirror;
    pack.trustCacheHex = toHex(tc);
    delete pack.fromIpsw;
    return pack;
  }
  function check(pack) { if (needs(pack)) throw new Error("the translator pack is not complete: Apple's device tree and trust cache are read from the iOS 14.8 IPSW and are not loaded yet"); }
  return { FILES, parseTree, needs, fill, check };
})();
if (typeof module !== 'undefined') module.exports = IpswFill;
