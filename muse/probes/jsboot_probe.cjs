// jsboot_probe.cjs [resumeSnap]: full JS-interpreter (emu.js) boot to krnl11#, then the r115
// gputest probe (6e8 insns). Restart-resilient: progress markers every 20M insns appended to
// runs/js1-progress.log, UART flushed to runs/js1.uart.txt, JS snapshot every 5e8 insns.
// Env (set by launcher): GFX_MBOX=1 OVERLAY=.../volumes-kbgpu.overlay EXTRA_TC=.../krnl11.tc
// CORE must NOT be 'wasm' -- this is the interpreter comparison run.
delete process.env.CORE;
const S = require('../build/snap.cjs'), fs = require('fs');
const R = __dirname;
const log = s => { const line = new Date().toISOString() + ' ' + s + '\n'; fs.appendFileSync(R + '/js1-progress.log', line); process.stdout.write(line); };
let u = '';
const m = S.machine(c => { u += String.fromCharCode(c); });
log('engine check: coproc=' + !!m.coproc + ' wasmExports=' + !!m.exports + ' (both must be false for emu.js)');
log('gfxCpu attached: ' + !!(m.dev && m.dev.gfxCpu) + ' (expected false: emu.js has no 2nd context)');
const resume = process.argv[2];
if (resume) { const s = S.load(resume); m.restore(s.snap); u = s.uart; log('resumed from ' + resume + ' at ic ' + m.icount + ' uart ' + u.length); }
const t0 = Date.now(), ic0 = m.icount;
let lastMark = m.icount, nextSnap = Math.floor(m.icount / 5e8) * 5e8 + 5e8, shellIc = null;
const prompts = () => (u.match(/krnl11#/g) || []).length;
while (m.icount < 6e9 && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(5e6);
  if (m.icount - lastMark >= 2e7) {
    lastMark = m.icount;
    const wall = (Date.now() - t0) / 1000;
    log('ic ' + m.icount + ' uart ' + u.length + ' status ' + m.status + ' pc 0x' + m.pc.toString(16) +
        ' MIPS ' + ((m.icount - ic0) / wall / 1e6).toFixed(3));
    fs.writeFileSync(R + '/js1.uart.txt', u);
  }
  if (m.icount >= nextSnap) { S.save(m, R + '/ckpt/js1.' + nextSnap + '.snap', u); log('saved ckpt/js1.' + nextSnap + '.snap'); nextSnap += 5e8; }
  if (prompts() >= 1) { shellIc = m.icount; break; }
  if (/panic\(/.test(u.slice(-3000))) { log('PANIC at ic ' + m.icount + ': ' + u.slice(u.lastIndexOf('panic(')).slice(0, 300)); break; }
}
fs.writeFileSync(R + '/js1.uart.txt', u);
if (!shellIc) { log('BOOT END without shell: status ' + m.status + ' ic ' + m.icount); process.exit(2); }
const bootWall = (Date.now() - t0) / 1000;
log('SHELL krnl11# at ic ' + shellIc + ' (wasm was 4045469234) bootWall ' + bootWall.toFixed(1) + 's MIPS ' +
    ((shellIc - ic0) / bootWall / 1e6).toFixed(3));
S.save(m, R + '/ckpt/js1.shell.snap', u);
log('saved ckpt/js1.shell.snap');
// ---- probe: gputest, 6e8 insns, apples-to-apples with r108 ----
const promptsBefore = prompts(), uartBefore = u.length;
m.queueUartRx('gputest\n');
const pt0 = Date.now(), target = m.icount + 6e8;
let decSamples = 0, totSamples = 0, lastLog = m.icount, outcome = 'ran full 6e8';
while (m.icount < target && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(2e6);
  totSamples++;
  const pc = m.pc;
  if ((pc >= 0xfffffff00953e000n && pc < 0xfffffff00953f000n) || (pc >= 0xfffffff00953f000n && pc < 0xfffffff009540000n)) decSamples++;
  if (m.icount - lastLog >= 2e7) {
    lastLog = m.icount;
    log('probe ic ' + m.icount + ' uart ' + u.length + ' status ' + m.status + ' pc 0x' + m.pc.toString(16) +
        ' idleSkip ' + m.idleSkip);
    fs.writeFileSync(R + '/js1-probe.uart.txt', u);
  }
  if (u.includes('gt: done')) { outcome = 'gt: done reached'; break; }
  if (/panic\(/.test(u.slice(-3000))) { outcome = 'panic during probe'; break; }
  if (prompts() > promptsBefore) { outcome = 'returned to shell prompt'; break; }
}
const pWall = (Date.now() - pt0) / 1000;
fs.writeFileSync(R + '/js1-probe.uart.txt', u);
S.save(m, R + '/ckpt/js1.afterprobe.snap', u);
log('PROBE END: ' + outcome + '; end ic ' + m.icount + ' status ' + m.status + ' idleSkip ' + m.idleSkip +
    ' wall ' + pWall.toFixed(1) + 's MIPS ' + ((m.icount - shellIc) / pWall / 1e6).toFixed(3));
log('probe decoder-family pc samples: ' + decSamples + '/' + totSamples + ' (' + (100 * decSamples / totSamples).toFixed(1) + '%)');
log('UART added during probe:\n' + u.slice(uartBefore).slice(-2000));
log('DONE');
