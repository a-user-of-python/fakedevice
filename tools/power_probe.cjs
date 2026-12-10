// power_probe.cjs: boot with BUTTONS=1 to the shell, save a snapshot, then inject an SMC notification (op 0x18) and report
// breakpoint hits in AppleSMC's message handler / AppleSMCPMU's HID callout. Env: OVERLAY, EXTRA_TC (as checkpoints.cjs).
process.env.CORE = 'wasm'; process.env.BUTTONS = '1';
const S = require('../build/snap.cjs'), fs = require('fs');
let u = ''; const m = S.machine(c => u += String.fromCharCode(c));
const snapFile = process.argv[2] || 'runs/ckpt/btn.shell.snap';
if (fs.existsSync(snapFile)) { const s = S.load(snapFile); m.restore(s.snap); u = s.uart; }
else { while (!u.includes('krnl11#') && m.icount < 6e9 && (m.status === 'ready' || m.status === 'wfi')) m.run(5e6); S.save(m, snapFile, u); }
console.log('at', m.icount, 'shell', u.includes('krnl11#'));
const e = m.exports, hx = v => BigInt.asUintN(64, BigInt(v)).toString(16);
const smc = m.dev.smc, PCS = [0xfffffff008536b30n, 0xfffffff00853a02cn, 0xfffffff008544cfcn];
function inject(msg, ep) { console.log('inject', msg.toString(16), 'ep', ep); smc.push(msg, ep); }
function watch(n) { const hits = []; let done = 0; while (done < n) { for (const pc of PCS) { e.krnl_set_bp(pc); m.run(250000); done += 250000; if (e.krnl_bp_hit()) { hits.push(hx(pc) + '@' + m.icount); e.krnl_set_bp(0n); m.run(1000); } } } e.krnl_set_bp(0n); return hits; }
for (const [msg, ep] of (process.argv.slice(3).length ? process.argv.slice(3).map(a => { const [x, y] = a.split(':'); return [BigInt('0x' + x), BigInt(y || 0x20)]; }) : [[0x18n | (0x72010101n << 32n), 0x20n]])) {
  inject(msg, ep); console.log('hits', watch(4e6).join(' ')); }
console.log('smc log tail', JSON.stringify(smc.log.slice(-8), (k, v) => typeof v === 'bigint' ? v.toString(16) : v));
