'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
const paths={main:'artifacts/workflow-recovery-20261001/execution/drawing/D18-native-transaction-2026-10-04T02-36-08.956Z-fcea067c-62d9-47f5-ba90-19d833eedd65.json',cold:'artifacts/workflow-recovery-20261001/execution/drawing/D18-native-transaction-2026-10-04T02-36-30.888Z-e1f6165c-d562-4a8b-91f4-841d30b5ac9e.json'};
const main=JSON.parse(fs.readFileSync(path.join(root,paths.main))),cold=JSON.parse(fs.readFileSync(path.join(root,paths.cold)));
const checks=[];
assert.equal(main.status,'pass');assert.equal(main.checks.length,8);assert(main.checks.every(c=>c.passed));assert.equal(cold.status,'pass');assert.equal(cold.checks.length,3);assert(cold.checks.every(c=>c.passed));assert.deepEqual(main.cleanupErrors??[],[]);assert.deepEqual(cold.cleanupErrors??[],[]);
assert.equal(cold.main.sha,sha(fs.readFileSync(path.join(root,paths.main))));
assert.deepEqual(main.storageFailures.map(c=>c.label),['second_rule_storage','measurement_outbox_storage','topology_outbox_storage']);assert(main.storageFailures.every(c=>c.code===121&&c.allRowsUnchanged&&c.nativeViewsUnchanged));
checks.push({name:'actual invalid second rule and three Mongo 121 storage failures plus fresh owner retry and one independent cold',passed:true});
assert.deepEqual(main.originalBefore,main.originalAfter);assert.notEqual(main.dbName,main.sourceDb);assert.equal(main.initialViews.public.published.calibrationVersion,4);assert.equal(main.finalViews.public.published.calibrationVersion,5);
const rows=require('bson').EJSON.deserialize(main.cloneAfter.camera_calibrations).filter(r=>r.tenantId===main.tenantId&&r.registryId===main.registryId&&Number(r.calibrationVersion)===5);assert.equal(rows.length,1);assert.equal(rows[0].reviewedPublication.publishRequestId,main.reviewed.publishRequestId);
checks.push({name:'one exact reviewed complete new revision in isolated clone, entire original preserved',passed:true});
let pairs=0;
for(const [file,hash]of Object.entries(main.pins)){const p=path.join(root,file);assert.equal(sha(fs.readFileSync(p)),hash,'current pin:'+file);if(file.includes('services'+path.sep)&&file.includes(path.sep+'dist'+path.sep)&&file.endsWith('.js')){const source=file.replace(path.sep+'dist'+path.sep,path.sep+'src'+path.sep).replace(/\.js$/,'.ts');if(main.pins[source]){assert(fs.statSync(p).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,'dist freshness:'+file);pairs++;}}}
assert(pairs>50);checks.push({name:'current source and compiled native graph pins and freshness',passed:true});
const proof={status:'pass',checks,receipts:Object.fromEntries(Object.entries(paths).map(([k,p])=>[k,{path:p,sha256:sha(fs.readFileSync(path.join(root,p)))}])),sourceDistPairs:pairs,originalCollections:Object.keys(main.originalAfter).length,originalRows:Object.values(main.originalAfter).reduce((n,r)=>n+r.length,0),limits:main.limits};
fs.writeFileSync(path.join(__dirname,'D18-final-independent-verification.json'),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({status:proof.status,checks:checks.length,pairs,originalRows:proof.originalRows}));
