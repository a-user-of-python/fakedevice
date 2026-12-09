#!/usr/bin/env node
// author_launchd_cache.cjs <image> <overlay> <out-cdhash-file>: add the krnl11-sh job to the signed launchd job cache
// (build/launchd_cache.js; STAGE5-LOG r58) in the copy-on-write overlay and write the cache's new cdhash, which
// shell/build_tc.py --cdhash= puts into our own trust-cache module. The image is only read. The page runs the same
// code over the visitor's IPSW image, so both produce the same bytes and cdhash.
const fs = require('fs'), LC = require('../build/launchd_cache.js');
const [IMG, OV, CDOUT] = process.argv.slice(2), BS = 4096;
const ov = new Map();
if (fs.existsSync(OV)) { const b = fs.readFileSync(OV); for (let o = 0; o + 8 + BS <= b.length; o += 8 + BS) ov.set(b.readBigUInt64LE(o), b.subarray(o + 8, o + 8 + BS)); }
const fd = fs.openSync(IMG, 'r');
const read = blk => { const k = BigInt(blk); if (ov.has(k)) return new Uint8Array(ov.get(k)); const b = Buffer.alloc(BS); fs.readSync(fd, b, 0, BS, blk * BS); return new Uint8Array(b); };
// Always start from the stock files: an earlier edit in the overlay is replaced, not stacked.
const stockRead = blk => { const b = Buffer.alloc(BS); fs.readSync(fd, b, 0, BS, blk * BS); return new Uint8Array(b); };
const r = LC.authorBlocks(stockRead);
for (const [blk, data] of r.blocks) ov.set(BigInt(blk), Buffer.from(data));
const out = fs.openSync(OV, 'w');
for (const k of [...ov.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) { const h = Buffer.alloc(8); h.writeBigUInt64LE(k); fs.writeSync(out, h); fs.writeSync(out, ov.get(k)); }
fs.closeSync(out);
const hex = Buffer.from(r.cdhash).toString('hex'); fs.writeFileSync(CDOUT, hex + '\n');
console.log('launchd cache: +krnl11-sh job, pad ' + r.pad + ', cdhash ' + hex + ' -> ' + OV);
