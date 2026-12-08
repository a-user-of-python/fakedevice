// sep_rom_census.cjs <snap> <toIc>: resume with the pack's SEPROM model, drop a pre-r23 RTKit HELLO left queued
// in the snapshot, run, then print the ROM model's exchange log and the raw mailbox log.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(true);
const d = m.dev.sep;
if (d.q.length && (d.q[0][0] >> 52n) === 1n) { d.q.shift(); d.afterRestore(); }
while (m.status === 'ready' && m.icount < Number(process.argv[3])) m.run(1e6);
console.log('ic', m.icount, 'status', m.status);
console.log('ROM log:'); for (const e of (d.appLog || [])) console.log(' ', e.join(' '));
const out = []; for (const e of d.log) { const l = e.join(' '); if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++; else out.push([l, 1]); }
console.log('mailbox:', out.slice(-60).map(([l, n]) => l + (n > 1 ? ' x' + n : '')).join(' | '));
