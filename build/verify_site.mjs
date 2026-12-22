#!/usr/bin/env node
/*
 * Headless verification for the built site (docs/index.html).
 *
 * Loads both <script> blocks of the page into Node with a minimal DOM stub,
 * then drives the real page code:
 *   1. the translator pack auto-loads,
 *   2. the built-in self-test runs and prints to the UART panel,
 *   3. (optional) a real kernelcache boots through the page's own boot
 *      handler and must reach a large instruction count with UART output,
 *   4. every debug tab renderer is exercised against the live machine,
 *   5. the JS-engine-only paths (trace, breakpoints, snapshot round-trip)
 *      are exercised on a second self-test machine.
 *
 * Usage:
 *   node build/verify_site.mjs [docs/index.html] [kernelcache.raw]
 * Env: BOOT_SECONDS (default 300) — max wall time for the kernel boot.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const pagePath = process.argv[2] || join(process.cwd(), 'docs', 'index.html');
const kernelPath = process.argv[3] || process.env.KRNL_KERNEL || '';
const bootSeconds = parseInt(process.env.BOOT_SECONDS || '300', 10);
const fails = [];
const oks = [];
function ok(cond, label) { (cond ? oks : fails).push(label); console.log((cond ? 'PASS  ' : 'FAIL  ') + label); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const html = readFileSync(pagePath, 'utf8');
const scripts = [];
for (let i = 0; ;) {
  const a = html.indexOf('<script>', i); if (a < 0) break;
  const b = html.indexOf('</script>', a); if (b < 0) break;
  scripts.push(html.slice(a + 8, b)); i = b + 9;
}
console.log('page:', pagePath, '| script blocks:', scripts.length, scripts.map((s) => s.length).join(' + '));

/* ---------------- DOM stub ---------------- */
const els = {};
let elSeq = 0;
const ctxStub = new Proxy({}, {
  get(t, p) { if (p === 'createImageData' || p === 'getImageData') return (...n) => { const [w, h] = n.slice(-2); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }; if (typeof p === 'string') return function () {}; return undefined; },
  set() { return true; },
});
function makeEl(id) {
  const el = {
    id, textContent: '', innerHTML: '', value: '', files: [], hidden: false,
    style: {}, children: [], listeners: {}, scrollTop: 0, scrollHeight: 0,
    width: 1100, height: 64, _attrs: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    click() { (this.listeners.click || []).slice().forEach((f) => f.call(this, { target: this })); },
    focus() {},
    getAttribute(k) { return this._attrs[k]; },
    setAttribute(k, v) { this._attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    querySelector() { return null; },
    getContext() { return ctxStub; },
  };
  if (id === 'fastbox' || id === 'jitbox' || id === 'uartscroll') el.checked = true;
  if (id === 'stepcnt') el.value = '1000';
  if (id === 'memlen') el.value = '128';
  return el;
}
globalThis.window = globalThis;
if (!globalThis.location) globalThis.location = { search: '', href: 'http://localhost/', hash: '' };
globalThis.document = {
  getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('anon#' + (elSeq++)); },
};
/* The page's run loop uses a MessageChannel; give it an immediate-delivery shim. */
class MCPort {
  constructor() { this.onmessage = null; this._other = null; }
  postMessage() { const o = this._other; setImmediate(() => { if (o && o.onmessage) o.onmessage({}); }); }
}
globalThis.MessageChannel = class {
  constructor() { this.port1 = new MCPort(); this.port2 = new MCPort(); this.port1._other = this.port2; this.port2._other = this.port1; }
};
const packPath = join(dirname(pagePath), 'translator-pack-iphone11.json');
const packData = existsSync(packPath) ? JSON.parse(readFileSync(packPath, 'utf8')) : null;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('translator-pack-iphone11.json')) {
    if (!packData) throw new Error('pack file missing next to page');
    return { ok: true, status: 200, json: async () => packData };
  }
  throw new Error('network disabled in verify harness: ' + u.slice(0, 60));
};

/* ---------------- load the page ---------------- */
for (let i = 0; i < scripts.length; i++) { if (scripts[i].startsWith('\n/* UI redesign')) continue; vm.runInThisContext(scripts[i], { filename: 'page-script-' + (i + 1) + '.js' }); } // UI-only block needs a real DOM
const evl = (code) => vm.runInThisContext(code);
const el = (id) => globalThis.document.getElementById(id);

/* ---------------- 1. pack auto-load ---------------- */
for (let i = 0; i < 50 && !evl('!!loadedPack'); i++) await sleep(100);
ok(evl('!!loadedPack'), 'translator pack auto-loaded');
ok(el('packstatus').innerHTML.includes('loaded'), 'pack status shows loaded');
ok(evl('IpswFill.needs(loadedPack)') && !JSON.stringify(evl('loadedPack')).includes('trustCacheHex'), 'the pack on the site carries no Apple device tree or trust cache');
/* Apple's device tree and trust cache, as IM4P files from the IPSW (tools/ipsw_entry.py; git-ignored): through the page's own file handler. */
const platform = ['runs/dt.im4p', 'runs/tc.im4p'].map((f) => join(dirname(pagePath), '..', f));
if (platform.every((f) => existsSync(f))) {
  evl('currentKernel = null'); globalThis.__before = evl('startKernel(new Uint8Array(4)), machine');
  ok(el('kstatus').innerHTML.includes('Not started') && !globalThis.__before, 'a boot without the IPSW data stops with its reason');
  for (const f of platform) { const b = readFileSync(f); globalThis.__file = { name: f, size: b.length, slice: (x, y) => new Blob([b.subarray(x, y)]), arrayBuffer: async () => new Uint8Array(b).buffer }; await evl('handleKernelFile(__file)'); }
  ok(!evl('IpswFill.needs(loadedPack)') && el('dbgadt').innerHTML.includes('ans'), 'pack completed from the IPSW files; ADT viewer rendered (contains ans node)');
} else console.log('SKIP  pack completion (runs/dt.im4p and runs/tc.im4p not present)');

/* ---------------- 2. self-test (fast engine default) ---------------- */
el('selftest').click();
for (let i = 0; i < 100 && !(el('uart').textContent.includes('test')); i++) await sleep(100);
ok(el('uart').textContent.includes('test'), 'self-test UART output present');
ok(evl('machine.icount') > 0, 'self-test executed instructions (icount=' + evl('machine.icount') + '; the test program is short)');
ok(evl('machine.status') === 'halted' || evl('machine.status') !== 'ready', 'self-test machine stopped on its own (status=' + evl('machine.status') + ')');
ok(el('tlbody').innerHTML.includes('self-test'), 'boot timeline recorded the self-test stage');
el('bdin').value = 'help'; el('bdrun').click();
ok(el('bdout').textContent.includes('gpuprobe') && evl('typeof gpuProbe') === 'function', 'backdoor lists gpuprobe; build/gpu_probe.js is in the page core');
el('bdin').value = 'gpuprobe'; el('bdrun').click();
for (let i = 0; i < 50 && !el('bdout').textContent.includes('STOP:'); i++) await sleep(100);
ok(el('bdout').textContent.includes('STOP: the GPU coprocessor is not running'), 'gpuprobe without an IPSW boot stops with its reason');

/* ---------------- 3. kernel boot ---------------- */
if (kernelPath && existsSync(kernelPath)) {
  globalThis.currentKernel = new Uint8Array(readFileSync(kernelPath));
  console.log('booting kernelcache (' + globalThis.currentKernel.length + ' bytes) via the page boot handler…');
  el('boot').click();
  const t0 = Date.now();
  let lastIc = 0, stable = 0;
  while (Date.now() - t0 < bootSeconds * 1000) {
    await sleep(2000);
    const ic = evl('machine.icount'), st = evl('machine.status'), run = evl('running');
    const u = el('uart').textContent;
    console.log('  t+' + Math.round((Date.now() - t0) / 1000) + 's icount=' + ic + ' status=' + st + ' running=' + run + ' uart=' + u.length + ' exc=' + evl('machine.exceptions'));
    if (ic >= 500000000 && (/Still waiting for root device/.test(u) || /launchd/.test(u))) { console.log('  boot frontier reached (root-device wait or launchd) — stopping early'); break; }
    if (ic === lastIc) { if (++stable >= 3 && ic > 0) break; } else stable = 0;
    lastIc = ic;
    if (st !== 'ready' && ic > 0) break;
  }
  const ic = evl('machine.icount'), uart = el('uart').textContent;
  ok(ic >= 100000000, 'kernel boot reached icount >= 100M (' + ic + ')');
  ok(uart.length >= 2000, 'kernel boot produced substantial UART output (' + uart.length + ' chars)');
  /* The site hosts no root filesystem, so without an IPSW drop-in the kernel boots and then
   * waits for its root device — that wait (or launchd, when a disk image is supplied) is the
   * frontier this configuration reaches. The Darwin banner proves the kernel itself is running. */
  ok(/Darwin/.test(uart) && (/Still waiting for root device/.test(uart) || /launchd/.test(uart)),
    'kernel itself booted (Darwin banner) and reached the root-device wait / launchd frontier');
  /* panel sweep against the live booted machine (also renders the event log) */
  for (const tab of ['cpu', 'sys', 'exc', 'ram', 'storage', 'iop', 'dev', 'events']) {
    evl('dbgTab = "' + tab + '"; updateStatus();');
    ok(true, 'debug tab rendered without error: ' + tab);
  }
  ok(el('eventtext').textContent.includes('Devices attached'), 'event log recorded device attach');
  ok(el('dbgcpu').innerHTML.includes('EL'), 'CPU panel populated (contains EL row)');
  ok(el('dbgstor').innerHTML.includes('NVMe'), 'Storage panel populated (NVMe)');
  ok(el('dbgiop').innerHTML.includes('SEP'), 'IOP panel populated (SEP section)');
  ok(el('dbgram').innerHTML.includes('DRAM'), 'RAM panel populated (DRAM row)');
  /* Core-support placeholders (HANDOFF-DEBUG-CORE.md): with today's cores these APIs are absent,
   * so the panels must render their labelled blank placeholders. As each core API lands, flip the
   * matching check to assert the populated panel instead. */
  /* §1 landed on both engines: the fast engine counts translations on its translate() path. */
  evl('dbgTab = "ram"; updateStatus();');
  ok(el('dbgram').innerHTML.includes('TLB hits') && evl('machine.mmuStats.walks') > 0, 'RAM tab shows TLB/page-walk counters on the fast engine (walks=' + evl('machine.mmuStats.walks') + ')');
  ok(evl('machine.caps && machine.caps.lastPcs') === true && evl('machine.lastPcs(4).length') > 0, 'fast engine exposes caps.lastPcs + a non-empty lastPcs ring');
  ok(el('dbgcpu').innerHTML.includes('WAITING ON CORE'), 'CPU tab shows the JIT hot-blocks placeholder (no machine.jitHot yet)');
  /* HANDOFF-DEBUG-CORE §3/§4/§5 landed (device models — both engines): populated panels, real counters. */
  evl('dbgTab = "storage"; updateStatus();');
  ok(!el('dbgstor').innerHTML.includes('WAITING ON CORE') && el('dbgstor').innerHTML.includes('Commands (lifetime)') && el('dbgstor').innerHTML.includes('Container'), 'Storage tab shows NVMe lifetime totals + device-view volumes (nvme.totals, dev.volumes)');
  ok(evl('machine.dev.nvme.totals.total') > 0 && evl('machine.dev.nvme.totals.admin') > 0, 'nvme.totals counted commands at submission (total=' + evl('machine.dev.nvme.totals.total') + ')');
  evl('dbgTab = "iop"; updateStatus();');
  ok(!el('dbgiop').innerHTML.includes('WAITING ON CORE') && el('dbgiop').innerHTML.includes('sepOS booted'), 'IOP tab shows the sepOS state (dev.sep.state)');
  ok(el('snapcore').innerHTML.includes('WAITING ON CORE'), 'Snapshot card shows the fast-engine snapshot placeholder (no snapshot on the fast engine)');
  el('bdin').value = 'regs'; el('bdrun').click();
  ok(el('bdout').textContent.includes('X0'), 'backdoor regs command works post-boot');
  evl('dbgTab = "status"; updateStatus();');
} else {
  console.log('SKIP  kernel boot (no kernelcache path given)');
}

/* ---------------- 4. JS-engine paths: trace, breakpoints, snapshot ---------------- */
el('fastbox').checked = false;
el('selftest').click();
for (let i = 0; i < 100 && !(evl('machine.icount') > 100); i++) await sleep(100);
evl('dbgTab = "trace"; updateStatus();');
ok(el('tracetext').textContent.includes('0x'), 'trace panel shows executed PCs with words (JS engine)');
/* HANDOFF-DEBUG-CORE §6 landed (JS engine): the ring holds the words as executed, matching memory at those PCs. */
ok(!el('exectrace').innerHTML.includes('WAITING ON CORE') && el('exectrace').innerHTML.includes('captured in the step loop'), 'execution-time trace panel populated (machine.lastTrace)');
{ const tr = evl('machine.lastTrace(4)'); const good = tr.length > 0 && tr.every(e => { const b = evl('machine.peekQuiet(' + e.pc + 'n, 4)'); return ((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0) === e.word; });
  ok(good, 'lastTrace words equal the instruction words at those PCs (' + tr.length + ' entries)'); }
/* §1 (JS engine): MMU counters exist; the self-test runs with the MMU off, so translation counters may be 0 here. */
ok(typeof evl('machine.mmuStats') === 'object' && 'tlbHits' in evl('machine.mmuStats'), 'machine.mmuStats present on the JS engine');
evl('dbgTab = "ram"; updateStatus();');
ok(el('dbgram').innerHTML.includes('TLB hits'), 'RAM tab renders the MMU counters (JS engine)');
/* §2 (JS engine): jitHot returns a sorted array */
{ const h = evl('machine.jitHot(5)'); ok(Array.isArray(h) && h.every((e, i) => i === 0 || h[i - 1].execs >= e.execs), 'machine.jitHot(n) returns a sorted array (' + h.length + ' blocks)'); }
ok(el('watchpts').innerHTML.includes('Watchpoint hits'), 'watchpoint hits section rendered in the trace tab');
el('bpaddr').value = '0x800000000'; el('bpadd').click();
ok(evl('machine.breakpoints.size') === 1, 'breakpoint set from the trace panel');
el('memaddr').value = '0x800000000'; el('memdump').click();
ok(el('memtext').textContent.includes('800000000'), 'memory inspector dumps the requested address');
let snapOk = false;
try {
  evl('var __s = machine.snapshot(); var __j = JSON.stringify({ snap: __s }, snapReplacer); var __r = JSON.parse(__j, snapReviver); machine.restore(__r.snap); machine.step(8);');
  snapOk = true;
} catch (e) { console.log('snapshot round-trip error:', e && e.message); }
ok(snapOk, 'snapshot serialize -> JSON -> revive -> restore -> step works');
el('snapsave').click();
ok(el('snapinfo').textContent.includes('Saved'), 'snapshot save handler reports a saved snapshot');

console.log('\n' + oks.length + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.log('FAILURES:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('VERIFY SITE: ALL CHECKS PASSED');
