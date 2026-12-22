// On-demand disk backed by an Apple UDIF image (the IPSW's root-filesystem .dmg), for the web page: the page never
// hosts Apple's root filesystem; it reads it out of the IPSW the visitor drops, chunk by chunk, as the kernel asks.
// Port of tools/udif_extract.py: koly trailer -> XML plist -> blkx "mish" chunk table of the Apple_APFS partition.
// read(lba, n) is synchronous like the other disks; when a chunk is not decompressed yet it throws
// { pending: Promise } and the NVMe model completes the command once the promise settles. Writes stay in memory.
async function makeUdifDisk(reader, base, decoders, opts = {}) {
  const bs = 1 << (opts.lbaShift || 12), want = opts.partition || "Apple_APFS";
  const be64 = (b, o) => Number(new DataView(b.buffer, b.byteOffset + o, 8).getBigUint64(0, false));
  const be32 = (b, o) => new DataView(b.buffer, b.byteOffset + o, 4).getUint32(0, false);
  const total = opts.size;
  const koly = await reader.slice(base + total - 512, base + total);
  if (String.fromCharCode(koly[0], koly[1], koly[2], koly[3]) !== "koly") throw new Error("not a UDIF image (no koly trailer)");
  const dataOff = be64(koly, 0x18), xmlOff = be64(koly, 0xd8), xmlLen = be64(koly, 0xe0);
  const xml = new TextDecoder().decode(await reader.slice(base + xmlOff, base + xmlOff + xmlLen));
  // blkx entries: <dict> ... <key>Data</key><data>BASE64</data> ... <key>Name</key><string>NAME</string> ... </dict>
  const blkx = xml.slice(xml.indexOf("<key>blkx</key>"));
  let mish = null;
  for (const d of blkx.split("<dict>").slice(1)) {
    const name = (d.match(/<key>Name<\/key>\s*<string>([^<]*)<\/string>/) || [])[1] || "";
    const data = (d.match(/<key>Data<\/key>\s*<data>([^<]*)<\/data>/) || [])[1];
    if (data && name.includes(want)) { const bin = atob(data.replace(/\s+/g, "")); mish = Uint8Array.from(bin, c => c.charCodeAt(0)); break; }
  }
  if (!mish) throw new Error("UDIF image has no " + want + " partition");
  const sectors = be64(mish, 16), n = be32(mish, 200), chunks = [];
  for (let i = 0; i < n; i++) {
    const o = 204 + 40 * i, t = be32(mish, o);
    if (t === 0xffffffff) continue;
    chunks.push({ t, s0: be64(mish, o + 8), sc: be64(mish, o + 16), co: be64(mish, o + 24), cl: be64(mish, o + 32) });
  }
  chunks.sort((a, b) => a.s0 - b.s0);
  const cache = new Map(), inflight = new Map(), ov = new Map(), limit = opts.cacheBytes || (256 << 20);
  let cached = 0;
  const stats = { reads: 0, writes: 0, chunkLoads: 0 };
  function find(sector) {   // chunk index containing sector (binary search)
    let lo = 0, hi = chunks.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1, c = chunks[mid]; if (sector < c.s0) hi = mid - 1; else if (sector >= c.s0 + c.sc) lo = mid + 1; else return mid; }
    return -1;
  }
  async function load(i) {
    const c = chunks[i];
    let raw;
    if (c.t === 0 || c.t === 2) raw = new Uint8Array(c.sc * 512);
    else {
      const comp = await reader.slice(base + dataOff + c.co, base + dataOff + c.co + c.cl);
      if (c.t === 1) raw = comp;
      else if (c.t === 0x80000007) raw = await decoders.lzfse(comp, c.sc * 512);
      else if (c.t === 0x80000005 && decoders.zlib) raw = await decoders.zlib(comp);
      else throw new Error("UDIF chunk type 0x" + c.t.toString(16) + " is not supported in the page");
      if (raw.length < c.sc * 512) { const r2 = new Uint8Array(c.sc * 512); r2.set(raw); raw = r2; }
    }
    cache.set(i, raw); cached += raw.length; stats.chunkLoads++;
    for (const k of cache.keys()) { if (cached <= limit) break; if (k === i) continue; cached -= cache.get(k).length; cache.delete(k); }
  }
  function need(i) { if (!inflight.has(i)) inflight.set(i, load(i).finally(() => inflight.delete(i))); return inflight.get(i); }
  return {
    blocks: Math.floor(sectors * 512 / bs), ov, stats, chunks: chunks.length,
    read(lba, nb) {
      stats.reads++;
      const out = new Uint8Array(nb * bs), first = Number(lba), missing = new Set();
      for (let b = 0; b < nb; b++) {
        const o = ov.get(first + b); if (o) { out.set(o, b * bs); continue; }
        let sec = (first + b) * bs / 512, end = sec + bs / 512, dst = b * bs;
        while (sec < end) {
          const i = find(sec); if (i < 0) { sec++; dst += 512; continue; }
          const c = chunks[i], take = Math.min(end, c.s0 + c.sc) - sec, raw = cache.get(i);
          if (!raw) missing.add(i);
          else { out.set(raw.subarray((sec - c.s0) * 512, (sec - c.s0 + take) * 512), dst); cache.delete(i); cache.set(i, raw); }
          sec += take; dst += take * 512;
        }
      }
      if (missing.size) throw { pending: Promise.all([...missing].map(need)) };
      return out;
    },
    write(lba, data) { stats.writes++; const f = Number(lba); for (let i = 0; i * bs < data.length; i++) ov.set(f + i, data.slice(i * bs, (i + 1) * bs)); },
    loadOverlay() {}, saveOverlay() {},
    snapshot() { const k = new Float64Array(ov.size), d = new Uint8Array(ov.size * bs); let i = 0; for (const [n, b] of ov) { k[i] = n; d.set(b, i++ * bs); } return { ov: { k, d } }; },   // same form as makeCowDisk's
    restore(s) { ov.clear(); s.ov.k.forEach((n, i) => ov.set(n, s.ov.d.slice(i * bs, (i + 1) * bs))); },
  };
}
if (typeof module !== "undefined") module.exports = { makeUdifDisk };
