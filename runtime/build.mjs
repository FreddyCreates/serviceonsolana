// Binary encoding of cartons.wat. ABI takes two strictly positive i32 inputs.
import {writeFileSync} from 'node:fs';
const section = (type, bytes) => [type, bytes.length, ...bytes];
const body = [0, 0x20,0, 0x41,1, 0x6b, 0x20,1, 0x6e, 0x41,1, 0x6a, 0x0b];
const module = Buffer.from([0,97,115,109,1,0,0,0,
  ...section(1,[1,0x60,2,0x7f,0x7f,1,0x7f]), ...section(3,[1,0]),
  ...section(7,[1,7,...Buffer.from('cartons'),0,0]),
  ...section(10,[1,body.length,...body])]);
new WebAssembly.Module(module);
writeFileSync(new URL('cartons.wasm',import.meta.url),module);
