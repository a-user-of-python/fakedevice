// ab.cjs <icount> <reps> VAR=a,b ...: alternate env settings (e.g. KFASTSYS=0,1), boot fresh each time to icount,
// print min and median CPU seconds per setting plus the UART hash (must be identical across settings).
const { spawnSync } = require('child_process');
const [lim, reps, spec] = process.argv.slice(2); const [name, vals] = spec.split('='); const vs = vals.split(',');
const t = {}; vs.forEach(v => t[v] = []);
for (let i = 0; i < Number(reps); i++) for (const v of vs) {
  const r = spawnSync('node', [__dirname + '/speed.cjs', lim], { env: { ...process.env, CORE: 'wasm', [name]: v }, encoding: 'utf8' });
  const m = /cpu MIPS ([\d.]+).*uart (\d+) (\w+)/.exec(r.stdout); if (!m) { console.log(r.stdout, r.stderr); process.exit(1); }
  t[v].push([Number(m[1]), m[3]]);
}
for (const v of vs) { const a = t[v].map(x => x[0]).sort((x, y) => x - y); console.log(name + '=' + v, 'cpu MIPS best', a[a.length - 1], 'median', a[a.length >> 1], 'all', a.join(' '), 'hashes', [...new Set(t[v].map(x => x[1]))].join(',')); }
