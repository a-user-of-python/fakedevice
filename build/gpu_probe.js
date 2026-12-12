// gpu_probe.js: the r129 GPU-completion probe as one routine for the web page (backdoor command `gpuprobe`, embedded by
// build_site.mjs) and for Node. From the krnl11# shell it types `gputest clear`, runs to "gt: commit", runs atDelta more so the
// GPU firmware has taken the job and idles, saves a snapshot, then for a baseline (nothing posted) and each GPU status bit x
// sub-status mask: restores, posts the event through agx_hw.js hw.postStatus (irq model and ASC timer switched on for the probe),
// runs the AP apRun instructions and records the firmware's stamp-retire counter (fw va 0xb3390), the TA/3D stamp objects,
// firmware MMIO writes, firmware->AP mailbox sends and new UART text. Same measurements as tools/gfx_injsub.cjs.
// Nothing here patches kernel state: the probe only drives the modelled GPU hardware's own registers.
// r131 (v2, after the first browser report): mailbox traffic is counted on the real ASC mailbox (g.mbox.pushed; v1 counted the
// stand-in block, which the real mailbox shadows, so its 'fw->AP msgs 0' meant nothing); the scheduler state (pending block fw 0xb2798,
// skip flag 0x68360, status mask 0xb3358) is printed at the base and after each case; a case that prints UART text gets up to 3000
// chars of it; MMIO writes are summarised by address against the first baseline; the baseline runs again at the end (repeatability).
// A case whose UART shows "panic(" is labelled PANIC and stopped early (r131: the run-1 panic "element modified after free" came
// with bit 4 mask 4, an injected event, and the probe's restore had already put the machine back).
// r132 (v3, after run 2): mailbox entries show endpoint and payload (v2 printed only the endpoint word); each case also prints the
// interrupt status before/after the post, the ASC interrupt masks and an ordered trace of the firmware's sgx / ASC-interrupt register
// accesses (is the posted event delivered and read?). Default cases: bit 17 mask 1, bit 2 mask 1, bit 4 mask 4.
// o: { uart(): string, log(line), pause(): Promise (yield to the host), atDelta, apRun, bits, masks, cmd, commitMax, header }
async function gpuProbe(m, o) {
  o = o || {};
  var lines = [], log = function (s) { lines.push(s); if (o.log) o.log(s); };
  var pause = o.pause || function () { return Promise.resolve(); };
  var hx = function (v) { return v === null || v === undefined ? '-' : '0x' + BigInt(v).toString(16); };
  var atDelta = Number(o.atDelta || 3e8), apRun = Number(o.apRun || 2e8), SLICE = 6e6;
  var plan = o.cases || [[17, [1]], [2, [1]], [4, [4]]];
  if (o.bits) plan = o.bits.map(function (b) { return [b, o.masks || [1, 2, 4, 8]]; });
  (o.header || []).forEach(log);
  var alive = function () { return m.status === 'ready' || m.status === 'wfi' || m.__hostStopped; };
  // run n instructions in slices, yielding to the host between slices (and while the page waits on an IPSW disk read)
  async function runFor(n, until) {
    var T = m.icount + n, k = 0;
    while (m.icount < T && alive()) {
      if (m.__hostStopped) { await new Promise(function (r) { setTimeout(r, 5); }); continue; }
      m.run(SLICE);
      if (until && until()) return true;
      if (++k % 4 === 0) await pause();
    }
    return false;
  }
  var g = m.dev && m.dev.gfxCpu;
  if (!g || !g.hw || !g.hw.postStatus || !g.hw.setIrqModel) {
    log('STOP: the GPU coprocessor is not running. Boot from the IPSW (it carries the GPU firmware) on the fast (Wasm) engine.');
    return lines.join('\n');
  }
  var u = function () { return o.uart ? o.uart() : ''; };
  log('boot: icount ' + m.icount + ', gpu firmware ' + (g.fw ? 'loaded' : 'missing') + ', mailbox ' + (g.mbox ? 'real' : 'scripted'));
  // real-mailbox messages since mark n0: 'a2i' = AP -> firmware, 'i2a' = firmware -> AP, shown as ep<endpoint>:<payload> (type in payload bits 63:48)
  var mbN = function () { return g.mbox && g.mbox.nPushed !== undefined ? g.mbox.nPushed : null; };
  var mbSince = function (n0) {
    if (n0 === null || mbN() === null) return 'n/a';
    var k = mbN() - n0, l = k > 0 ? g.mbox.pushed.slice(-Math.min(k, g.mbox.pushed.length)) : [];
    var c = { a2i: 0, i2a: 0 }; l.forEach(function (e) { c[e[0]]++; });
    return 'AP->fw ' + c.a2i + ', fw->AP ' + c.i2a + (l.length ? ' [' + l.slice(-12).map(function (e) { return (e[0] === 'a2i' ? '>' : '<') + 'ep' + hx(e[1]) + ':' + hx(e[2]); }).join(' ') + ']' : '');
  };
  var fwrd = function (va, n) { return m.readPhys(g.fw.base + (BigInt(va) - g.fw.vbase), n || 8); };
  var sched = function () {
    var p = []; for (var k = 0; k < 0x28; k += 8) p.push(hx(fwrd(0xffffff80000b2798n + BigInt(k), 8)));
    return 'pending ' + p.join(',') + ' skip ' + hx(fwrd(0xffffff8000068360n, 4)) + ' mask ' + hx(fwrd(0xffffff80000b3358n, 8)) + ' retire ' + hx(fwrd(0xffffff80000b3390n, 4));
  };
  var mb0 = mbN();
  if (u().indexOf('gt: commit') < 0) {
    if (u().indexOf('krnl11#') < 0) { log('STOP: no krnl11# shell prompt yet. Let the boot reach the shell first.'); return lines.join('\n'); }
    var cmd = o.cmd || 'gputest clear', u0 = u().length;
    log('typing `' + cmd + '` and running to "gt: commit"');
    m.queueUartRx(cmd + '\n');
    await runFor(Number(o.commitMax || 2e10), function () { var t = u().slice(u0); return t.indexOf('gt: commit') >= 0 || t.indexOf('panic(') >= 0; });
    log('gputest output: ' + JSON.stringify(u().slice(u0).slice(-600)));
    log('mailbox during gputest: ' + mbSince(mb0));
    if (u().slice(u0).indexOf('gt: commit') < 0) { log('STOP: gputest did not reach "gt: commit" (icount ' + m.icount + ', status ' + m.status + ')'); return lines.join('\n'); }
  }
  log('at gt: commit, icount ' + m.icount + '; running ' + atDelta + ' more');
  var ua = u().length, mb1 = mbN();
  await runFor(atDelta);
  log('probe base: icount ' + m.icount + ', status ' + m.status + ', mailbox since commit ' + mbSince(mb1) + ', new uart ' + JSON.stringify(u().slice(ua).slice(-300)));
  log('scheduler at base: ' + sched());
  // deep copies both ways (as tools/ save/load do through v8.serialize): restore() can reuse or clear the objects it is given
  var snap = structuredClone(m.snapshot()), timer0 = g.timer ? g.timer.on : undefined;
  var SUBS = { 17: 0x10ac8, 10: 0x10a98, 11: 0x10aa8, 2: 0x10a38, 3: 0x10a48, 4: 0x10a58, 5: 0x10a68 };   // agx_hw.js SUB_STATUS
  var cases = [[null, 0n]]; plan.forEach(function (pm) { pm[1].forEach(function (k) { cases.push([pm[0], BigInt(k)]); }); }); cases.push([null, 0n]);
  log('cases: baseline + ' + (cases.length - 2) + ' (' + plan.map(function (pm) { return 'bit ' + pm[0] + ' x ' + pm[1].map(hx).join(','); }).join('; ') + ') + baseline again, ' + apRun + ' instructions each');
  var base = null;
  for (var ci = 0; ci < cases.length; ci++) {
    var bit = cases[ci][0], mask = cases[ci][1];
    m.restore(structuredClone(snap));
    g = m.dev.gfxCpu; var hw = g.hw;
    hw.setIrqModel(true); if (g.timer) g.timer.on = true;
    // GPU-side virtual reads: translate inside runCoproc only (the core's va2pa walks whichever context is current)
    var stamps = function () {
      var out = '-';
      m.runCoproc(0, function (c) {
        var vrd = function (va) { var p = BigInt.asUintN(64, BigInt(c.exports.krnl_debug_va2pa(BigInt.asUintN(64, BigInt(va))))); return p === (1n << 64n) - 1n ? null : m.readPhys(p, 8); };
        out = [0xffffffa000008000n, 0xffffffa00000a860n].map(function (b) { return hx(vrd(b + 0x30n)) + '/' + hx(vrd(b + 0x40n)); }).join(' ');
      });
      return out;
    };
    var r0 = fwrd(0xffffff80000b3390n, 4), s0 = stamps();
    var n0 = mbN();
    var w = [], wa = {}, tr = [], old = m.coproc.onMmio;
    // r132: ordered trace of the firmware's accesses to the GPU status/control block (sgx 0x204000000..) and the ASC interrupt
    // registers (0x206400000..0x206403fff, without the timer register +0xc18), to see whether a posted event is delivered and read
    var traced = function (a) { a = BigInt(a); return (a >= 0x204000000n && a < 0x204100000n) || (a >= 0x206400000n && a < 0x206404000n && a !== 0x206400c18n); };
    m.coproc.onMmio = function (rw, a, sz, v, d) { var isW = rw === 'w' || rw === 1; if (isW) { w.push(hx(a) + '=' + hx(v)); var ka = hx(a); wa[ka] = (wa[ka] || 0) + 1; }
      if (traced(a) && tr.length < 400) tr.push((isW ? 'w' : 'r') + hx(BigInt(a) - (BigInt(a) >= 0x206400000n ? 0x206400000n : 0x204000000n)).slice(2) + (BigInt(a) >= 0x206400000n ? '@asc' : '@sgx') + '=' + hx(v).slice(2));
      if (old) old(rw, a, sz, v, d); };
    var uc = u().length;
    var st0 = hx(hw.irqStatus);
    if (bit !== null) hw.postStatus(bit, mask);
    var st1 = hx(hw.irqStatus), sub1 = bit !== null && SUBS[bit] !== undefined ? hx(hw.blocks[2].get(SUBS[bit])) : '-', ascMask = hw.blocks[0].mask ? hw.blocks[0].mask.map(hx).join(',') : '-';
    // stop the case early once the kernel panics (the probe restores the base before the next case anyway)
    try { await runFor(apRun, function () { var t = u().slice(uc), k = t.indexOf('panic('); return k >= 0 && t.length > k + 2000; }); } finally { m.coproc.onMmio = old; }
    var nu = u().slice(uc), diff = '', pk = nu.indexOf('panic(');
    if (pk >= 0) log('PANIC in this case (the next case starts again from the probe base): ' + nu.slice(pk, pk + 300).split('\n')[0]);
    if (base) { var ks = {}; Object.keys(wa).concat(Object.keys(base)).forEach(function (k) { if ((wa[k] || 0) !== (base[k] || 0)) ks[k] = (base[k] || 0) + '->' + (wa[k] || 0); });
      var kk = Object.keys(ks); diff = kk.length ? ' (vs baseline: ' + kk.slice(0, 16).map(function (k) { return k + ' ' + ks[k]; }).join(', ') + (kk.length > 16 ? ', +' + (kk.length - 16) + ' more' : '') + ')' : ' (same addresses as baseline)'; }
    else base = wa;
    log((bit === null ? (ci ? 'baseline again' : 'baseline (nothing posted)') : 'bit ' + bit) + ' mask ' + hx(mask) + ' | retire count ' + hx(r0) + ' -> ' + hx(fwrd(0xffffff80000b3390n, 4)) +
      ' | stamps ' + s0 + ' -> ' + stamps() + ' | status left ' + hx(hw.irqStatus) + ' | fw mmio writes ' + w.length + diff +
      ' | mailbox ' + mbSince(n0) + ' | ap status ' + m.status + (m.status === 'trap' && m.trapInfo ? ' (' + m.trapInfo + ')' : '') + ' | ' + sched() + ' | status before/after post ' + st0 + '/' + st1 + ' sub ' + sub1 + ' asc irq masks ' + ascMask + ' | new uart ' + (nu.length ? nu.length + ' chars ' + JSON.stringify(pk > 1500 ? nu.slice(0, 1000) + ' [...] ' + nu.slice(pk - 200, pk + 1800) : nu.slice(0, 3000)) : '""'));
    log('  trace (' + tr.length + (tr.length >= 400 ? '+' : '') + ' accesses, first 120): ' + tr.slice(0, 120).join(' '));
    await pause();
  }
  m.restore(structuredClone(snap)); g = m.dev.gfxCpu; g.hw.setIrqModel(false); if (g.timer) g.timer.on = timer0;
  log('done; the machine is back at the probe base (icount ' + m.icount + ')');
  return lines.join('\n');
}
if (typeof module !== 'undefined') module.exports = { gpuProbe };
