import {parentPort,workerData} from 'node:worker_threads';
try {
 const module=new WebAssembly.Module(workerData.bytes);
 if(WebAssembly.Module.imports(module).length)throw Error('Host imports prohibited');
 if(!WebAssembly.Module.exports(module).some(e=>e.name==='run'&&e.kind==='function'))throw Error('Missing run export');
 const instance=new WebAssembly.Instance(module,{});
 const fn=instance.exports.run;
 if(fn.length!==workerData.args.length)throw Error('Argument count mismatch');
 const result=fn(...workerData.args);
 if(!Number.isInteger(result)||result<-2147483648||result>2147483647)throw Error('Expected signed i32 result');
 parentPort.postMessage({ok:true,result});
} catch(e){parentPort.postMessage({ok:false,error:String(e.message).slice(0,160)});}
