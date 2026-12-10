import { readFileSync } from 'fs';
import { createWasmMachine } from '../wasm_core.mjs';
const n=process.argv[2]; const m=await createWasmMachine(); m.exports.krnl_set_state(15,1n);
m.loadBytes(0x800000000n,new Uint8Array(readFileSync(new URL(`./out/${n}.bin`,import.meta.url)))); m.pc=0x800000000n;
const t=performance.now(); m.run(1e13); const s=(performance.now()-t)/1000; console.log(n, (m.icount/s/1e6).toFixed(0),'MIPS',s.toFixed(2),'s');
