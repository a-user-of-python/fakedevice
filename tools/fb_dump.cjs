// fb_dump.cjs <snap> <out.png>: restore a snapshot and write the page framebuffer (PA 0x900000000, 828x1792 BGRX) as a PNG (needs python3 + Pillow).
process.env.CORE='wasm'; process.env.GFX_MBOX='1';
const S=require('../build/snap.cjs'), fs=require('fs'), cp=require('child_process'); const [file,out]=process.argv.slice(2);
const m=S.machine(()=>{}); m.restore(S.load(file).snap); const W=828,H=1792; const b=Buffer.from(m.readBlock(0x900000000n,W*H*4)); const rgb=Buffer.alloc(W*H*3); let lit=0;
for(let i=0;i<W*H;i++){ rgb[i*3]=b[i*4+2]; rgb[i*3+1]=b[i*4+1]; rgb[i*3+2]=b[i*4]; if(b[i*4]|b[i*4+1]|b[i*4+2]) lit++; }
fs.writeFileSync(out+'.ppm',Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`),rgb])); cp.execFileSync('python3',['-c','import sys;from PIL import Image;Image.open(sys.argv[1]).save(sys.argv[2])',out+'.ppm',out]); fs.unlinkSync(out+'.ppm'); console.log('lit',lit,'->',out);
