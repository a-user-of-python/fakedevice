// packcheck: the three pack copies (build JSON, docs JSON, BUILTIN_PACK in boot.js) must be identical.
import { readFileSync } from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { PACK_SOURCE } = require('./boot.js');
const a = JSON.parse(readFileSync('./translator-pack-iphone11.json', 'utf8'));
const b = JSON.parse(readFileSync('../docs/translator-pack-iphone11.json', 'utf8'));
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// Apple's data must never come back into the pack: it is read from the user's IPSW (ipsw_fill.js).
for (const k of ['trustCacheHex', 'armIoMirror', 'rootMirror', 'filesystemsMirror']) if (k in a) { console.log('packcheck: the pack carries Apple data: ' + k); process.exit(1); }
const ok = same(a, b) && same(a, JSON.parse(PACK_SOURCE));
console.log(ok ? 'packcheck: 3 copies identical' : 'packcheck: MISMATCH');
process.exit(ok ? 0 : 1);
