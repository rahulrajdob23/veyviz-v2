import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {setReportsProfileValues,withReportsProfileControls,assertReportsProfileLive,QUALIFIED_REPORTS_IMAGE,QUALIFIED_REPORTS_PROFILE} from './reports-seccomp-custody.mjs';
import {INSTALLER_IMAGE,expectedReportsInstallerResources} from './reports-seccomp-resource-admission.mjs';
assert.equal(process.platform,'linux','Cloud only');
function fixture(){
 const profile='qualified-profile',installer='qualified-installer',profileSHA256=QUALIFIED_REPORTS_PROFILE;
 const image=QUALIFIED_REPORTS_IMAGE;
 const admission={kind:'reports-seccomp-provisioning-v1',profile:'profile',installer:'installer',profileSHA256,eligibleNodeUIDs:['node-uid'],reportsImage:image};
 const packet={selectedImages:{reportsSeccompProvisioning:admission,unsignedIteration:{},reportsComponentReuse:{}}};
 const rows=expectedReportsInstallerResources(profile,installer),ds=rows.at(-1),cm=rows[2];
 ds.spec.template.metadata.annotations['checksum/profile']=profileSHA256;
 ds.metadata.uid='ds-uid';ds.metadata.generation=2;ds.status={observedGeneration:2,desiredNumberScheduled:1,currentNumberScheduled:1,numberReady:1,numberAvailable:1,updatedNumberScheduled:1};
 const pod={metadata:{...structuredClone(ds.spec.template.metadata),ownerReferences:[{uid:'ds-uid',kind:'DaemonSet',controller:true}]},spec:{...structuredClone(ds.spec.template.spec),nodeName:'node-name'},status:{containerStatuses:[{ready:true,imageID:'docker-pullable://'+INSTALLER_IMAGE}]}};
 const namespace={metadata:{annotations:{'meta.helm.sh/release-name':'veyviz-staging','meta.helm.sh/release-namespace':'veyviz-staging'}}};
 const documents={namespace,nodes:{items:[{metadata:{uid:'node-uid'}}]},daemonset:ds,configmap:cm,pods:{items:[pod]}};
 return {packet,documents,readPin:p=>({profile,installer})[p],exec:(binary,args)=>{assert.equal(binary,'kubectl');assert.equal(args[0],'get');return JSON.stringify(documents[args[1]]);}};
}
test('initial-three scope is unchanged',()=>{const values={};setReportsProfileValues({selectedImages:{}},values);assert.deepEqual(values,{});assert.deepEqual(withReportsProfileControls({},['old']),['old']);});
test('profile values require existing exact Reports image origin',()=>{const f=fixture(),values={images:{'reports-service':{repository:QUALIFIED_REPORTS_IMAGE.split('@')[0],digest:QUALIFIED_REPORTS_IMAGE.split('@')[1]}}};setReportsProfileValues(f.packet,values);assert.deepEqual(values.reportsSeccomp,{enabled:true});values.images['reports-service'].digest='changed';assert.throws(()=>setReportsProfileValues(f.packet,values));});
test('read-only installer readiness verifies exact qualified scope',()=>{const f=fixture();assert.equal(assertReportsProfileLive(f.packet,f.exec,f.readPin).installerReady,true);});
for(const [name,mutate] of [
 ['wrong release namespace',f=>f.documents.namespace.metadata.annotations['meta.helm.sh/release-namespace']='other'],
 ['new unadmitted node',f=>f.documents.nodes.items.push({metadata:{uid:'new'}})],
 ['unready daemon',f=>f.documents.daemonset.status.numberReady=0],
 ['profile tampering',f=>f.documents.configmap.data['profile.json']='different'],
 ['wrong Pod owner',f=>f.documents.pods.items[0].metadata.ownerReferences=[]],
 ['wrong image digest',f=>f.documents.pods.items[0].status.containerStatuses[0].imageID='different'],
 ['API token enabled',f=>f.documents.pods.items[0].spec.automountServiceAccountToken=true],
 ['broad host mount',f=>f.documents.pods.items[0].spec.volumes[1].hostPath.path='/'],
 ['unready profile check',f=>f.documents.pods.items[0].status.containerStatuses[0].ready=false],
])test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>assertReportsProfileLive(f.packet,f.exec,f.readPin));});

for(const key of ['ordinaryComponentReuse','identityComponentReuse','reportsContainmentHold'])test('refuses mixed profile scope '+key,()=>{
 const f=fixture();f.packet.selectedImages[key]={};
 assert.throws(()=>withReportsProfileControls(f.packet.selectedImages,['old']),/cannot combine/);
 assert.throws(()=>setReportsProfileValues(f.packet,{}),/cannot combine/);
 assert.throws(()=>assertReportsProfileLive(f.packet,()=>{throw Error('read must not run');},f.readPin),/cannot combine/);
});
