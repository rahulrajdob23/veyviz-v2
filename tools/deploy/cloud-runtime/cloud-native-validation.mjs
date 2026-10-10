import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {hash,readPin,privateDirectory,sameBirth,listeners} from './linux-custody.mjs';

// These files are additionally pinned by the canonical executor source-control allowlist.
export const cloudReaderSHA256=hash(fs.readFileSync(new URL('./initialized-auth-cloud01.cjs',import.meta.url)));
export const cloudLauncherSHA256=hash(fs.readFileSync(new URL('./auth-owner.mjs',import.meta.url)));
const parse=ref=>JSON.parse(readPin(ref));
const equal=(a,b,message)=>assert(JSON.stringify(a)===JSON.stringify(b),message);
const fresh=value=>Number.isFinite(Date.parse(value))&&Date.parse(value)<=Date.now()&&Date.parse(value)>Date.now()-900000;
export function assertLinuxIdentity(row) {
  assert(Number.isSafeInteger(row.pid)&&row.pid>0&&/^[a-f0-9-]{36}$/.test(row.bootId)&&/^\d+$/.test(row.kernelStartTicks)&&Number.isFinite(Date.parse(row.kernelBirthUtc))&&row.birthSource==='linux-proc-stat-startticks-and-boot-id','Exact Linux kernel birth required');
  assert(row.bootId===fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim(),'Linux boot lineage changed');
  assert(!sameBirth(row),'Original Linux kernel birth still present');
}
export function assertCloudAuthTransport(custody,result,admission) {
  assert(process.platform==='linux'&&result.platform==='linux-cloud-build'&&admission.platform==='linux-cloud-build','Cloud observation cannot reuse Windows facts');
  privateDirectory(admission.privateDirectory);
  assert(custody.reader.sha256===cloudReaderSHA256&&custody.owningLauncher.sha256===cloudLauncherSHA256,'Reviewed Cloud reader/owner source changed');
  readPin(custody.reader);readPin(custody.owningLauncher);
  const transport=admission.transport;
  assert(transport?.kind==='owned-keycloak-service-loopback-transport-v1'&&transport.platform==='linux-cloud-build'&&transport.project==='veyviz-staging'&&transport.namespace==='veyviz-staging'&&transport.context==='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'&&/^https:\/\/[a-z0-9.-]+\.ts\.net$/.test(transport.logicalOrigin)&&admission.baseURL===transport.logicalOrigin+'/keycloak'&&transport.actualOrigin==='http://127.0.0.1:18080'&&transport.privateTlsRouteQualified===false&&result.privateTlsRouteQualified===false&&transport.kubeconfigOrigin==='current-cloud-build-adc-gke-credentials','Actual Cloud GKE loopback transport required');
  equal(result.transport,transport,'Cloud transport binding changed');equal(transport.launcher,custody.owningLauncher,'Cloud launcher binding changed');readPin(transport.kubeconfig);
  const service=transport.service,nativeService=parse(service.native);
  assert(service.name==='keycloak'&&service.namespace==='veyviz-staging'&&service.port===8080&&/^[a-f0-9-]{36}$/.test(service.uid)&&nativeService.metadata?.uid===service.uid&&nativeService.metadata?.name===service.name&&nativeService.metadata?.namespace===service.namespace&&nativeService.spec?.ports.filter(row=>row.port===8080).length===1,'Native Cloud Service identity changed');
  const startup=parse(transport.startup),terminal=parse(custody.transportTerminal),closure=parse(custody.transportClosure);
  assert(startup.kind==='owned-keycloak-loopback-startup-v1'&&startup.platform==='linux-cloud-build'&&startup.preexistingListener===false&&startup.ready===true&&startup.resourceMutations===0&&startup.actualOrigin===transport.actualOrigin&&fresh(startup.readyUtc)&&Date.parse(startup.readyUtc)<=Date.parse(result.atUtc)&&startup.sockets?.length===1&&startup.sockets[0].address==='0100007F:46A0'&&/^\d+$/.test(startup.sockets[0].inode),'Owned Linux socket startup required');
  for(const key of ['service','launcher','kubeconfig'])equal(startup[key],transport[key],'Cloud startup source changed');
  assert(terminal.kind==='owned-keycloak-loopback-owner-terminal-v1'&&terminal.platform==='linux-cloud-build'&&terminal.completed===true&&terminal.ownerExitCode===0&&terminal.resourceMutations===0&&terminal.listenerAbsent===true&&terminal.physicalLeaseReleased===true&&terminal.postTerminalResidualChildCount===0&&fresh(terminal.finishedUtc)&&Date.parse(terminal.startedUtc)<=Date.parse(startup.readyUtc)&&Date.parse(terminal.finishedUtc)>=Date.parse(result.finishedUtc),'Linux owner terminal required');
  for(const [key,ref] of Object.entries({reader:custody.reader,launcher:custody.owningLauncher,capture:result.capture,admission:result.admission,startup:transport.startup}))equal(terminal[key],ref,'Linux terminal pin changed');
  assert(closure.kind==='independent-owned-loopback-transport-closure-v1'&&closure.platform==='linux-cloud-build'&&closure.listenerAbsent===true&&closure.physicalMutexAcquired===true&&closure.allRecordedBirthsAbsent===true&&closure.resourceMutations===0&&closure.historicalDescendantCensusComplete===false&&fresh(closure.checkedAtUtc)&&Date.parse(closure.checkedAtUtc)>=Date.parse(terminal.finishedUtc),'Independent Linux transport closure required');
  equal(closure.terminal,custody.transportTerminal,'Linux closure source changed');
  const identities=[...terminal.observedExactIdentities,terminal.owningLauncherIdentity];
  const keys=rows=>rows.map(({pid,bootId,kernelStartTicks})=>({pid,bootId,kernelStartTicks}));
  equal(keys(closure.identities),keys(identities),'Linux exact-birth vector changed');
  assert(identities.some(row=>row.pid===startup.bridge.pid&&row.bootId===startup.bridge.bootId&&row.kernelStartTicks===startup.bridge.kernelStartTicks),'Started Linux bridge absent from closure vector');
  assert(new Set(identities.map(row=>`${row.pid}/${row.bootId}/${row.kernelStartTicks}`)).size===identities.length,'Duplicate Linux identity vector');
  for(const row of closure.identities){assert(row.currentAbsent===true,'Linux absence flag missing');assertLinuxIdentity(row);}
  assert(listeners().length===0,'Loopback listener remains');
  const native=parse(result.capture),metadataClosure=parse(admission.independentClosure),ownerClosure=parse(custody.independentClosure);
  assert(native.platform==='linux-cloud-build'&&metadataClosure.platform==='linux-cloud-build'&&ownerClosure.platform==='linux-cloud-build','Platform lineage changed');
  for(const row of metadataClosure.children)assertLinuxIdentity(row);
  for(const row of metadataClosure.workerIdentities)assertLinuxIdentity(row);
  for(const row of ownerClosure.observedExactIdentities)assertLinuxIdentity(row);
}
