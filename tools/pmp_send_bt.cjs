// pmp_send_bt.cjs: backtrace of every AP write to the PMP mailbox send register (0x8808). Same env as panic_probe.cjs.
process.env.CORE='wasm';process.env.BUTTONS=process.env.BUTTONS??'0';
const S=require('../build/snap.cjs');
let u='';const m=S.machine(c=>u+=String.fromCharCode(c));
const e=m.exports,hx=v=>BigInt.asUintN(64,BigInt(v)).toString(16);
const rd=va=>{const pa=BigInt.asUintN(64,BigInt(e.krnl_debug_va2pa(va)));return pa===(1n<<64n)-1n?null:BigInt.asUintN(64,BigInt(e.krnl_read_phys(pa,8)))};
const p=m.dev.pmp,w=p.write.bind(p);
p.write=(off,val,...r)=>{ if(Number(off)===0x8808){let fp=BigInt.asUintN(64,BigInt(e.krnl_get_x(29))),out=[hx(e.krnl_get_x(30))];for(let i=0;i<16&&fp;i++){const lr=rd(fp+8n),n=rd(fp);if(lr===null||n===null)break;out.push((lr|0xFFFFFF8000000000n).toString(16));fp=n;}
  console.log('ic',m.icount,'send',hx(p.regs&&p.regs.get(0x8800)||0),'bt',out.join(' '));}
  return w(off,val,...r);};
while(m.icount<Number(process.env.MAXIC||1.6e9)&&!/panic\(/.test(u.slice(-4000)))m.run(5e6);
console.log('end',m.icount);
