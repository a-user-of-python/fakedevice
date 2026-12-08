// Kernel-boot profile on the WASM core (needs the "prof" build):
//   (cd wasm && cargo build --release --target wasm32-unknown-unknown --features prof --target-dir target-prof)
//   node prof_wasm.cjs <icount>
// Prints how instructions ran (block / fast step / slow decoder) and the hottest slow words.
process.env.CORE = 'wasm';
process.env.KRNL_WASM = process.env.KRNL_WASM || __dirname + '/../wasm/target-prof/wasm32-unknown-unknown/release/krnl_core.wasm';
const SN = require('./snap.cjs');
const lim = Number(process.argv[2] || 100e6);
const m = SN.machine(() => {});
const t0 = Date.now();
SN.runTo(m, lim);
const s = (Date.now() - t0) / 1000, e = m.exports;
const path = [0, 1, 2].map(i => Number(e.krnl_prof_path(i))), tot = path.reduce((a, b) => a + b, 0);
console.log('icount', m.icount, 'status', m.status, 'secs', s.toFixed(1), 'MIPS', (m.icount / s / 1e6).toFixed(1));
console.log('block', (100 * path[0] / tot).toFixed(1) + '%', 'fast-step', (100 * path[1] / tot).toFixed(1) + '%', 'slow', (100 * path[2] / tot).toFixed(1) + '%');
const evn = ['block entries', 'block builds', 'read misses', 'write misses', 'fetch misses', 'single steps', 'checked blocks', 'mmio reads', 'tlb walks', 'code-page writes', 'jit calls', 'jit insns', 'region compiles'];
console.log(evn.map((n, i) => n + ' ' + Number(e.krnl_prof_ev(i))).join(', '));
const hist = [...Array(2048).keys()].map(i => [i, Number(e.krnl_prof_hist(i))]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
console.log('slow by insn>>21:'); for (const [k, c] of hist.slice(0, 30)) console.log('  ' + (k << 21 >>> 0).toString(16).padStart(8, '0'), (100 * c / tot).toFixed(2) + '%');
const words = [...Array(8192).keys()].map(i => e.krnl_prof_word(i)).map(v => [Number(BigInt.asUintN(64, v) >> 32n), Number(BigInt.asUintN(64, v) & 0xFFFFFFFFn)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
console.log('hot slow words:'); console.log(words.slice(0, 60).map(([w, c]) => w.toString(16).padStart(8, '0') + ':' + c).join(' '));
