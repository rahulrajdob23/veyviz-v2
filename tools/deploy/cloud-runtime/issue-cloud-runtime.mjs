import {assertComponentTemplate,verifyComponentIssued} from './component-selection.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {pin,readPin,privateDirectory,runOwned} from './linux-custody.mjs';

const directory=path.dirname(fileURLToPath(import.meta.url));
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
export async function issueCloud(inputPath,capturePath,output,{run=runOwned}={}) {
  assert(process.platform==='linux'&&/^\/run\/veyviz-private\/issued-[a-f0-9]{32}$/.test(output),'Unique private Cloud issuance directory required');
  const input=JSON.parse(fs.readFileSync(inputPath,'utf8')),sourceInputs=input.issuanceInputs;
  assert(sourceInputs&&input.rootReviewed===true,'Root reviewed issuance inputs required');
  for(const name of sourceInputs.componentSelection?['componentSelection','tailTerminal','operationLease','originalRun']:['baselineSelection','tailTerminal','operationLease','diagnosticReview','heldNative','originalRun','origins'])readPin(sourceInputs[name]);
  if(sourceInputs.componentSelection)assertComponentTemplate(JSON.parse(readPin(sourceInputs.componentSelection)),input);
  const lease=JSON.parse(readPin(sourceInputs.operationLease));
  assert(JSON.stringify(canonical(input.lease))===JSON.stringify(canonical(lease)),'Single immutable operation lease required');
  assert(lease.hardDeadlineUtc===input.hardDeadlineUtc&&Date.parse(lease.hardDeadlineUtc)>Date.now(),'Original hard deadline elapsed');
  assert(lease.executorCommit===input.executorCommit,'Lease executor changed');
  const capture=JSON.parse(fs.readFileSync(capturePath,'utf8'));assert(capture.executorCommit===input.executorCommit,'Capture executor changed');
  privateDirectory(path.dirname(output));fs.mkdirSync(output,{mode:0o700});privateDirectory(output);
  const env={...process.env,OWNER_EXECUTOR_COMMIT:input.executorCommit,ROOT_CLOUD_REPOSITORY:input.repositoryRoot};
  await run(process.execPath,[path.join(directory,'prepare-cloud-runtime.mjs'),inputPath,capturePath,output],output,'prepare',{env,timeout:120000});
  const preparation=path.join(output,'preparation.actual.json');
  await run(process.execPath,[path.join(directory,'review-cloud-runtime.mjs'),preparation],output,'source-review',{env,timeout:120000});
  const admitted=path.join(output,'source-admission.actual.json');
  await run(process.execPath,[path.join(directory,'render-cloud-runtime.mjs'),admitted],output,'native-render',{env,timeout:300000});
  const renders=fs.readdirSync(output).filter(name=>/^native-render-preparation-native-.+\.actual.json$/.test(name));assert(renders.length===1,'Exact fresh native render required');
  await run(process.execPath,[path.join(directory,'finalize-cloud-runtime.mjs'),admitted,path.join(output,renders[0])],output,'issuance',{env,timeout:120000});
  const result=pin(path.join(output,'issued.actual.json')),issued=JSON.parse(readPin(result));
  assert(issued.kind==='focused-runtime-custody-issuance-only'&&issued.attempt===lease.attempt&&issued.executorCommit===input.executorCommit&&issued.runtimeWrites===0&&issued.familyClosures===0&&issued.accepted===false,'Custody issuance binding changed');
  if(sourceInputs.componentSelection)await verifyComponentIssued(input,issued,JSON.parse(readPin(issued.custody)),JSON.parse(readPin(issued.iteration)));
  return result;
}
if(process.argv[2]==='--input') {
  assert(process.argv.length===8&&process.argv[4]==='--capture'&&process.argv[6]==='--output','Exact input/capture/output arguments required');
  issueCloud(process.argv[3],process.argv[5],process.argv[7]).then(ref=>console.log(JSON.stringify(ref))).catch(()=>{console.error('CLOUD_RUNTIME_ISSUANCE_REFUSED');process.exitCode=1;});
}
