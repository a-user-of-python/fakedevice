const S=require('/home/user/fakedevice/build/snap.cjs'); let u=''; const m=S.machine(c=>u+=String.fromCharCode(c));
process.env.CORE = 'wasm';   // r94 runs before this line used the JS engine (no coprocessor, no tickDiv): invalid
const max=+(process.env.MAX||6e9); let last=0;
while(m.icount<max && (m.status==='ready'||m.status==='wfi')) { m.run(5e6);
  if (/panic\(|krnl11#/.test(u.slice(Math.max(0,last-200)))) break; last=u.length;
  if (m.icount % 1e8 < 5e6) { require('fs').writeFileSync('/home/user/fakedevice/runs/r94.uart.txt',u); console.log('ic', m.icount, 'uart', u.length); } }
require('fs').writeFileSync('/home/user/fakedevice/runs/r94.uart.txt',u); console.log('status',m.status,m.icount);
