// Regenerates the core inside docs/index.html from build/ sources: emu.js + simdx.js + ipsw_fill.js + boot.js + browser_shims.js + devices.js
// (one <script>, the page's first). Run after any core change; keeps the site and the repo core identical.
import { readFileSync, writeFileSync } from 'fs';
const page = new URL('../docs/index.html', import.meta.url);
const src = ['emu.js', 'simdx.js', 'ipsw_fill.js', 'boot.js', 'browser_shims.js', 'devices.js', 'ibootim.js', 'udif_disk.js', 'launchd_cache.js', 'gpu_probe.js', 'gpu_capture.js'].map(f => readFileSync(new URL('./' + f, import.meta.url), 'utf8'));
if (src.some(s => s.includes('</script'))) throw new Error('script body contains </script');
// Node-style modules the page's require shim can serve (browser_shims.js): the GPU firmware core and its hardware model.
const mods = ['coproc.js', 'agx_hw.js', 'agx_isa.js', 'agx_jit.js', 'agx_usc.js', 'agx_job.js', 'agx_ta.js', 'agx_cs.js', 'agx_draw.js', 'agx_tex.js', 'astc.js', 'gpu_present.js'].map(f => [f, readFileSync(new URL('./' + f, import.meta.url), 'utf8')]);
if (mods.some(([, s]) => s.includes('</script'))) throw new Error('script body contains </script');
const modsJs = 'var __pageModules = {\n' + mods.map(([f, s]) => JSON.stringify('./' + f) + ': { fn: function (module, exports) {\n' + s + '\n} }').join(',\n') + '\n};\n';
// Data files those modules read with fs.readFileSync (the page's fs shim serves them): the AGX instruction set (Mesa AGX2.xml, MIT).
const files = ['agx/AGX2.xml'].map(f => [f, readFileSync(new URL('./' + f, import.meta.url), 'utf8')]);
if (files.some(([, s]) => s.includes('</script'))) throw new Error('data file contains </script');
const filesJs = 'var __pageFiles = {\n' + files.map(([f, s]) => JSON.stringify('./' + f) + ': ' + JSON.stringify(s)).join(',\n') + '\n};\n';
const core = src.map(s => s.endsWith('\n') ? s : s + '\n').join('') + modsJs + filesJs;
// The fast engine: Rust/WASM core (wasm/) + its JS host (wasm_machine.cjs), wrapped in its own scope (its createMachine
// would clash with emu.js's) and given the engine bytes inline instead of reading them from disk.
const wasmBytes = readFileSync(new URL('../wasm/target/wasm32-unknown-unknown/release/krnl_core.wasm', import.meta.url));
let host = readFileSync(new URL('./wasm_machine.cjs', import.meta.url), 'utf8')
  .replace('const fs = require("fs"), path = require("path");', '')
  .replace(/const WASM = process\.env\.KRNL_WASM[^\n]*\n/, '')
  .replace('new WebAssembly.Module(fs.readFileSync(WASM))', 'new WebAssembly.Module(KRNL_WASM_BYTES)')
  .replace(/^  if \(!module_\) \{ const bin = fs\.readFileSync\(WASM\);[^\n]*\n/m, '  if (!module_) { module_ = new WebAssembly.Module(KRNL_WASM_BYTES); module_.hash = "page"; }\n')   // no fs/crypto in the page
  .replace(/^  if \(process\.env\.KJIT[^\n]*\n/m, '')       // the switch that turns the page JIT off: Node only
  .replace(/^    if \(process\.env\.KJIT_WORKER[^\n]*\n/m, '').replace(/^function nodeCompiler[^\n]*\n/m, '')       // the page has the browser's own workers
  .replace(/^  if \(process\.env\.POLLSKIP\)[^\n]*\n/m, '');   // poll fast-forward: opt-in, Node-only
for (const bad of ['process.', 'fs.', 'require(']) if (host.replace(/\/\/[^\n]*/g, '').includes(bad)) throw new Error('wasm host still uses ' + bad);
const fast = 'var WasmCore = (function () {\n  var module = { exports: {} };\n  var KRNL_WASM_BYTES = Uint8Array.from(atob("' +
  wasmBytes.toString('base64') + '"), function (c) { return c.charCodeAt(0); });\n' + host + '\n  return module.exports;\n})();\n';
// The authored-volume patch (tools/make_overlay_patch.py): only our own bytes; the page applies it over the IPSW's image.
const fdop = 'var VOLUMES_FDOP_B64 = "' + readFileSync(new URL('./volumes.fdop', import.meta.url)).toString('base64') + '";\n';
// The shell's cdhash (our own binary): the page puts it in its trust-cache module next to the job cache's.
import { execFileSync } from 'child_process';
const shHash = execFileSync('python3', ['-c', 'import sys; sys.path.insert(0, "shell"); import build_tc; print(build_tc.cdhash("shell/out/krnl11-sh").hex())'], { cwd: new URL('..', import.meta.url).pathname }).toString().trim();
const shc = 'var KRNL11_SH_CDHASH_B64 = "' + Buffer.from(shHash, 'hex').toString('base64') + '";\n';
try { process.stdout.write(execFileSync('python3', ['tools/fdop_ksh_cdhash.py', 'build/volumes.fdop', 'shell/out/krnl11-sh'], { cwd: new URL('..', import.meta.url).pathname }).toString()); }
catch (e) { console.warn('WARNING: build/volumes.fdop carries an older krnl11-sh than shell/out/krnl11-sh (the page trusts the patch copy, so it still boots; rebuild the patch with tools/make_overlay_patch.py to ship the new shell):\n' + (e.stdout || '').toString()); }
const coreAll = core + fdop + shc + fast;
// The page loads its pack from a file next to it, in place of the one inside boot.js: write that file (and its copy in build/) from boot.js.
import { createRequire } from 'module';
const pack = JSON.stringify(JSON.parse(createRequire(import.meta.url)('./boot.js').PACK_SOURCE), null, 2) + '\n';   // without Apple's data (ipsw_fill.js)
for (const f of ['./translator-pack-iphone11.json', '../docs/translator-pack-iphone11.json']) writeFileSync(new URL(f, import.meta.url), pack);
let h = readFileSync(page, 'utf8');
const i = h.indexOf('<script>') + 8, j = h.indexOf('</script>', i);
h = h.slice(0, i) + '\n' + coreAll + h.slice(j);
writeFileSync(page, h);
// The license and the third-party notices travel with the site: its page contains MIT, BSD and Apache/MIT code (the footer links both files).
for (const [from, to] of [['../LICENSE', '../docs/LICENSE.txt'], ['../THIRD-PARTY-NOTICES.md', '../docs/THIRD-PARTY-NOTICES.txt']]) writeFileSync(new URL(to, import.meta.url), readFileSync(new URL(from, import.meta.url)));
console.log('docs/index.html core updated:', coreAll.length, 'chars (fast engine', wasmBytes.length, 'bytes)');
