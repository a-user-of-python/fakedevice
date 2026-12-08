// sep_census.cjs <snap> <toIc>: run and print the full SEP IOP register log (deduped reads) + PMGR SEP PS reg accesses.
const S = require('../build/snap.cjs');
const m = S.machine(() => {}); m.restore(S.load(process.argv[2]).snap); m.setJit(true);
while (m.status === 'ready' && m.icount < Number(process.argv[3])) m.run(1e6);
const fmt = e => e.map(x => typeof x === 'bigint' ? '0x' + x.toString(16) : x).join(' ');
const d = m.dev.sep; const out = []; for (const e of d.log) { const l = fmt(e); if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++; else out.push([l, 1]); }
console.log('SEP log', d.log.length); console.log(out.map(([l, n]) => l + (n > 1 ? ' x' + n : '')).join('\n'));
