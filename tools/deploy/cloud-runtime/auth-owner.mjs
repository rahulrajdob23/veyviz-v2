import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {pin,readPin,writeJSON,privateDirectory,exclusiveLease,identity,sameBirth,descendants,listeners,listenerEvidence,runOwned} from './linux-custody.mjs';
import {context} from './capture-metadata.mjs';

const ownFile=fileURLToPath(import.meta.url),realms=['bhive-workspace','kgf-studio','pukalakkatt-builders','sparemate'];
export async function observeOwner(manifest,directory) {
  privateDirectory(directory);const input=manifest.captureInputs;assert(input?.rootReviewed===true,'Separate root owner-purpose admission required');
  const capture=pin(path.join(directory,'native-observation.actual.json')),native=JSON.parse(readPin(capture));
  assert(native.completed&&native.leaseReleased&&native.remainingOwnedChildren.length===0,'Closed metadata required');
  const metadataClosure=pin(path.join(directory,'metadata-closure.actual.json'));
  for(const name of ['accountingReview','originalReader','observerModule'])readPin(input[name]);
  assert(input.observerModule.sha256==='a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e','Retained native reader required');
  const yaml=(await import('js-yaml')).default,hub=native.captures.find(row=>row.release==='veyviz-staging');
  const docs=yaml.loadAll(readPin(hub.pins.manifest).toString()).filter(Boolean),ingress=docs.filter(row=>row.kind==='Ingress'&&row.metadata.name==='keycloak-admin-tailscale');
  assert(ingress.length===1&&/^[a-z0-9.-]+\.ts\.net$/.test(ingress[0].spec?.rules?.[0]?.host),'Fresh private admin origin required');
  const logicalOrigin='https://'+ingress[0].spec.rules[0].host,actualOrigin='http://127.0.0.1:18080';
  const serviceJSON=JSON.parse(readPin(native.native.keycloakService)),service={name:'keycloak',namespace:'veyviz-staging',port:8080,uid:serviceJSON.metadata.uid,native:native.native.keycloakService};
  assert(serviceJSON.metadata.name===service.name&&serviceJSON.metadata.namespace===service.namespace&&serviceJSON.spec.ports.filter(row=>row.port===8080).length===1,'Actual Keycloak Service required');
  assert(process.env.KEYCLOAK_ADMIN&&process.env.KEYCLOAK_ADMIN_PASSWORD,'Existing private credential environment required');
  const kubeconfig=pin(process.env.KUBECONFIG),launcher=pin(ownFile),reader=pin(path.join(path.dirname(ownFile),'initialized-auth-cloud01.cjs'));
  assert(listeners().length===0,'Preexisting loopback listener refused');
  const releaseLease=exclusiveLease('/run/veyviz-private/.cloud-runtime-observation-lease');
  const startedUtc=new Date().toISOString(),owningLauncherIdentity=identity(process.pid),stdout=path.join(directory,'port-forward.stdout'),stderr=path.join(directory,'port-forward.stderr');
  const out=fs.openSync(stdout,'wx',0o600),err=fs.openSync(stderr,'wx',0o600);
  const bridge=spawn('kubectl',['--context',context,'--namespace','veyviz-staging','--request-timeout=15s','port-forward','--address','127.0.0.1','service/keycloak','18080:8080'],{detached:true,stdio:['ignore',out,err]});fs.closeSync(out);fs.closeSync(err);
  const bridgeIdentity=identity(bridge.pid);let observed=bridgeIdentity?[bridgeIdentity]:[],bridgeExit=null,bridgeFailure=null,ownerExitCode=1,admissionPin,startupPin,resultPin,attemptPin,terminalPin;
  const closed=new Promise(resolve=>{bridge.once('error',error=>{bridgeFailure=error.message;resolve();});bridge.once('close',code=>{bridgeExit=code;resolve();});});
  const census=setInterval(()=>{try {observed=descendants(observed);}catch(error){bridgeFailure=error.message;}},100);
  try {
    assert(bridgeIdentity,'Bridge kernel birth missing');const readyDeadline=Date.now()+20000;
    while(Date.now()<readyDeadline&&!bridgeFailure&&bridgeExit===null&&listeners().length===0)await new Promise(resolve=>setTimeout(resolve,100));
    assert(!bridgeFailure&&bridgeExit===null,'Bridge failed before readiness');const sockets=listenerEvidence(bridgeIdentity);
    startupPin=writeJSON(path.join(directory,'transport-startup.actual.json'),{kind:'owned-keycloak-loopback-startup-v1',platform:'linux-cloud-build',preexistingListener:false,ready:true,resourceMutations:0,actualOrigin,bridge:{pid:bridgeIdentity.pid,birthUtc:bridgeIdentity.kernelBirthUtc,...bridgeIdentity},readyUtc:new Date().toISOString(),service,launcher,kubeconfig,sockets});
    const transport={kind:'owned-keycloak-service-loopback-transport-v1',platform:'linux-cloud-build',project:'veyviz-staging',context,namespace:'veyviz-staging',logicalOrigin,actualOrigin,privateTlsRouteQualified:false,service,launcher,kubeconfig,kubeconfigOrigin:'current-cloud-build-adc-gke-credentials',startup:startupPin};
    admissionPin=writeJSON(path.join(directory,'owner-purpose-admission.actual.json'),{kind:'purpose-bounded-current-keycloak-owner-observation-admission-v1',platform:'linux-cloud-build',rootReviewed:true,maxAdminTokenExchangeAttempts:1,maxGets:96,numericRemainingAuthority:'unknown',observerQualification:'retained-read-observer-only',realms,capture,independentClosure:metadataClosure,accountingReview:input.accountingReview,originalReader:input.originalReader,observerModule:input.observerModule,privateDirectory:directory,baseURL:logicalOrigin+'/keycloak',credentialSource:input.credentialSource,transport});
    let record;
    try {record=await runOwned(process.execPath,[reader.path,admissionPin.path,admissionPin.sha256],directory,'owner-reader',{timeout:305000,env:{...process.env,NODE_PATH:[path.join(manifest.repositoryRoot,'services/iam/node_modules'),path.join(manifest.repositoryRoot,'node_modules'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter),ROOT_CLOUD_REPOSITORY:manifest.repositoryRoot,ROOT_AUTH_OWNER_EXCLUSIVE_LEASE:'ready',KEYCLOAK_BASE_URL:logicalOrigin+'/keycloak'}});}
    catch(error){if(error.record)observed.push(...error.record.identities);throw error;}
    observed.push(...record.identities);ownerExitCode=record.exitCode;
    resultPin=pin(path.join(directory,'initialized-auth-cloud01-'+path.basename(directory).slice(-32)+'.actual.json'));
    attemptPin=pin(path.join(directory,'initialized-auth-cloud01-'+path.basename(directory).slice(-32)+'.attempt.json'));
    const result=JSON.parse(readPin(resultPin));assert(result.completed&&result.configuredStatePresent,'Configured owner state missing');
  } finally {
    clearInterval(census);
    if(bridgeIdentity&&sameBirth(bridgeIdentity))process.kill(-bridge.pid,'SIGTERM');
    await Promise.race([closed,new Promise(resolve=>setTimeout(resolve,5000))]);
    if(bridgeIdentity&&sameBirth(bridgeIdentity)){process.kill(-bridge.pid,'SIGKILL');await closed;}
    observed=[...new Map(observed.map(row=>[`${row.pid}/${row.bootId}/${row.kernelStartTicks}`,row])).values()];
    const residual=observed.filter(sameBirth);releaseLease();
    terminalPin=writeJSON(path.join(directory,'transport-terminal.actual.json'),{kind:'owned-keycloak-loopback-owner-terminal-v1',platform:'linux-cloud-build',startedUtc,finishedUtc:new Date().toISOString(),completed:ownerExitCode===0&&!bridgeFailure&&residual.length===0&&listeners().length===0,ownerExitCode,resourceMutations:0,listenerAbsent:listeners().length===0,physicalLeaseReleased:true,postTerminalResidualChildCount:residual.length,reader,launcher,capture,admission:admissionPin??null,startup:startupPin??null,observedExactIdentities:observed,owningLauncherIdentity,bridgeExitCode:bridgeExit,stdout:pin(stdout),stderr:pin(stderr),historicalDescendantCensusComplete:false});
  }
  return {result:resultPin,reader,attempt:attemptPin,owningLauncher:launcher,transportTerminal:terminalPin};
}
if(process.argv[2]==='--worker')observeOwner(JSON.parse(fs.readFileSync(process.argv[3],'utf8')),process.argv[4]).catch(()=>{console.error('CLOUD_OWNER_OBSERVATION_REFUSED');process.exitCode=1;});
