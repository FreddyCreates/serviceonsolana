import test from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../api/jupiter.mjs';
const get=(op,query={})=>({method:'GET',query:{op,...query},headers:{}});
const call=async req=>{const out={code:200};await gateway(req,{setHeader(){},status(code){out.code=code;return this},json(body){out.body=body;return this}});return out};
test('Jupiter gateway boots and defaults to read-only with no trusted region',async()=>{
 assert.equal((await call(get('config'))).body.eligible,false);
 assert.equal((await call({method:'POST',query:{op:'prepare'},headers:{},body:{}})).code,403);
 assert.equal((await call({method:'POST',query:{op:'execute'},headers:{},body:{}})).code,403);
});
