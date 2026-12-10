// Checks build/agx_isa.js against Mesa's disassembler cases (build/agx/isa-cases.txt, MIT): instruction name and
// length for every case; prints mismatches. Usage: node tools/agx_isa_test.cjs [-v]
const A = require('../build/agx_isa.js'); const fs = require('fs');
const cases = fs.readFileSync(__dirname + '/../build/agx/isa-cases.txt', 'utf8').trim().split('\n');
let ok = 0, bad = 0;
for (const c of cases) {
  const hex = c.split(' ')[0], ref = c.slice(hex.length).trim();
  const bytes = Buffer.from(hex + 'cafebabe'.repeat(4), 'hex');
  const d = A.decode(bytes, 0);
  const refName = ref.split(/\s+/)[0];
  const good = d && d.len === hex.length / 2 && (d.display === refName || d.name === refName);
  if (good) ok++; else { bad++; if (bad <= 15 || process.argv[2] === '-v') console.log('MISMATCH', hex, '| ref:', ref, '| got:', d ? d.display + ' len ' + d.len : null); }
}
console.log(`agx isa: ${ok}/${cases.length} name+length match, ${bad} mismatches`);
process.exit(bad ? 1 : 0);
