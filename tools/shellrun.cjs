// shellrun.cjs [cap]: boot fresh (env as tools/speed.cjs: CORE, OVERLAY, EXTRA_TC, GFX_MBOX, flags) until the krnl11# prompt or cap.
// Prints the icount at the prompt, wall/cpu MIPS and an md5 of the UART text. Same icount + hash across flag settings = identical boot.
const S = require('../build/snap.cjs'), cap = Number(process.argv[2] || 5e9);
let u = ''; const m = S.machine(c => { u += String.fromCharCode(c); });
const t0 = Date.now(), c0 = process.cpuUsage(); let hit = 0;
while (m.icount < cap && (m.status === 'ready' || m.status === 'wfi')) { m.run(5e6); if (/krnl11#/.test(u.slice(-40))) { hit = m.icount; break; } }
const cu = process.cpuUsage(c0), cpu = (cu.user + cu.system) / 1e6;
console.log('prompt_at', hit, 'icount', m.icount, 'status', m.status, 'wall', ((Date.now() - t0) / 1e3).toFixed(1) + 's', 'MIPS wall', (m.icount / ((Date.now() - t0) / 1e3) / 1e6).toFixed(1), 'cpu', (m.icount / cpu / 1e6).toFixed(1),
  'uart', u.length, require('crypto').createHash('md5').update(u).digest('hex').slice(0, 12), /panic\(/.test(u) ? 'PANIC' : '');
