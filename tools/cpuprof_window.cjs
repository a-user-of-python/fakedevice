// cpuprof_window.cjs <from icount> <to icount>: V8 CPU profile of the wasm core over one icount window only.
// Prints self time per function (wasm functions keep their Rust names). Uses snap.cjs env (OVERLAY, EXTRA_TC, CORE, KJIT).
const insp = require('inspector'), S = require('../build/snap.cjs');
const [from, to] = process.argv.slice(2).map(Number);
const m = S.machine(() => {});
while (m.icount < from && m.status === 'ready') m.run(2e6);
const s = new insp.Session(); s.connect();
s.post('Profiler.enable', () => s.post('Profiler.start', () => {
  const t = Date.now(), i0 = m.icount;
  while (m.icount < to && m.status === 'ready') m.run(2e6);
  const secs = (Date.now() - t) / 1e3;
  s.post('Profiler.stop', (err, { profile: p }) => {
    const self = new Map(), byId = new Map(p.nodes.map(n => [n.id, n]));
    p.samples.forEach((id, i) => { const k = byId.get(id).callFrame.functionName.replace(/^_R\w*?krnl_core/, '').slice(0, 100); self.set(k, (self.get(k) || 0) + (p.timeDeltas[i] || 0)); });
    if (process.env.PARENTS) {   // self time of functions matching PARENTS, split by caller
      const parent = new Map(); for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n);
      const by = new Map(); p.samples.forEach((id, i) => { const n = byId.get(id); if (!n.callFrame.functionName.includes(process.env.PARENTS)) return;
        let q = parent.get(n.id), k = ''; for (let d = 0; d < 3 && q; d++, q = parent.get(q.id)) k += ' < ' + q.callFrame.functionName.replace(/^_R\w*?krnl_core/, '').slice(0, 50);
        by.set(k, (by.get(k) || 0) + (p.timeDeltas[i] || 0)); });
      console.log([...by].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => (v / 1e3).toFixed(0) + 'ms' + k).join('\n'));
    }
    const tot = [...self.values()].reduce((a, b) => a + b, 0);
    console.log('window MIPS', ((m.icount - i0) / secs / 1e6).toFixed(1));
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => (100 * v / tot).toFixed(1) + '% ' + k).join('\n'));
  });
}));
