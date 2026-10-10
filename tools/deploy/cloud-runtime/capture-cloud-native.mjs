import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {pin,readPin,writeJSON,privateDirectory,runOwned,sameBirth,probeLease,listeners} from './linux-custody.mjs';

const sourceDirectory=path.dirname(fileURLToPath(import.meta.url));
export async function captureCloud(inputPath,directory) {
  assert(process.platform==='linux','Cloud Linux required');assert(/^\/run\/veyviz-private\/capture-[a-f0-9]{32}$/.test(directory),'Unique private capture directory required');
  privateDirectory(path.dirname(directory));fs.mkdirSync(directory,{mode:0o700});privateDirectory(directory);
  const manifest=JSON.parse(fs.readFileSync(inputPath,'utf8'));
  assert(manifest.repositoryRoot&&path.isAbsolute(manifest.repositoryRoot)&&/^[a-f0-9]{40}$/.test(manifest.executorCommit),'Qualified Cloud source required');
  const metadataWorker=await runOwned(process.execPath,[path.join(sourceDirectory,'capture-metadata.mjs'),'--worker',inputPath,directory],directory,'metadata-worker',{timeout:300000});
  const nativeObservation=pin(path.join(directory,'native-observation.actual.json')),capture=JSON.parse(readPin(nativeObservation));
  assert(capture.completed&&capture.leaseReleased&&capture.remainingOwnedChildren.length===0,'Native capture incomplete');
  assert(metadataWorker.identities.every(row=>!sameBirth(row))&&capture.children.every(row=>!sameBirth(row)),'Native children remain');
  const metadataClosure=writeJSON(path.join(directory,'metadata-closure.actual.json'),{kind:'independent-auth-hook-readonly-child-closure',platform:'linux-cloud-build',checkedAtUtc:new Date().toISOString(),source:nativeObservation,originalChildrenAbsent:true,mutexIndependentlyUnheld:probeLease('/run/veyviz-private/.cloud-runtime-observation-lease'),accepted:false,mutations:0,children:capture.children.map(row=>({...row,sameBirthPresent:sameBirth(row)})),workerIdentities:metadataWorker.identities.map(row=>({...row,currentAbsent:!sameBirth(row)})),historicalDescendantCensusComplete:false});
  await runOwned(process.execPath,[path.join(sourceDirectory,'auth-owner.mjs'),'--worker',inputPath,directory],directory,'auth-owner-worker',{timeout:340000});
  const id=path.basename(directory).slice(-32),result=pin(path.join(directory,'initialized-auth-cloud01-'+id+'.actual.json')),attempt=pin(path.join(directory,'initialized-auth-cloud01-'+id+'.attempt.json'));
  const transportTerminal=pin(path.join(directory,'transport-terminal.actual.json')),terminal=JSON.parse(readPin(transportTerminal)),owner=JSON.parse(readPin(result));
  const identities=[...terminal.observedExactIdentities,terminal.owningLauncherIdentity];
  assert(terminal.completed&&identities.length>0&&identities.every(row=>!sameBirth(row))&&listeners().length===0,'Auth transport handback refused');
  const transportClosure=writeJSON(path.join(directory,'transport-closure.actual.json'),{kind:'independent-owned-loopback-transport-closure-v1',platform:'linux-cloud-build',checkedAtUtc:new Date().toISOString(),terminal:transportTerminal,listenerAbsent:listeners().length===0,physicalMutexAcquired:probeLease('/run/veyviz-private/.cloud-runtime-observation-lease'),allRecordedBirthsAbsent:true,resourceMutations:0,identities:identities.map(row=>({...row,currentAbsent:!sameBirth(row)})),historicalDescendantCensusComplete:false});
  const independentClosure=writeJSON(path.join(directory,'owner-closure.actual.json'),{kind:'root-independent-initialized-auth-observer-process-handback-v1',platform:'linux-cloud-build',checkedAtUtc:new Date().toISOString(),recordedObserverVectorComplete:true,historicalDescendantCensusComplete:false,owningLauncherAbsent:!sameBirth(terminal.owningLauncherIdentity),physicalMutexAcquired:probeLease('/run/veyviz-private/.cloud-runtime-observation-lease'),resourceHandbackQualified:true,postTerminalResidualChildCount:0,reader:terminal.reader,admission:owner.admission,capture:nativeObservation,resultPath:result.path,resultSha256:result.sha256,attemptJournalPath:attempt.path,attemptJournalSha256:attempt.sha256,owningLauncherPath:terminal.launcher.path,owningLauncherSha256:terminal.launcher.sha256,observedExactIdentities:identities.map(row=>({...row,currentAbsent:!sameBirth(row)})),accepted:false});
  const bundle={kind:'cloud-native-custody-capture-bundle-v1',platform:'linux-cloud-build',atUtc:new Date().toISOString(),executorCommit:manifest.executorCommit,nativeObservation,metadataClosure,initializedAuthObservation:{result,reader:terminal.reader,attempt,independentClosure,owningLauncher:terminal.launcher,transportTerminal,transportClosure},accepted:false,runtimeWrites:0,familyClosures:0};
  return writeJSON(path.join(directory,'capture-bundle.actual.json'),bundle);
}
if(process.argv[2]==='--input') {
  assert(process.argv.length===6&&process.argv[4]==='--output','Exact input/output arguments required');
  captureCloud(process.argv[3],process.argv[5]).then(ref=>console.log(JSON.stringify(ref))).catch(()=>{console.error('CLOUD_NATIVE_CUSTODY_CAPTURE_REFUSED');process.exitCode=1;});
}
