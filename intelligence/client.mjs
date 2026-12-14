import {createHash} from 'node:crypto';
export function createClient({url,key,timeoutMs=30000,request=fetch}){
 const endpoint=new URL(url);if(endpoint.protocol!=='https:'&&!(endpoint.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)))throw Error('Remote API requires HTTPS');
 if(endpoint.username||endpoint.password||endpoint.hash||typeof key!=='string'||key.length<32||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw Error('Invalid client configuration');
 return async(op,input)=>{const r=await request(endpoint,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({op,input}),signal:AbortSignal.timeout(timeoutMs),redirect:'error'});const b=await r.json();if(!r.ok)throw Object.assign(Error(b.error||'Request failed'),{status:r.status});if(b.schema!=='coffer-intelligence/v1'||b.operation!==op||!Object.hasOwn(b,'result')||createHash('sha256').update(JSON.stringify(b.result)).digest('hex')!==b.resultSha256)throw Error('Invalid response envelope');return b.result;};
}
