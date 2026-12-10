// probe_js_progress.cjs: r113-style decoder progress test under the JS interpreter.
// Restore js1.shell.snap, queue gputest, breakpoint the decoder loop entry
// (0xfffffff00953e50c), dump the state struct (x19, 176 B) + output fill; run 2e8 more
// insns; catch again and diff. Compare with r113 wasm numbers.
delete process.env.CORE;
const S = require('../build/snap.cjs'), fs = require('fs');
const log = s => { const line = new Date().toISOString() + ' ' + s + '\n'; fs.appendFileSync(__dirname + '/js1-progress2.log', line); process.stdout.write(line); };
let u = '';
const m = S.machine(c => { u += String.fromCharCode(c); });
const s = S.load(__dirname + '/ckpt/js1.shell.snap');
m.restore(s.snap); u = s.uart;
log('restored js shell ic ' + m.icount + ' pc 0x' + m.pc.toString(16) + ' coproc=' + !!m.coproc);
const hx = v => v === null ? '??' : '0x' + BigInt.asUintN(64, v).toString(16);
function catchState(tag) {
  m.addBreakpoint(0xfffffff00953e50cn);
  const end = m.icount + 8e8; let hit = false, last = m.icount;
  while (m.icount < end) {
    m.run(2e6);
    if (m.status === 'breakpoint') { hit = true; break; }
    if (m.status !== 'ready' && m.status !== 'wfi') break;
    if (m.icount - last >= 5e7) { last = m.icount; log(tag + ' seeking ic ' + m.icount + ' uart ' + u.length + ' pc 0x' + m.pc.toString(16)); }
  }
  m.clearBreakpoints();
  if (!hit) { log(tag + ' NO HIT status ' + m.status + ' ic ' + m.icount); return null; }
  const x19 = m.regs[19];
  const raw = m.peekQuiet(x19, 176);
  const st = [];
  for (let i = 0; i < 176; i += 8) { let v = 0n; for (let j = 7; j >= 0; j--) v = (v << 8n) | BigInt(raw[i + j]); st.push(v); }
  const outbuf = st[0]; let nonzero = 0;
  if (outbuf) { const ob = m.peekQuiet(outbuf, 65536); for (let i = 0; i < 65536; i += 8) { let nz = false; for (let j = 0; j < 8; j++) if (ob[i + j]) { nz = true; break; } if (nz) nonzero++; } }
  log(tag + ' hit ic ' + m.icount + ' x19 ' + hx(x19) + ' outbuf nonzero qwords ' + nonzero + '/8192 uart ' + u.length);
  log(tag + ' state: ' + st.map((v, i) => '+0x' + (i * 8).toString(16) + '=' + hx(v)).join(' '));
  m.resume(); m.run(1);
  return { x19, st, nonzero, ic: m.icount };
}
m.queueUartRx('gputest\n');
const A = catchState('A');
if (A) {
  const t0 = Date.now(), target = m.icount + 2e8; let last = m.icount;
  while (m.icount < target && (m.status === 'ready' || m.status === 'wfi')) {
    m.run(5e6);
    if (m.icount - last >= 5e7) { last = m.icount; log('between ic ' + m.icount + ' uart ' + u.length + ' pc 0x' + m.pc.toString(16)); }
    if (u.includes('gt: done')) break;
  }
  log('between: ran to ic ' + m.icount + ' wall ' + ((Date.now() - t0) / 1000).toFixed(1) + 's uart tail: ' + JSON.stringify(u.slice(-80)));
  const B = catchState('B');
  if (B) {
    log('identical x19: ' + (A.x19 === B.x19) + '; ic delta A->B ' + (B.ic - A.ic));
    for (let i = 0; i < A.st.length; i++) if (A.st[i] !== B.st[i])
      log('state+0x' + (i * 8).toString(16) + ' ' + hx(A.st[i]) + ' -> ' + hx(B.st[i]));
    log('outbuf nonzero qwords A ' + A.nonzero + ' -> B ' + B.nonzero);
  }
}
log('UART tail:\n' + u.slice(-500));
log('DONE2');
