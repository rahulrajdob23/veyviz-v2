'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),cp=require('node:child_process');
const {buildCurrentBackupJob,DATABASES,OLD_PREFIXES,canonical,hash}=require('./current-prerequisite-backup.cjs');
const clone=x=>structuredClone(x),digest=hash.bind(null),image='registry.example/test@sha256:'+'a'.repeat(64),cloud='registry.example/cloud@sha256:'+'b'.repeat(64);
function fixture(){
 const securityContext={allowPrivilegeEscalation:false,runAsNonRoot:true,runAsUser:999};
 const mongo={name:'mongodump',image,securityContext,volumeMounts:[{name:'backup',mountPath:'/backup'},{name:'secret-manager-csi',mountPath:'/run/secrets/veyviz',readOnly:true}],env:[{name:'MONGODB_HOST',value:'mongodb'},{name:'MONGODB_PORT',value:'27017'}],resources:{limits:{memory:'1Gi'}}};
 const uploader={name:'upload-proof',image:cloud,securityContext,volumeMounts:[{name:'backup',mountPath:'/backup'}],env:[{name:'CLOUDSDK_CONFIG',value:'/backup/.gcloud'}],resources:{limits:{memory:'512Mi'}}};
 const job={apiVersion:'batch/v1',kind:'Job',metadata:{name:'mongodb-backup-restore-proof',namespace:'veyviz-staging',labels:{retained:'yes'},annotations:{'helm.sh/hook':'post-upgrade'}},spec:{ttlSecondsAfterFinished:86400,backoffLimit:1,template:{metadata:{labels:{existing:'yes'}},spec:{serviceAccountName:'mongodb',restartPolicy:'Never',securityContext:{fsGroup:999},volumes:[{name:'backup',emptyDir:{}},{name:'secret-manager-csi',csi:{driver:'secrets-store.csi.k8s.io',readOnly:true}}],initContainers:[{...clone(mongo),name:'restore-smoke'}],containers:[uploader]}}}};
 const cron={apiVersion:'batch/v1',kind:'CronJob',metadata:{name:'mongodb-logical-backup'},spec:{jobTemplate:{spec:{template:{spec:{serviceAccountName:'mongodb',volumes:[{name:'backup',emptyDir:{}},{name:'secret-manager-csi',csi:{driver:'secrets-store.csi.k8s.io',readOnly:true}}],initContainers:[mongo]}}}}}};
 const input={kind:'i5-current-backup-input-v1',runId:'i5-prerequisite-'+'1'.repeat(32),producerBuildId:'12345678-1234-4234-8234-123456789abc',sourceRevision:'2'.repeat(40),sourceTree:'3'.repeat(40),expectedJobSha256:digest(Buffer.from(canonical(job))),expectedCronJobSha256:digest(Buffer.from(canonical(cron)))};
 return {job,cron,input};
}
function valid(){const f=fixture(),out=buildCurrentBackupJob(f.job,f.cron,f.input);assert.equal(out.kind,'Job');return {...f,out};}
test('builds fixed fresh backup job from the exact rendered preimages',()=>{
 const {job,cron,input,out}=valid(),pod=out.spec.template.spec;
 assert.deepEqual(DATABASES,['veyviz_prod_alerts','veyviz_prod_analytics']);assert.deepEqual(OLD_PREFIXES,['veyviz_prod_analytics_i1_restore_20261102r01_','veyviz_prod_alerts_i1_restore_20261102r01_','veyviz_prod_analytics_i1r01_','veyviz_prod_alerts_i1r01_']);
 assert.deepEqual(pod.initContainers.map(x=>x.name),['mongodump','upload-archive','download-archive','restore-smoke']);assert.deepEqual(pod.containers.map(x=>x.name),['upload-proof']);
 assert.equal(out.metadata.labels['veyviz.io/i5-prerequisite-run'],input.runId);assert.equal(out.metadata.annotations['veyviz.io/i5-producer-build'],input.producerBuildId);
 assert.equal(out.metadata.labels.retained,job.metadata.labels.retained);assert.equal(out.metadata.annotations['helm.sh/hook'],job.metadata.annotations['helm.sh/hook']);
 assert.deepEqual(pod.volumes,job.spec.template.spec.volumes);assert.deepEqual(pod.securityContext,job.spec.template.spec.securityContext);
 assert.equal(pod.initContainers[0].image,cron.spec.jobTemplate.spec.template.spec.initContainers[0].image);assert.equal(pod.containers[0].image,job.spec.template.spec.containers[0].image);
 const scripts=[...pod.initContainers,...pod.containers].map(c=>c.args[0]);assert(scripts.every(s=>!s.includes(' --drop')));assert(scripts[1].includes('--if-generation-match=0'));assert(scripts[2].includes("#'+generation"));assert(scripts[4].includes('--if-generation-match=0'));
 assert.deepEqual(job,fixture().job);assert.deepEqual(cron,fixture().cron);
});
test('rejects changed run identity and unknown input fields from valid render',()=>{
 const {job,cron,input}=valid();for(const patch of [{runId:'i5-prerequisite-OLD'},{producerBuildId:'not-a-build'},{sourceRevision:'bad'},{sourceTree:'bad'},{extra:true}]) assert.throws(()=>buildCurrentBackupJob(job,cron,{...input,...patch}));
});

test('well-formed source pair remains an unverified adapter input for the factory to bind',()=>{
 const {job,cron,input}=valid(),foreign={...input,sourceRevision:'4'.repeat(40),sourceTree:'5'.repeat(40)};
 const out=buildCurrentBackupJob(job,cron,foreign);const env=out.spec.template.spec.initContainers[0].env;
 assert(env.some(x=>x.name==='I5_SOURCE_REVISION'&&x.value===foreign.sourceRevision));
 assert(env.some(x=>x.name==='I5_SOURCE_TREE'&&x.value===foreign.sourceTree));
});
test('rejects changed job, cron, images, security and mounts without their reviewed hashes',()=>{
 const {job,cron,input}=valid();
 for(const mutate of [x=>x.metadata.name='foreign',x=>x.spec.template.spec.serviceAccountName='other',x=>x.spec.template.spec.containers[0].image='bad',x=>x.spec.template.spec.containers[0].securityContext.runAsNonRoot=false,x=>x.spec.template.spec.containers[0].volumeMounts=[]]){const changed=clone(job);mutate(changed);assert.throws(()=>buildCurrentBackupJob(changed,cron,input),/I5_PRODUCER_JOB_PREIMAGE_CHANGED/);}
 for(const mutate of [x=>x.metadata.name='foreign',x=>x.spec.jobTemplate.spec.template.spec.initContainers[0].image='bad',x=>x.spec.jobTemplate.spec.template.spec.initContainers[0].volumeMounts=[]]){const changed=clone(cron);mutate(changed);assert.throws(()=>buildCurrentBackupJob(job,changed,input),/I5_PRODUCER_CRON_PREIMAGE_CHANGED/);}
});
test('rejects invalid reviewed security, image and mount structures even with matching hashes',()=>{
 const {job,cron,input}=valid();for(const mutate of [x=>x.spec.template.spec.containers[0].image='bad',x=>x.spec.template.spec.containers[0].securityContext.runAsNonRoot=false,x=>x.spec.template.spec.containers[0].volumeMounts=[]]){const j=clone(job);mutate(j);assert.throws(()=>buildCurrentBackupJob(j,cron,{...input,expectedJobSha256:digest(Buffer.from(canonical(j)))}));}
 for(const mutate of [x=>x.spec.jobTemplate.spec.template.spec.initContainers[0].image='bad',x=>x.spec.jobTemplate.spec.template.spec.initContainers[0].volumeMounts=[]]){const c=clone(cron);mutate(c);assert.throws(()=>buildCurrentBackupJob(job,c,{...input,expectedCronJobSha256:digest(Buffer.from(canonical(c)))}));}
});
test('rejects a different or missing rendered volume source from a valid pair',()=>{
 const {job,cron,input}=valid();for(const mutate of [x=>x.spec.jobTemplate.spec.template.spec.volumes.pop(),x=>x.spec.jobTemplate.spec.template.spec.volumes[0].emptyDir={medium:'Memory'}]){const changed=clone(cron);mutate(changed);assert.throws(()=>buildCurrentBackupJob(job,changed,{...input,expectedCronJobSha256:digest(Buffer.from(canonical(changed)))}),/I5_PRODUCER_VOLUME_SOURCE_CHANGED/);}
});
test('fixed embedded scripts parse without executing database or Cloud operations',()=>{
 const {out}=valid();for(const c of [...out.spec.template.spec.initContainers,...out.spec.template.spec.containers]){
  const text=c.args[0],bash=cp.spawnSync('bash',['-n'],{input:text,encoding:'utf8'});assert.equal(bash.status,0,bash.stderr);
  for(const m of text.matchAll(/<<'I5_FIXED_JS'\n([\s\S]*?)\nI5_FIXED_JS/g))new vm.Script(m[1]);
  for(const m of text.matchAll(/<<'I5_FIXED_PY'\n([\s\S]*?)\nI5_FIXED_PY/g)){const py=cp.spawnSync(process.env.CLOUDSDK_PYTHON||'python3',['-c','import ast,sys;ast.parse(sys.stdin.read())'],{input:m[1],encoding:'utf8'});assert.equal(py.status,0,py.stderr);}
 }
});
