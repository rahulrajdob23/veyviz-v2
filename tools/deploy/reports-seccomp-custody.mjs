import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {INSTALLER_IMAGE} from './reports-seccomp-resource-admission.mjs';
export const reportsProfileControlFiles=['tools/deploy/reports-seccomp-resource-admission.mjs','tools/deploy/reports-seccomp-custody.mjs'];
export const QUALIFIED_REPORTS_IMAGE='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:a00dea60d49ac397ebdf40e25772445a5d67e4a4db4bbacc0fb2a6917dfae40d';
export const QUALIFIED_REPORTS_PROFILE='1ad39dde4ba70201a0db4ce36434adfc9d12ca47bb6c0c743150a62d6baf3044';
export function assertReportsProfileSelection(selection){
 const admission=selection.reportsSeccompProvisioning;if(!admission)return;
 assert.equal(admission.kind,'reports-seccomp-provisioning-v1');
 assert(selection.unsignedIteration&&selection.reportsComponentReuse,'Existing Reports component required');
 for(const key of ['ordinaryComponentReuse','identityComponentReuse','reportsContainmentHold','topologyAnalyticsComponentReuse','gatewayComponentReuse','bootstrapRetirement','operationsBootstrapAddition'])assert(!selection[key],'Reports profile cannot combine '+key);
 assert.equal(admission.reportsImage,QUALIFIED_REPORTS_IMAGE,'Qualified existing Reports image required');
 assert.equal(admission.profileSHA256,QUALIFIED_REPORTS_PROFILE,'Qualified current Reports profile required');
}
export function withReportsProfileControls(selection,files){assertReportsProfileSelection(selection);return selection.reportsSeccompProvisioning?[...files,...reportsProfileControlFiles].sort():files;}
export function setReportsProfileValues(packet,values){
 const admission=packet.selectedImages.reportsSeccompProvisioning;if(!admission)return;
 assertReportsProfileSelection(packet.selectedImages);
 assert(packet.selectedImages.unsignedIteration&&packet.selectedImages.reportsComponentReuse,'Existing qualified Reports component/image provenance required');
 const ref=values.images['reports-service'];assert.equal(ref.repository+'@'+ref.digest,admission.reportsImage);
 values.reportsSeccomp={enabled:true};
}
export function assertReportsProfileLive(packet,execFileSync,readPin){
 const admission=packet.selectedImages.reportsSeccompProvisioning;if(!admission)return;
 assertReportsProfileSelection(packet.selectedImages);
 const namespace='veyviz-staging-reports-node-security';
 const get=(...args)=>JSON.parse(execFileSync('kubectl',['get',...args,'--output=json'],{encoding:'utf8',maxBuffer:16*1024*1024}));
 const ns=get('namespace',namespace);
 assert.equal(ns.metadata.annotations?.['meta.helm.sh/release-name'],'veyviz-staging');
 assert.equal(ns.metadata.annotations?.['meta.helm.sh/release-namespace'],'veyviz-staging');
 const nodes=get('nodes','--selector=pool=app,kubernetes.io/os=linux,kubernetes.io/arch=amd64').items;
 assert(nodes.length>0);assert.equal(nodes.length,admission.eligibleNodeUIDs.length);
 assert.deepEqual(nodes.map(x=>x.metadata.uid).sort(),[...admission.eligibleNodeUIDs].sort(),'Eligible-node scope changed; refresh exact cost and node admission');
 const ds=get('daemonset','reports-profile-installer','--namespace',namespace);
 for(const field of ['desiredNumberScheduled','currentNumberScheduled','numberReady','numberAvailable','updatedNumberScheduled'])assert.equal(ds.status[field],nodes.length,'Installer convergence failed: '+field);
 assert.equal(ds.status.observedGeneration,ds.metadata.generation);
 const profile=String(readPin(admission.profile)),installer=String(readPin(admission.installer));
 const hash=crypto.createHash('sha256').update(profile+'\n'+installer).digest('hex');
 const cm=get('configmap','reports-seccomp-'+hash.slice(0,32),'--namespace',namespace);
 assert.equal(cm.immutable,true);assert.equal(cm.data['profile.json'],profile);assert.equal(cm.data['installer.cjs'],installer);
 const pods=get('pods','--namespace',namespace,'--selector=app=reports-profile-installer').items.filter(x=>!x.metadata.deletionTimestamp);
 assert.equal(pods.length,nodes.length);assert.equal(new Set(pods.map(x=>x.spec.nodeName)).size,nodes.length);
 for(const pod of pods){
  assert(pod.metadata.ownerReferences?.some(x=>x.uid===ds.metadata.uid&&x.kind==='DaemonSet'&&x.controller));
  assert.equal(pod.metadata.annotations['checksum/profile'],admission.profileSHA256);assert.equal(pod.metadata.annotations['checksum/installer-config'],hash);
  assert.equal(pod.spec.automountServiceAccountToken,false);assert.equal(pod.spec.securityContext.seccompProfile.type,'RuntimeDefault');
  assert.equal(pod.spec.containers.length,1);const container=pod.spec.containers[0],security=container.securityContext;
  assert.equal(container.image,INSTALLER_IMAGE);assert.equal(security.privileged,false);assert.equal(security.allowPrivilegeEscalation,false);assert.equal(security.readOnlyRootFilesystem,true);assert.equal(security.runAsUser,0);assert.deepEqual(security.capabilities,{drop:['ALL']});
  assert(!pod.spec.hostNetwork&&!pod.spec.hostPID&&!pod.spec.hostIPC);
  const hostVolumes=pod.spec.volumes.filter(x=>x.hostPath);assert.equal(hostVolumes.length,1);assert.equal(hostVolumes[0].hostPath.path,'/var/lib/kubelet/seccomp/veyviz-reports');
  const statuses=pod.status.containerStatuses;assert.equal(statuses?.length,1);assert.equal(statuses[0].ready,true);assert(statuses[0].imageID.endsWith(INSTALLER_IMAGE.split('@')[1]));
 }
 return {installerReady:true,eligibleNodes:nodes.length,profileSHA256:admission.profileSHA256,nativeChromiumQualified:false};
}
