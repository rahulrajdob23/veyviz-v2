import assert from 'node:assert/strict';
import crypto from 'node:crypto';
export const INSTALLER_IMAGE='node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32';
const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const equal=(a,b,message)=>assert.deepEqual(canonical(a),canonical(b),message);
const ns='veyviz-staging-reports-node-security';
const selector={pool:'app','kubernetes.io/os':'linux','kubernetes.io/arch':'amd64'};
export function expectedReportsInstallerResources(profile,installer){
 const hash=sha(profile),configHash=sha(profile+'\n'+installer),name='reports-seccomp-'+configHash.slice(0,32);
 const meta=name=>({name,namespace:ns});
 return [
  {apiVersion:'v1',kind:'Namespace',metadata:{name:ns,labels:{'pod-security.kubernetes.io/enforce':'privileged','pod-security.kubernetes.io/audit':'restricted','pod-security.kubernetes.io/warn':'restricted'}}},
  {apiVersion:'v1',kind:'ServiceAccount',metadata:meta('reports-profile-installer'),automountServiceAccountToken:false},
  {apiVersion:'v1',kind:'ConfigMap',metadata:meta(name),immutable:true,data:{'profile.json':profile,'installer.cjs':installer}},
  {apiVersion:'networking.k8s.io/v1',kind:'NetworkPolicy',metadata:meta('reports-profile-installer-deny-all'),spec:{podSelector:{},policyTypes:['Ingress','Egress'],ingress:[],egress:[]}},
  {apiVersion:'apps/v1',kind:'DaemonSet',metadata:meta('reports-profile-installer'),spec:{selector:{matchLabels:{app:'reports-profile-installer'}},updateStrategy:{type:'RollingUpdate',rollingUpdate:{maxUnavailable:1,maxSurge:0}},template:{metadata:{labels:{app:'reports-profile-installer'},annotations:{'checksum/profile':hash,'checksum/installer-config':configHash}},spec:{serviceAccountName:'reports-profile-installer',automountServiceAccountToken:false,enableServiceLinks:false,hostNetwork:false,hostPID:false,hostIPC:false,nodeSelector:selector,securityContext:{seccompProfile:{type:'RuntimeDefault'}},containers:[{name:'install',image:INSTALLER_IMAGE,command:['node','/input/installer.cjs'],env:[{name:'PROFILE_SHA256',value:hash}],securityContext:{privileged:false,runAsUser:0,runAsGroup:0,allowPrivilegeEscalation:false,readOnlyRootFilesystem:true,capabilities:{drop:['ALL']}},resources:{requests:{cpu:'10m',memory:'32Mi'},limits:{cpu:'100m',memory:'128Mi'}},readinessProbe:{exec:{command:['node','/input/installer.cjs','--check']},periodSeconds:10,timeoutSeconds:5},volumeMounts:[{name:'input',mountPath:'/input',readOnly:true},{name:'profiles',mountPath:'/profiles'}]}],volumes:[{name:'input',configMap:{name,defaultMode:292}},{name:'profiles',hostPath:{path:'/var/lib/kubelet/seccomp/veyviz-reports',type:'DirectoryOrCreate'}}]}}}}
 ];
}
// Separate follow-up only. This must never widen the initial-three owner gate.
export function assertReportsSeccompResourceCopies({packet,beforeText,afterText,resources,readPin}){
 const selection=packet.selectedImages,admission=selection?.reportsSeccompProvisioning;
 assert(admission?.kind==='reports-seccomp-provisioning-v1','Typed Reports profile follow-up required');
 for(const key of ['topologyAnalyticsComponentReuse','gatewayComponentReuse','bootstrapRetirement','operationsBootstrapAddition'])assert(!selection[key],'Reports profile follow-up cannot combine '+key);
 assert.equal(admission.namespace,'veyviz-staging');
 assert.equal(admission.addedResourceCount,5);
 equal(admission.perNodeResources,{requests:{cpu:'10m',memory:'32Mi'},limits:{cpu:'100m',memory:'128Mi'}},'Per-node budget changed');
 const profile=String(readPin(admission.profile)),installer=String(readPin(admission.installer));
 assert.equal(sha(profile),admission.profileSHA256);
 const native=JSON.parse(readPin(admission.sourceQualification));
 assert.equal(native.id,admission.sourceQualificationBuildId);assert.equal(native.status,'SUCCESS');
 for(const id of ['generate-capability-empty-containerd-profile','profile-delta-and-filesystem-contracts','helm-source-render-only','exact-chart-resource-scope'])assert(native.steps.some(x=>x.id===id&&x.status==='SUCCESS'),'Source qualification step missing: '+id);
 assert.match(admission.reportsImage,/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/reports-service@sha256:[a-f0-9]{64}$/);
 const before=resources(beforeText).map(([,body])=>body),after=resources(afterText).map(([,body])=>body);
 assert.equal(after.length,before.length+5,'Only five added resource copies admitted');
 assert(!before.some(x=>x.kind==='Namespace'&&x.metadata.name===ns||x.metadata.namespace===ns),'Installer namespace/resources must not be adopted');
 const reports=before.filter(x=>x.kind==='Deployment'&&x.metadata.name==='reports-service');assert.equal(reports.length,1);
 const transformed=before.map(body=>{
  if(body!==reports[0])return body;
  const result=structuredClone(body),pod=result.spec.template.spec;
  assert.equal(pod.securityContext?.seccompProfile?.type,'RuntimeDefault');
  assert(!pod.nodeSelector,'Unexpected preexisting Reports node selector');
  pod.nodeSelector=selector;
  const containers=pod.containers.filter(x=>x.name==='reports-service');assert.equal(containers.length,1);
  const container=containers[0];assert(!container.securityContext.seccompProfile,'Unexpected preexisting Reports container profile');
  container.securityContext.seccompProfile={type:'Localhost',localhostProfile:'veyviz-reports/'+admission.profileSHA256+'.json'};
  container.image=admission.reportsImage;
  return result;
 });
 const expected=[...transformed,...expectedReportsInstallerResources(profile,installer)];
 const available=after.map(canonical);
 for(const body of expected){const encoded=JSON.stringify(canonical(body));const index=available.findIndex(x=>JSON.stringify(x)===encoded);assert(index>=0,'Unexpected whole-resource change: '+body.kind+'/'+body.metadata.name);available.splice(index,1);}
 assert.equal(available.length,0,'Unreviewed resource copy');
 return {copiesBefore:before.length,copiesAfter:after.length,added:5,changed:['Deployment/reports-service'],profileSHA256:admission.profileSHA256,installerNamespace:ns,perNodeResources:admission.perNodeResources};
}
