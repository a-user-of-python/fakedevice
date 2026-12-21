// agx_pipeline_test.cjs: the words after a pipeline's shader word (build/agx_job.js parsePipeline), byte patterns as seen in guest memory (r143).
const { parsePipeline } = require('../build/agx_job.js');
let bad = 0; const check = (n, ok, x) => { console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : x); if (!ok) bad++; };
const parse = hex => { const b = Buffer.from(hex.replace(/ /g, ''), 'hex'); return parsePipeline({ bytes: (va, n) => { const o = new Uint8Array(n); o.set(b.subarray(Number(va), Number(va) + n)); return o; } }, 0n); };
const eq = (n, hex, shader, pre, props) => { const p = parse(hex); check(n, p.shader === shader && p.preshader === pre && p.props.length === props, JSON.stringify([p.shader, p.preshader, p.props])); };
eq('no preshader, then a leftover that looks like an aligned offset', '1f8120bc81b10200 0100 0801 0000 00c0 0000', 0x2b180, null, 0);
eq('no preshader, then leftover text', '2f8120bc81d30200 0200 0801 6d6d 616e', 0x2d380, null, 0);
eq('fragment properties, then a preshader', '6f8520bc91e00200 0300 58f3 0200 3800 40c0 40e3 0200', 0x2e080, 0x2e340, 1);
eq('preshader straight after the shader word', '3f80009040db0200 0300 3800 40c0 00dc 0200 93d9 d450', 0x2db40, 0x2dc00, 0);
eq('fragment properties, no preshader', '1f8540bc123e0600 0000 58f3 0200 0801', 0x63e00, null, 1);
let threw = false; try { parse('1f8120bc81b10200 0100 7701'); } catch (e) { threw = true; } check('an unknown word is reported, not guessed', threw);
console.log(bad ? bad + ' failed' : 'all passed'); process.exitCode = bad ? 1 : 0;
