// This gate is producer evidence only; terminal provider verification is external.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const root='/workspace/artifacts';
function read(name){const p=`${root}/${name}`,s=fs.lstatSync(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.size<65536);return fs.readFileSync(p,'utf8');}
for(const name of ['i5-current-effect.status','i5-current-effect-seal.status','i5-current-effect-retain.status','i5-current-effect-cleanup.status','i5-current-effect-final-retain.status'])assert.equal(read(name).trim(),'0',`${name} failed`);
const result=JSON.parse(read('i5-current-effect.result.json'));
assert.deepEqual(result,{kind:'i5-current-effect-result-v1',producerEvidenceOnly:true,runtimeAcceptance:false});
process.stdout.write(JSON.stringify(result)+'\n');
