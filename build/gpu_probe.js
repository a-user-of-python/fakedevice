// gpu_probe.js: the r129 GPU-completion probe as one routine for the web page (backdoor command `gpuprobe`, embedded by
// build_site.mjs) and for Node. From the krnl11# shell it types `gputest clear`, runs to "gt: commit", runs atDelta more so the
// GPU firmware has taken the job and idles, saves a snapshot, then for a baseline (nothing posted) and each GPU status bit x
// sub-status mask: restores, posts the event through agx_hw.js hw.postStatus (irq model and ASC timer switched on for the probe),
// runs the AP apRun instructions and records the firmware's stamp-retire counter (fw va 0xb3390), the TA/3D stamp objects,
// firmware MMIO writes, firmware->AP mailbox sends and new UART text. Same measurements as tools/gfx_injsub.cjs.
// Nothing here patches kernel state: the probe only drives the modelled GPU hardware's own registers.
// o: { uart(): string, log(line), pause(): Promise (yield to the host), atDelta, apRun, bits, masks, cmd, commitMax, header }
async function gpuProbe(m, o) {
  o = o || {};
  var lines = [], log = function (s) { lines.push(s); if (o.log) o.log(s); };
  var pause = o.pause || function () { return Promise.resolve(); };
  var hx = function (v) { return v === null || v === undefined ? '-' : '0x' + BigInt(v).toString(16); };
  var atDelta = Number(o.atDelta || 3e8), apRun = Number(o.apRun || 2e8), SLICE = 6e6;
  var bits = o.bits || [2, 10, 11, 17, 3, 4, 5], masks = (o.masks || [1, 2, 4, 8]).map(function (x) { return BigInt(x); });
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
  if (u().indexOf('gt: commit') < 0) {
    if (u().indexOf('krnl11#') < 0) { log('STOP: no krnl11# shell prompt yet. Let the boot reach the shell first.'); return lines.join('\n'); }
    var cmd = o.cmd || 'gputest clear', u0 = u().length;
    log('typing `' + cmd + '` and running to "gt: commit"');
    m.queueUartRx(cmd + '\n');
    await runFor(Number(o.commitMax || 2e10), function () { var t = u().slice(u0); return t.indexOf('gt: commit') >= 0 || t.indexOf('panic(') >= 0; });
    log('gputest output: ' + JSON.stringify(u().slice(u0).slice(-600)));
    if (u().slice(u0).indexOf('gt: commit') < 0) { log('STOP: gputest did not reach "gt: commit" (icount ' + m.icount + ', status ' + m.status + ')'); return lines.join('\n'); }
  }
  log('at gt: commit, icount ' + m.icount + '; running ' + atDelta + ' more');
  var ua = u().length;
  await runFor(atDelta);
  log('probe base: icount ' + m.icount + ', status ' + m.status + ', new uart ' + JSON.stringify(u().slice(ua).slice(-300)));
  // deep copies both ways (as tools/ save/load do through v8.serialize): restore() can reuse or clear the objects it is given
  var snap = structuredClone(m.snapshot()), timer0 = g.timer ? g.timer.on : undefined;
  var cases = [[null, 0n]]; bits.forEach(function (b) { masks.forEach(function (k) { cases.push([b, k]); }); });
  log('cases: baseline + ' + (cases.length - 1) + ' (bits ' + bits.join(',') + ' x masks ' + masks.map(hx).join(',') + '), ' + apRun + ' instructions each');
  for (var ci = 0; ci < cases.length; ci++) {
    var bit = cases[ci][0], mask = cases[ci][1];
    m.restore(structuredClone(snap));
    g = m.dev.gfxCpu; var hw = g.hw;
    hw.setIrqModel(true); if (g.timer) g.timer.on = true;
    var fwrd = function (va, n) { return m.readPhys(g.fw.base + (BigInt(va) - g.fw.vbase), n || 8); };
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
    var mb = hw.blocks.find(function (b) { return b.sent; }), sent0 = mb ? mb.sent.length : 0;
    var w = [], old = m.coproc.onMmio;
    m.coproc.onMmio = function (rw, a, sz, v, d) { if (rw === 'w' || rw === 1) w.push(hx(a) + '=' + hx(v)); if (old) old(rw, a, sz, v, d); };
    var uc = u().length;
    if (bit !== null) hw.postStatus(bit, mask);
    try { await runFor(apRun); } finally { m.coproc.onMmio = old; }
    log((bit === null ? 'baseline (nothing posted)' : 'bit ' + bit) + ' mask ' + hx(mask) + ' | retire count ' + hx(r0) + ' -> ' + hx(fwrd(0xffffff80000b3390n, 4)) +
      ' | stamps ' + s0 + ' -> ' + stamps() + ' | status left ' + hx(hw.irqStatus) + ' | fw mmio writes ' + w.length + ' ' + w.slice(0, 6).join(' ') +
      ' | fw->AP msgs ' + (mb ? mb.sent.length - sent0 : '-') + ' | ap status ' + m.status + (m.status === 'trap' && m.trapInfo ? ' (' + m.trapInfo + ')' : '') + ' | new uart ' + JSON.stringify(u().slice(uc).slice(-200)));
    await pause();
  }
  m.restore(structuredClone(snap)); g = m.dev.gfxCpu; g.hw.setIrqModel(false); if (g.timer) g.timer.on = timer0;
  log('done; the machine is back at the probe base (icount ' + m.icount + ')');
  return lines.join('\n');
}
if (typeof module !== 'undefined') module.exports = { gpuProbe };
