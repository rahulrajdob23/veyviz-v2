import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {assertReportsSeccompResourceCopies as check,expectedReportsInstallerResources} from './reports-seccomp-resource-admission.mjs';
assert.equal(process.platform,'linux','Run in Cloud Build only');
const profile='source-contract-profile\n',installer='source-contract-installer\n',hash=crypto.createHash('sha256').update(profile).digest('hex');
const image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:'+'a'.repeat(64);
const steps=['generate-capability-empty-containerd-profile','profile-delta-and-filesystem-contracts','helm-source-render-only','exact-chart-resource-scope'];
function fixture(){
 const before=[{apiVersion:'apps/v1',kind:'Deployment',metadata:{name:'reports-service'},spec:{template:{spec:{securityContext:{seccompProfile:{type:'RuntimeDefault'}},containers:[{name:'reports-service',image:'old-digest',securityContext:{allowPrivilegeEscalation:false,capabilities:{drop:['ALL']}}}]}}}},{apiVersion:'v1',kind:'ConfigMap',metadata:{name:'unrelated'},data:{preserved:'exact'}}];
 const after=structuredClone(before),pod=after[0].spec.template.spec;
 pod.nodeSelector={pool:'app','kubernetes.io/os':'linux','kubernetes.io/arch':'amd64'};
 pod.containers[0].image=image;pod.containers[0].securityContext.seccompProfile={type:'Localhost',localhostProfile:'veyviz-reports/'+hash+'.json'};
 after.push(...expectedReportsInstallerResources(profile,installer));
 const admission={kind:'reports-seccomp-provisioning-v1',namespace:'veyviz-staging',addedResourceCount:5,perNodeResources:{requests:{cpu:'10m',memory:'32Mi'},limits:{cpu:'100m',memory:'128Mi'}},profile:'profile',installer:'installer',profileSHA256:hash,sourceQualification:'native',sourceQualificationBuildId:'source-fixture',reportsImage:image};
 const pins={profile,installer,native:JSON.stringify({id:'source-fixture',status:'SUCCESS',steps:steps.map(id=>({id,status:'SUCCESS'}))})};
 return {before,after,packet:{selectedImages:{reportsSeccompProvisioning:admission}},pins};
}
function run(f){return check({packet:f.packet,beforeText:JSON.stringify(f.before),afterText:JSON.stringify(f.after),resources:text=>JSON.parse(text).map(x=>[x.kind+'/'+x.metadata.name,x]),readPin:pin=>f.pins[pin]});}
test('admits only exact Reports consumer plus five scoped resources',()=>assert.equal(run(fixture()).added,5));
for(const [name,mutate] of [
 ['unrelated existing change',f=>f.after[1].data.preserved='changed'],
 ['extra resource',f=>f.after.push({kind:'RoleBinding',metadata:{name:'unexpected'}})],
 ['duplicate resource',f=>f.after.push(structuredClone(f.after[2]))],
 ['privileged installer',f=>f.after.at(-1).spec.template.spec.containers[0].securityContext.privileged=true],
 ['broad host mount',f=>f.after.at(-1).spec.template.spec.volumes[1].hostPath.path='/var/lib/kubelet'],
 ['host network',f=>f.after.at(-1).spec.template.spec.hostNetwork=true],
 ['API token',f=>f.after.at(-1).spec.template.spec.automountServiceAccountToken=true],
 ['extra capabilities',f=>f.after.at(-1).spec.template.spec.containers[0].securityContext.capabilities.add=['SYS_ADMIN']],
 ['budget increase',f=>f.after.at(-1).spec.template.spec.containers[0].resources.limits.memory='1Gi'],
 ['namespace policy widening',f=>f.after[2].metadata.labels['other']='unreviewed'],
 ['egress permission',f=>f.after.at(-2).spec.egress=[{}]],
 ['consumer Unconfined',f=>f.after[0].spec.template.spec.containers[0].securityContext.seccompProfile={type:'Unconfined'}],
 ['combined initial-three scope',f=>f.packet.selectedImages.topologyAnalyticsComponentReuse={}],
 ['unqualified build',f=>f.pins.native=JSON.stringify({id:'source-fixture',status:'FAILURE',steps:[]})],
 ['profile content mismatch',f=>f.pins.profile+='tampered'],
 ['adopt existing namespace',f=>{f.before.push(f.after[2]);f.after.push(f.after[2]);}],
])test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>run(f));});
