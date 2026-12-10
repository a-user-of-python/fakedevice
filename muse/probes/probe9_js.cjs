// probe_gputest.cjs <snap> [runInsns] [cmd]: restore a shell snapshot, type a command (default 'gputest'),
// run in slices while sampling AP + gfx-coproc state, then diff the AGX register census and mailbox log.
// JS interpreter core (r114 divergence test)
const S = require('../build/snap.cjs'), fs = require('fs');
const [snapFile, runInsns, cmd] = [process.argv[2], Number(process.argv[3] || 6e8), process.argv[4] || 'gputest'];
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const s = S.load(snapFile); m.restore(s.snap); u = s.uart;
const g = m.dev.gfxCpu;
if (!g) { console.log('NO GFX COPROC'); process.exit(1); }
const censusMap = () => { const o = new Map(); for (const b of g.hw.blocks) for (const [off, c] of b.census) o.set(b.name + '+0x' + off.toString(16), { r: c.r, w: c.w, last: c.last }); return o; };
const c0 = censusMap(), mbox0 = g.mbox ? g.mbox.log.length : 0, a2i0 = g.mbox ? g.mbox.a2iCount : 0, i2a0 = g.mbox ? g.mbox.i2aCount : 0;
console.log('restored ic', m.icount, 'gfx running', g.running, 'gfx icount', g.icount, 'gfx pc', g.pc && g.pc.toString(16), 'gfx status', g.status);
m.queueUartRx(cmd + '\n');
const samples = [], t0 = Date.now(), target = m.icount + runInsns;
while (m.icount < target && (m.status === 'ready' || m.status === 'wfi')) {
  m.run(2e7);
  samples.push({ ic: m.icount, pc: m.pc.toString(16), st: m.status, idle: m.idleSkip, gpc: g.pc && g.pc.toString(16), gic: g.icount, gst: g.status, uart: u.length });
  if (u.includes('gt: done') || /panic\(/.test(u.slice(-3000))) break;
}
const wall = (Date.now() - t0) / 1000;
console.log('wall', wall, 's; end ic', m.icount, 'status', m.status, 'idleSkip', m.idleSkip, 'MIPS', ((m.icount - samples[0].ic + 2e7) / wall / 1e6).toFixed(2));
console.log('--- UART tail ---\n' + u.slice(-1000));
console.log('--- samples (every 2e7) ---');
for (const s2 of samples) console.log('ic', s2.ic, 'ap pc', s2.pc, s2.st, 'idle', s2.idle, '| gfx pc', s2.gpc, 'gic', s2.gic, s2.gst, '| uart', s2.uart);
const c1 = censusMap(), diff = [];
for (const [k, v] of c1) { const a = c0.get(k) || { r: 0, w: 0 }; if (v.r !== a.r || v.w !== a.w) diff.push(k + ' r+' + (v.r - a.r) + ' w+' + (v.w - a.w) + ' last ' + v.last.toString(16)); }
console.log('--- census delta (' + diff.length + ' regs) ---\n' + diff.join('\n'));
if (g.mbox) { console.log('--- mailbox: a2i ' + a2i0 + '->' + g.mbox.a2iCount + ', i2a ' + i2a0 + '->' + g.mbox.i2aCount + '; new log entries ---'); for (const e of g.mbox.log.slice(mbox0)) console.log(e.join(' ')); }
fs.writeFileSync(snapFile + '.probe.uart.txt', u);
console.log('uart saved to', snapFile + '.probe.uart.txt');
