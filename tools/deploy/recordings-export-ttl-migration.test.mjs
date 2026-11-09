// Application/Helm checks run in Cloud Build; this never connects to a database.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import yaml from 'js-yaml';
import {removeUnsafeRecordingExportTtl} from '../../deploy/helm/veyviz-hub/files/recordings/20261108-recording-export-recovery-ttl.mjs';

const chart='deploy/helm/veyviz-hub',key='recordingsExportTtlMigration';
const image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/recordings-service@sha256:'+'a'.repeat(64);
const buildId='11111111-1111-4111-8111-111111111111';
const enabled=['--set',`${key}.enabled=true`,'--set-string',`${key}.image=${image}`,'--set-string',`${key}.buildId=${buildId}`];
const run=(profile,extra=[],chartPath=chart)=>spawnSync('helm',['template','ttl-check',chartPath,'--namespace','veyviz-staging','-f',`${chart}/values.yaml`,'-f',`${chart}/veyviz-staging-premium-shared-cost.yaml`,'--set',`runtimeBundle.profile=${profile}`,...extra],{encoding:'utf8',maxBuffer:16*1024*1024});
const documents=result=>{assert.equal(result.status,0,result.stderr);return yaml.loadAll(result.stdout).filter(Boolean);};
const isMigration=row=>row.metadata.name.startsWith('recordings-export-ttl-migration');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

function withDeterministicChart(check){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'veyviz-ttl-parity-'));
  const originalPath=path.join(chart,'templates/internal-http-pki.yaml'),original=fs.readFileSync(originalPath);
  try{
    const fixtureChart=path.join(directory,'chart');fs.cpSync(chart,fixtureChart,{recursive:true});
    const pkiPath=path.join(fixtureChart,'templates/internal-http-pki.yaml');
    let fixture=original.toString('utf8');
    // Reuse the qualified source-diff fixture; this does not qualify TLS identity.
    for(const [expression,deterministic] of [
      ['genCA (printf "%s-internal-http-ca" .Release.Name) $days','(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
      ['genSignedCert $service nil $dns $days $ca','(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
    ]){
      assert.equal(fixture.split(expression).length-1,1);
      fixture=fixture.replace(expression,deterministic);assert(!fixture.includes(expression));
    }
    fs.writeFileSync(pkiPath,fixture);
    return check(fixtureChart);
  }finally{
    fs.rmSync(directory,{recursive:true,force:true});
    assert.deepEqual(fs.readFileSync(originalPath),original,'published PKI template stays unchanged');
  }
}

for (const profile of ['default','cost-cell']) test(`TTL migration is opt-in and leaves other ${profile} resources unchanged`,()=>withDeterministicChart(fixtureChart=>{
  const before=documents(run(profile,[],fixtureChart)),after=documents(run(profile,enabled,fixtureChart));
  assert.equal(before.filter(isMigration).length,0);
  assert.deepEqual(after.filter(row=>!isMigration(row)),before);
  const rows=after.filter(isMigration);assert.equal(rows.length,4);
  for(const row of rows){assert.equal(row.metadata.annotations['helm.sh/hook'],'pre-upgrade');assert.equal(row.metadata.annotations['helm.sh/hook-delete-policy'],'before-hook-creation');}
  const cm=rows.find(row=>row.kind==='ConfigMap'),job=rows.find(row=>row.kind==='Job');
  assert.equal(cm.metadata.annotations['helm.sh/hook-weight'],'-30');assert.equal(job.metadata.annotations['helm.sh/hook-weight'],'-20');
  const pod=job.spec.template.spec,c=pod.containers[0],env=Object.fromEntries(c.env.filter(row=>'value' in row).map(row=>[row.name,row.value]));
  assert.equal(pod.serviceAccountName,'recordings-service');assert.equal(pod.automountServiceAccountToken,false);
  assert.equal(pod.restartPolicy,'Never');assert.equal(job.spec.backoffLimit,0);assert.equal(job.spec.activeDeadlineSeconds,180);
  assert.equal(c.image,image);assert.deepEqual(c.command,['node','/app/tools/migrations/run.mjs']);
  assert.deepEqual(env,{RECORDINGS_MIGRATION_EXECUTION:'cloud-build',RECORDINGS_MIGRATION_BUILD_ID:buildId,RECORDING_EXPORT_TTL_APPLY:'false'});
  assert.deepEqual(c.env.find(row=>row.name==='RECORDINGS_MONGO_DB').valueFrom,{configMapKeyRef:{name:'recordings-service-config',key:'RECORDINGS_MONGO_DB'}});
  assert.deepEqual(c.env.find(row=>row.name==='NODE_EXTRA_CA_CERTS').valueFrom,{configMapKeyRef:{name:'recordings-service-config',key:'NODE_EXTRA_CA_CERTS'}});
  assert.deepEqual(c.securityContext,{runAsNonRoot:true,allowPrivilegeEscalation:false,readOnlyRootFilesystem:true,capabilities:{drop:['ALL']}});
  assert.equal(pod.volumes[1].csi.volumeAttributes.secretProviderClass,'recordings-service-secret-manager-placeholder');
  assert(pod.volumes.find(volume=>volume.name==='internal-http-pki').secret.secretName);
  assert(c.volumeMounts.every(volume=>volume.readOnly));
  const selector=job.spec.template.metadata.labels;
  assert.equal(selector['app.kubernetes.io/name'],'recordings-export-ttl-migration');
  assert.equal(selector['app.kubernetes.io/component'],'recordings-export-ttl-migration');
  const policies=rows.filter(row=>row.kind==='NetworkPolicy');
  assert(policies.every(row=>row.metadata.annotations['helm.sh/hook-weight']==='-25'));
  const ingress=policies.find(row=>row.spec.policyTypes[0]==='Ingress'),egress=policies.find(row=>row.spec.policyTypes[0]==='Egress');
  assert.deepEqual(ingress.spec.podSelector.matchLabels,{'app.kubernetes.io/name':'mongodb','app.kubernetes.io/component':'mongodb'});
  const jobSelector={'app.kubernetes.io/name':selector['app.kubernetes.io/name'],'app.kubernetes.io/component':selector['app.kubernetes.io/component']};
  assert.deepEqual(ingress.spec.ingress,[{from:[{podSelector:{matchLabels:jobSelector}}],ports:[{protocol:'TCP',port:27017}]}]);
  assert.deepEqual(egress.spec.podSelector.matchLabels,jobSelector);
  assert.deepEqual(egress.spec.egress[0],{to:[{podSelector:ingress.spec.podSelector}],ports:[{protocol:'TCP',port:27017}]});
  assert.deepEqual(egress.spec.egress[1],{to:[{namespaceSelector:{matchLabels:{'kubernetes.io/metadata.name':'kube-system'}},podSelector:{matchLabels:{'k8s-app':'kube-dns'}}}],ports:[{protocol:'UDP',port:53},{protocol:'TCP',port:53}]});
  for(const [asset,name] of [['20261108-recording-export-recovery-ttl.mjs','migration-source'],['run-export-ttl.mjs','migration-runner']]){
    const bytes=fs.readFileSync(`${chart}/files/recordings/${asset}`);assert.equal(cm.data[asset==='run-export-ttl.mjs'?'run.mjs':asset],bytes.toString());
    assert.equal(job.spec.template.metadata.annotations[`checksum.veyviz.com/${name}`],sha(bytes));
  }
}));

test('migration rejects malformed controls, foreign images and missing owner dependencies',()=>{
  for(const extra of [
    ['--set-string',`${key}.enabled=true`],['--set-string',`${key}.apply=false`],
    [...enabled,'--set-string',`${key}.image=recordings-service:latest`],
    [...enabled,'--set-string',`${key}.buildId=unknown`],
    [...enabled,'--set','runtimeBundle.enabled=false'],[...enabled,'--set','mongodb.enabled=false'],[...enabled,'--set','mongodb.auth.phase=disabled'],
  ])assert.notEqual(run('default',extra).status,0,extra.join(' '));
  const rows=documents(run('default',[...enabled,'--set',`${key}.apply=true`])).filter(isMigration);
  assert.equal(rows.find(row=>row.kind==='Job').spec.template.spec.containers[0].env.find(row=>row.name==='RECORDING_EXPORT_TTL_APPLY').value,'true');
});

test('mounted function refuses wrong definitions and unavailable observations without issuing a drop',async()=>{
  for(const index of [
    {key:{other:1},expireAfterSeconds:0}, {key:{purgeAt:1},expireAfterSeconds:1},
    {key:{purgeAt:1},expireAfterSeconds:0,partialFilterExpression:{ready:true}},
    {key:{purgeAt:1},expireAfterSeconds:0,unique:true},
  ]){
    let drops=0;const db={collection:()=>({listIndexes:()=>({toArray:async()=>[{name:'recording_export_purge_ttl',...index}]}),dropIndex:async()=>{drops++;}})};
    await assert.rejects(removeUnsafeRecordingExportTtl(db,true),/differs/);assert.equal(drops,0);
  }
  for(const error of [{code:26},new Error('owner unavailable')]){
    let drops=0;const db={collection:()=>({listIndexes:()=>({toArray:async()=>{throw error;}}),dropIndex:async()=>{drops++;}})};
    if(error.code===26)assert.deepEqual(await removeUnsafeRecordingExportTtl(db,true),{status:'already_absent'});
    else await assert.rejects(removeUnsafeRecordingExportTtl(db,true),/owner unavailable/);
    assert.equal(drops,0);
  }
});

test('mounted migration is the exact original and invalid runtime bindings fail before secret or database access',()=>{
  assert.deepEqual(fs.readFileSync(`${chart}/files/recordings/20261108-recording-export-recovery-ttl.mjs`),fs.readFileSync('tools/migrations/20261108-recording-export-recovery-ttl.mjs'));
  for(const env of [{},{RECORDING_EXPORT_TTL_APPLY:'false',RECORDINGS_MIGRATION_EXECUTION:'cloud-build',RECORDINGS_MIGRATION_BUILD_ID:buildId}]){
    const result=spawnSync(process.execPath,[`${chart}/files/recordings/run-export-ttl.mjs`],{encoding:'utf8',env});
    assert.equal(result.status,1);assert.equal(result.stdout,'');assert.deepEqual(JSON.parse(result.stderr),{status:'failed',code:null});
  }
});
