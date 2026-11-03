'use strict';
// Test-only scheduler around the already-qualified native runner. The migration function is otherwise unchanged.
const fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync('/workspace/results/fixture-runner.js','utf8');
const marker="step.handle.createIndex(step.key, Object.assign({}, step.options, {name: step.declared.name}));";
assert.equal(source.split(marker).length,2,'NATIVE_CREATE_ANCHOR_CHANGED');
const gate="if (process.env.FIXTURE_MODE === 'overlap') { const gate = database.getCollection('_fixture_barrier'); gate.updateOne({_id:'job'},{$set:{planned:true}},{upsert:true}); let released=false; for(let i=0;i<600;i++){if(gate.findOne({_id:'job'})?.modelIndexed===true){released=true;break;} sleep(50);} if(!released)throw new Error('fixture_overlap_barrier_timeout'); }\n      ";
const tail="\ndb.getCollection('_fixture_barrier').updateOne({_id:'job'},{$set:{done:true}},{upsert:true});\n";
fs.writeFileSync('/workspace/results/fixture-race-runner.js',source.replace(marker,gate+marker)+tail,{flag:'wx'});
