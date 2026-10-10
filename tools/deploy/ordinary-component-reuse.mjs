import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {assertHeldReportsOperationBudget} from './topology-analytics-component-reuse.mjs';

// Closed ordinary image scope; IAM, Tenancy, Reports and the initial/owner waves remain separate.
export const ORDINARY_KEYS = [
  'cloud-processor', 'device-identity-service', 'forensics-service', 'integration-dispatcher',
  'keycloak', 'legal-service', 'live-transcoder', 'lpr-service', 'mobile-experience-service',
  'mqtt-bridge', 'operations-ledger-service', 'policy-audit-service', 'recordings-service',
  'redis-publisher-bridge', 'redis-publisher-lifecycle-service', 'runtime-config-controller',
  'signaling', 'vernemq', 'web',
];
export const ORDINARY_ORIGINS = {
  "cloud-processor": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/cloud-processor@sha256:4e9102922ef9ad8a1e7fbf8705a0249161d8737574604e8ea15a6570b607d402",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "device-identity-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/device-identity-service@sha256:acd83cb9ef5547559acc77d807b1ae40f603f3b8307ae0849ec585e8aba31502",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "forensics-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/forensics-service@sha256:88f48d8b32b0d2cb04b224fa50207db621efa157454b6ccc62c0ff34726d3d60",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "integration-dispatcher": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/integration-dispatcher@sha256:1667734c683671fb70441e5efe4fa83ef47b481f301ff2c2218e8a2baef8cbaf",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "keycloak": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/keycloak@sha256:a8ef580d1b49bab60215a97131248447a720cec14e1c9e4b9789cfb1b47ea45f",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "lpr-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service@sha256:0946c9762a6c5df6a87d7c95bc7898b3e18cd404cee919289308b72955819de7",
    "buildId": "8751191c-744e-4f40-8037-c03781a82a7f",
    "sourceRevision": "a62b651e99271d291988a9ba4d2e88ea1ffab867",
    "releaseConfigDigest": "sha256:cc62bbf8c7ccd92104748e89152b38d4413616254a2c0213c7aee7d53b89cb8b"
  },
  "legal-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/legal-service@sha256:d96db221d4dee21c3d044780d58f378f76f582b49151e4d6eeefe289d4e159d5",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "policy-audit-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/policy-audit-service@sha256:6dc35460e29cf7ad10c229cd28df8c69ac08149cb35c23c9223ea9b8282c2ac0",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "live-transcoder": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/live-transcoder@sha256:1fd8bcbf87531794318aa05777c4b2a8a08a9b30691b23ffaf30bf02c628939e",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "mqtt-bridge": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mqtt-bridge@sha256:9a307fab21a5d53a76d5c651dabecb5b5ad7c8e3806fa6bcfd2fa84a09c99799",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "operations-ledger-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service@sha256:8c94d813475c2004ee45d71b0a9e37cd20fff64a62b251876978878a4c353441",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "mobile-experience-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@sha256:891b4374d5382e58181717e8689743ad3706b054e878067141d95c3ff5813195",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "recordings-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/recordings-service@sha256:b35f0513ed93037a2f77ee3b91c8733dcf1d53fae2232f98af2fcd1875ac4dd1",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "redis-publisher-bridge": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/redis-publisher-bridge@sha256:2001b8713b38d8a004cc26fdb79083bd783ab391208c56588ea239e0468fc854",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "redis-publisher-lifecycle-service": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/redis-publisher-lifecycle-service@sha256:acc48e22c2b69b4ab8234cccad7756967ded5dcbdfe6df7efa2fdb4d40633c87",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "runtime-config-controller": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:3d2bc81d40049fd605784697500f7306538b8407048bf9c3ff6f3abe66320c59",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "signaling": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/signaling@sha256:5aead6991c17ed791a1fdfce8cdc8eb0016aceb3c9d6567bbb5a15ed37d32f70",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "vernemq": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/vernemq@sha256:89b02cdecacd59cf276052de7770c380bcf56f8fb0d99ddb33009f0c8107ff54",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  },
  "web": {
    "imageRef": "asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web@sha256:a8b93fe10c7f66bb8a07d28fd5aeb5ffa9d29e8dfbf72255ee88d5f1f001ed97",
    "buildId": "7118523c-7483-417e-83eb-1bf3ba469145",
    "sourceRevision": "400a92a6420b3aa30bbd863b5aca9210836048e7",
    "releaseConfigDigest": "sha256:344d64c73764a26d540513db5a60cca69faeb2810fd4d5e4dc598705a05679cb"
  }
};
export const ORDINARY_KIND = 'ordinary-application-image-only-runtime-follow-up';
export const ordinaryMixedAuthorities = ['reportsComponentReuse', 'gatewayComponentReuse',
  'topologyAnalyticsComponentReuse', 'reportsContainmentHold', 'identityComponentReuse',
  'operationsBootstrapAddition', 'bootstrapRetirement'];
export const ORDINARY_SLOTS = [
  ...ORDINARY_KEYS.map(key => ({key, kind:key==='vernemq'?'StatefulSet':'Deployment', name:key, container:key, containerGroup:'containers'})),
  {key:'forensics-service',kind:'Deployment',name:'forensics-dependency-facade',container:'forensics-dependency-facade',containerGroup:'containers'},
  {key:'live-transcoder',kind:'Deployment',name:'media-proof-publisher',container:'media-proof-publisher',containerGroup:'containers'},
  {key:'device-identity-service',kind:'Job',name:'device-identity-authority-migration',container:'migrate',containerGroup:'containers'},
  {key:'operations-ledger-service',kind:'Job',name:'operations-ledger-authority-migration',container:'migrate',containerGroup:'containers'},
  {key:'operations-ledger-service',kind:'Job',name:'operations-ledger-seed',container:'operations-ledger-seed',containerGroup:'containers'},
  {key:'forensics-service',kind:'Job',name:'forensics-migrate',container:'forensics-migrate',containerGroup:'containers'},
  {key:'vernemq',kind:'StatefulSet',name:'vernemq',container:'build-client-ca-bundle',containerGroup:'initContainers'},
];
const canonical = value => Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const equal = (a,b,message) => assert(JSON.stringify(canonical(a))===JSON.stringify(canonical(b)),message);
const sha = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const ref = image => image.repository+'@'+image.digest;
const spec = body => body.spec?.template?.spec;
const podSpec = body => body.spec?.containers?body.spec:(spec(body)??body.spec?.jobTemplate?.spec?.template?.spec);
export const ordinarySlotsFor = body => ORDINARY_SLOTS.filter(slot=>slot.kind===body.kind&&slot.name===body.metadata?.name);

export function assertOrdinaryDescriptor(selection) {
  const ordinary=selection.ordinaryComponentReuse;
  assert(selection.kind===ORDINARY_KIND&&selection.unsignedIteration&&ordinary?.kind==='closed-ordinary-application-image-reuse-v1'&&ordinary.rootReviewed===true,'Exact unsigned ordinary image scope required');
  equal(selection.selectedKeys,ORDINARY_KEYS,'Ordinary selected keys changed');
  equal(ordinary.slots,ORDINARY_SLOTS,'Ordinary audited image slot map changed');
  assert(ordinaryMixedAuthorities.every(key=>!Object.hasOwn(selection,key)),'Ordinary and special effect authority cannot be mixed');
  assert(selection.reviewedSourceIntegration,'Ordinary wave requires separate closed source integration review');
  equal(ordinary.sourceControl,selection.sourceControl,'Ordinary control source changed');
  assert(Object.keys(ordinary.imageOrigins??{}).sort().join('|')===[...ORDINARY_KEYS].sort().join('|'),'Ordinary native image origin inventory changed');
  for(const key of ORDINARY_KEYS){
    const origin=ordinary.imageOrigins[key];
    assert(/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/[a-z0-9-]+@sha256:[a-f0-9]{64}$/.test(origin.imageRef)&&origin.imageRef.split('@')[0].split('/').at(-1)===key&&/^[a-f0-9-]{36}$/.test(origin.buildId)&&/^[a-f0-9]{40}$/.test(origin.sourceRevision)&&/^sha256:[a-f0-9]{64}$/.test(origin.releaseConfigDigest),'Ordinary exact native image origin required');
  }
  equal(ordinary.imageOrigins,ORDINARY_ORIGINS,'Closed ordinary reviewed candidate origins changed');
  return ordinary;
}

export function assertOrdinaryOrigin(selection,key,record,origin) {
  const expected=selection.ordinaryComponentReuse.imageOrigins[key];
  assert(expected&&record.classification==='first-party'&&record.imageRef===expected.imageRef&&origin.buildId===expected.buildId&&origin.sourceRevision===expected.sourceRevision&&origin.releaseConfigDigest===expected.releaseConfigDigest,'Ordinary selected native origin changed');
}

export function assertOrdinaryResourceCopies({packet,beforeText,afterText,values,qualifiedImages,resources,readPin}) {
  assertOrdinaryDescriptor(packet.selectedImages);
  const before=resources(beforeText),after=resources(afterText),remaining=[...after];
  assert(before.length===after.length,'Ordinary complete resource copy count changed');
  const live=JSON.parse(readPin(packet.hub.values));
  const observed=new Set(),changed=new Set(),changedHookImages=[];
  for(const [key,old] of before){
    const expected=structuredClone(old),slots=ordinarySlotsFor(old);
    for(const slot of slots){
      const containers=spec(expected)?.[slot.containerGroup]?.filter(c=>c.name===slot.container)??[];
      assert(containers.length===1,'Ordinary audited owner container missing or ambiguous');
      const from=containers[0].image,to=ref(values.images[slot.key]);
      assert(from===ref(live.images[slot.key]),'Ordinary baseline owner image differs from captured values');
      assert(qualifiedImages.includes(from)&&qualifiedImages.includes(to),'Ordinary owner image lacks native provenance');
      containers[0].image=to;observed.add(slot.key);
      if(from!==to){changed.add(old.kind+'/'+old.metadata.name);if(old.kind==='Job')changedHookImages.push({resource:key,containerGroup:slot.containerGroup,container:slot.container,from,to,executableInputsSHA256:sha({...spec(old),[slot.containerGroup]:spec(old)[slot.containerGroup].map(c=>({...c,image:c.name===slot.container?to:c.image}))})});}
    }
    const match=remaining.findIndex(([nextKey,next])=>nextKey===key&&JSON.stringify(canonical(next))===JSON.stringify(canonical(expected)));
    assert(match>=0,'Ordinary resource changed beyond exact audited image slots');remaining.splice(match,1);
  }
  assert(remaining.length===0,'Ordinary every duplicate resource must match');
  for(const [,body] of after)for(const group of ['containers','initContainers','ephemeralContainers'])for(const container of podSpec(body)?.[group]??[])
    assert(qualifiedImages.includes(container.image),'Ordinary hook/init/workload image lacks native provenance');
  for(const key of ORDINARY_KEYS)assert(observed.has(key)||ref(live.images[key])===ref(values.images[key]),'Changed ordinary image has no actual captured consumer');
  return {copiesBefore:before.length,copiesAfter:after.length,changed:[...changed].sort(),retiredKeys:[],changedHookImages:changedHookImages.sort((a,b)=>(a.resource+a.container).localeCompare(b.resource+b.container))};
}

export function assertOrdinaryOperationBudget(selection,options={}) {
  const ordinary=selection.ordinaryComponentReuse;
  if(!ordinary)return null;
  const iteration=options.iteration;
  return assertHeldReportsOperationBudget({...selection,reportsContainmentHold:ordinary},
    {...options,iteration:iteration&&{...iteration,reportsContainmentHold:iteration.ordinaryComponentReuse}});
}

export function assertOrdinaryHookImageAdmission(packet,comparison,readPin) {
  if(!comparison.changedHookImages.length)return;
  const admission=packet.selectedImages.ordinaryComponentReuse.hookImageAdmission;
  assert(admission?.kind==='existing-admitted-ordinary-hook-image-inputs-v1'&&admission.rootReviewed===true,'Changed hook image requires separately reviewed existing migration admission');
  equal(admission.changedHookImages,comparison.changedHookImages,'Ordinary hook executable inputs changed');
  assert(admission.executorCommit===packet.selectedImages.sourceControl.executorCommit&&admission.attempt===JSON.parse(readPin(packet.selectedImages.unsignedIteration)).attempt,'Ordinary hook admission executor or attempt changed');
  equal(admission.baselineHooks,packet.hub.hooks,'Ordinary hook admission baseline changed');
  assert(admission.candidateResourcesSHA256===packet.hub.candidateResourcesSha256,'Ordinary hook admission candidate changed');
  const evidence=JSON.parse(readPin(admission.existingMigrationProof));
  assert(evidence.rootReviewed===true&&evidence.existingAdmittedMigrations===true&&evidence.newDataBackfillOrFixtureWrites===false,'Existing migration proof must explicitly preserve previously admitted data scope');
  equal(evidence.changedHookImages,comparison.changedHookImages,'Existing migration proof image/input scope changed');
}

export function assertOrdinaryPods({packet,pods,values,qualifiedImages,resources,readPin}) {
  const rows=resources(readPin(packet.hub.manifest));
  for(const [,body] of rows){
    const slots=ordinarySlotsFor(body).filter(slot=>slot.kind!=='Job');if(!slots.length)continue;
    const labels=body.spec.template.metadata.labels;
    const owned=pods.items.filter(pod=>!pod.metadata.deletionTimestamp&&Object.entries(labels).every(([key,value])=>pod.metadata.labels?.[key]===value));
    assert(owned.length>0,'Ordinary audited workload has no current pod');
    for(const pod of owned){
      assert(pod.status.phase==='Running','Ordinary selected pod not Running');
      for(const slot of slots){
        const containers=pod.spec[slot.containerGroup]?.filter(c=>c.name===slot.container)??[];
        const statuses=(slot.containerGroup==='initContainers'?pod.status.initContainerStatuses:pod.status.containerStatuses)?.filter(c=>c.name===slot.container)??[];
        assert(containers.length===1&&containers[0].image===ref(values.images[slot.key])&&statuses.length===1&&statuses[0].imageID?.endsWith(values.images[slot.key].digest)&&(slot.containerGroup==='initContainers'?statuses[0].state?.terminated?.exitCode===0:statuses[0].ready===true),'Ordinary actual regular/init container digest readback refused');
      }
      for(const group of ['containers','initContainers','ephemeralContainers'])for(const container of pod.spec[group]??[])assert(qualifiedImages.includes(container.image),'Actual ordinary pod image lacks native provenance');
    }
  }
}
