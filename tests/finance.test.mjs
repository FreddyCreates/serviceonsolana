import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,financeCatalog} from '../finance/calculations.mjs';
import {runTool,catalog} from '../storefront/tools.mjs';
test('fee math, half-up rounding, negative net rejection',()=>{
 assert.deepEqual(calculate('fee',{amountCents:1050,feeBps:100,fixedCents:30}),{grossCents:'1050',feeCents:'41',netCents:'1009'});
 assert.throws(()=>calculate('fee',{amountCents:1,feeBps:10000,fixedCents:1}));
});
test('FX uses explicit supplied rate',()=>{
 assert.deepEqual(calculate('fx',{amountCents:10000,rateMicros:17000000,feeBps:50}),{sourceFeeMinor:'50',sourceNetMinor:'9950',targetMinor:'169150',rateSource:'caller-supplied'});
 assert.throws(()=>calculate('fx',{amountCents:1,rateMicros:0,feeBps:0}));
});
test('allocation conserves cents and rejects invalid input',()=>{
 assert.deepEqual(calculate('allocation',{amountCents:101,reserveBps:3333,operatingBps:3333}),{reserveCents:'33',operatingCents:'33',remainderCents:'35'});
 assert.throws(()=>calculate('allocation',{amountCents:100,reserveBps:7000,operatingBps:4000}));
 assert.throws(()=>calculate('allocation',{amountCents:100.1,reserveBps:1,operatingBps:1}));
 assert.throws(()=>calculate('fee',{amountCents:100,feeBps:1,fixedCents:0,other:true}));
});
test('storefront catalog exposes all finance tools; legacy fixture preserved',()=>{
 for(const s of financeCatalog){assert.ok(catalog.some(c=>c.id===s.id));const args=Object.fromEntries(s.fields.map(([k,,v])=>[k,v]));assert.deepEqual(runTool(s.id,args),calculate(s.id,args));}
 assert.equal(runTool('packing',{units:97,capacity:8}).cartons,13);
});
