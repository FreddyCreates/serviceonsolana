import {spawnSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const dir=fileURLToPath(new URL('./',import.meta.url));
mkdirSync(dir,{recursive:true});
for(let mode=0;mode<3;mode++)for(const variant of ['scalar','simd']){
 const result=spawnSync('clang',['--target=wasm32','-O3','-nostdlib',variant==='simd'?'-msimd128':'-mno-simd128',`-DMODE=${mode}`,'-Wl,--no-entry','-Wl,--export=run','-Wl,--strip-all','-Wl,--initial-memory=131072','-Wl,--max-memory=131072','kernels.c','-o',`${mode}-${variant}.wasm`],{cwd:dir,encoding:'utf8'});
 if(result.status!==0)throw Error(result.stderr||result.error?.message||'Compiler failed');
}
