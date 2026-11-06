'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const DATABASES=['veyviz_prod_alerts','veyviz_prod_analytics'];
const OLD_PREFIXES=['veyviz_prod_analytics_i1_restore_20261102r01_','veyviz_prod_alerts_i1_restore_20261102r01_','veyviz_prod_analytics_i1r01_','veyviz_prod_alerts_i1r01_'];
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const exact=(value,keys,reason)=>assert(value&&typeof value==='object'&&!Array.isArray(value)&&canonical(Object.keys(value).sort())===canonical([...keys].sort()),reason);
const MONGO=String.raw`set -eu
umask 077
WORK=/backup/i5-current
if test -f /run/secrets/veyviz/BACKUP_URI; then
  MONGO_URI="$(cat /run/secrets/veyviz/BACKUP_URI)"
  MONGO_SERVER_URI="$(mongosh --nodb --quiet --eval 'const fs=require("fs"),u=new URL(fs.readFileSync("/run/secrets/veyviz/BACKUP_URI","utf8").trim());u.pathname="/";print(u.toString())')"
  mongo() { mongosh "$MONGO_URI" --quiet "$@"; }
  dump() { mongodump --uri "$MONGO_SERVER_URI" "$@"; }
  restore() { mongorestore --uri "$MONGO_SERVER_URI" "$@"; }
else
  mongo() { mongosh --host "$MONGODB_HOST" --port "$MONGODB_PORT" --quiet "$@"; }
  dump() { mongodump --host "$MONGODB_HOST" --port "$MONGODB_PORT" "$@"; }
  restore() { mongorestore --host "$MONGODB_HOST" --port "$MONGODB_PORT" "$@"; }
fi
`;
const JS=String.raw`const fs=require('fs'),assert=require('assert/strict');
const names=['veyviz_prod_alerts','veyviz_prod_analytics'],run=process.env.I5_RUN_ID,build=process.env.I5_PRODUCER_BUILD_ID;
assert.match(run,/^i5-prerequisite-[a-f0-9]{32}$/);assert.match(build,/^[a-f0-9-]{36}$/);
const suffix=run.slice('i5-prerequisite-'.length),marker='_veyviz_i5_restore_owner';
const target=name=>name+'_i5_'+suffix;
const inventory=()=>db.getSiblingDB('admin').runCommand({listDatabases:1,nameOnly:true,authorizedDatabases:false});
`;
const PREPARE=JS+String.raw`
const list=inventory();assert.equal(list.ok,1);const actual=list.databases.map(x=>x.name);
assert(names.every(x=>actual.includes(x)),'I5_SOURCE_DATABASE_MISSING');
const old=['veyviz_prod_analytics_i1_restore_20261102r01_','veyviz_prod_alerts_i1_restore_20261102r01_','veyviz_prod_analytics_i1r01_','veyviz_prod_alerts_i1r01_'];
assert(!actual.some(x=>old.some(prefix=>x.startsWith(prefix))),'I5_OLD_RESTORE_NAMESPACE_PRESENT');
const databases=names.map(sourceDatabase=>{const n=db.getSiblingDB(sourceDatabase).getCollectionNames().sort();assert(n.length>0&&!n.includes(marker));assert(!actual.includes(target(sourceDatabase)),'I5_RESTORE_TARGET_EXISTS');return {sourceDatabase,restoreDatabase:target(sourceDatabase),collections:n,sourceCollections:n.length};});
print(JSON.stringify({runId:run,producerBuildId:build,databases,oldAndShortPrefixAbsenceVerified:true,pointInTimeConsistencyProven:false}));
`;
const CLAIM=JS+String.raw`
const source=process.env.I5_RESTORE_DATABASE;assert(names.includes(source));const name=target(source),list=inventory();assert.equal(list.ok,1);assert(!list.databases.some(x=>x.name===name),'I5_RESTORE_TARGET_EXISTS');
const destination=db.getSiblingDB(name);assert.equal(destination.createCollection(marker).ok,1);
const created=destination.getCollectionNames();assert(Array.isArray(created)&&created.length===1&&created[0]===marker,'I5_RESTORE_TARGET_COLLISION');
const inserted=destination.getCollection(marker).insertOne({_id:run,producerBuildId:build,sourceDatabase:source});assert(inserted.acknowledged);
`;
const VERIFY=JS+String.raw`
const source=process.env.I5_RESTORE_DATABASE;assert(names.includes(source));const expected=JSON.parse(fs.readFileSync('/backup/i5-current/source.json','utf8')).databases.find(x=>x.sourceDatabase===source),destination=db.getSiblingDB(target(source));
assert(expected);assert.equal(destination.getCollection(marker).countDocuments({_id:run,producerBuildId:build,sourceDatabase:source}),1,'I5_RESTORE_OWNERSHIP_CHANGED');
const restored=destination.getCollectionNames().filter(x=>x!==marker).sort();assert(Array.isArray(restored)&&Array.isArray(expected.collections)&&restored.length===expected.collections.length&&restored.every((name,index)=>typeof name==='string'&&name===expected.collections[index]),'I5_RESTORE_COLLECTIONS_CHANGED');
print(JSON.stringify({sourceDatabase:source,restoreDatabase:target(source),sourceCollections:expected.sourceCollections,restoredCollections:restored.length}));
`;
const CLEANUP=JS+String.raw`
const expected=JSON.parse(fs.readFileSync('/backup/i5-current/source.json','utf8'));assert.equal(expected.runId,run);assert.equal(expected.producerBuildId,build);
for(const source of names){const name=target(source),list=inventory();assert.equal(list.ok,1);if(!list.databases.some(x=>x.name===name))continue;const destination=db.getSiblingDB(name),entry=expected.databases.find(x=>x.sourceDatabase===source);
 assert.equal(destination.getCollection(marker).countDocuments({_id:run,producerBuildId:build,sourceDatabase:source}),1,'I5_RESTORE_OWNERSHIP_CHANGED');
 assert(destination.getCollectionNames().every(x=>x===marker||entry.collections.includes(x)),'I5_RESTORE_FOREIGN_COLLECTION');
 assert.equal(destination.dropDatabase().ok,1,'I5_RESTORE_DROP_FAILED');}
const list=inventory();assert.equal(list.ok,1);const all=list.databases.map(x=>x.name),remaining=all.filter(x=>names.some(n=>x===target(n)));assert.equal(remaining.length,0);
const old=['veyviz_prod_analytics_i1_restore_20261102r01_','veyviz_prod_alerts_i1_restore_20261102r01_','veyviz_prod_analytics_i1r01_','veyviz_prod_alerts_i1r01_'];assert(!all.some(x=>old.some(prefix=>x.startsWith(prefix))),'I5_OLD_RESTORE_NAMESPACE_PRESENT');
print(JSON.stringify({runId:run,producerBuildId:build,remainingRestoreSmokeDbs:remaining,exactOwnedTargetsVerified:true,oldAndShortPrefixAbsenceVerified:true}));
`;
function heredoc(name,body){return `cat > "$WORK/${name}" <<'I5_FIXED_JS'\n${body}\nI5_FIXED_JS\n`;}
const DUMP=MONGO+String.raw`mkdir "$WORK"
`+heredoc('prepare.js',PREPARE)+heredoc('claim.js',CLAIM)+heredoc('verify.js',VERIFY)+heredoc('cleanup.js',CLEANUP)+String.raw`mongo --file "$WORK/prepare.js" > "$WORK/source.json"
for SOURCE in veyviz_prod_alerts veyviz_prod_analytics; do dump --db "$SOURCE" --out="$WORK/dump"; done
tar -C "$WORK/dump" -czf "$WORK/mongodb.archive.gz" veyviz_prod_alerts veyviz_prod_analytics
sha256sum "$WORK/mongodb.archive.gz" | awk '{print $1}' > "$WORK/original.sha256"
rm -r -- "$WORK/dump"
`;
const CLOUD=String.raw`set -eu
umask 077
PYTHON="$(gcloud info --format='value(basic.python_location)' 2>/dev/null)"
case "$PYTHON" in /*) ;; *) exit 1 ;; esac
test -x "$PYTHON"
WORK=/backup/i5-current
test -f "$WORK/source.json"
ARCHIVE_OBJECT="ops-backups/mongodb/$I5_RUN_ID/mongodb.archive.gz"
ARCHIVE_URI="gs://veyviz-staging-mongodb-backups/$ARCHIVE_OBJECT"
`;
const UPLOAD=CLOUD+String.raw`gcloud storage cp --if-generation-match=0 "$WORK/mongodb.archive.gz" "$ARCHIVE_URI" --project=veyviz-staging --quiet
gcloud storage objects describe "$ARCHIVE_URI" --format=json --project=veyviz-staging > "$WORK/archive-metadata.json"
rm -- "$WORK/mongodb.archive.gz"
`;
const DOWNLOAD=CLOUD+String.raw`"$PYTHON" - <<'I5_FIXED_PY'
import base64,hashlib,json,os,pathlib,shutil,subprocess,tarfile
p=pathlib.Path('/backup/i5-current');m=json.loads((p/'archive-metadata.json').read_bytes());name='ops-backups/mongodb/'+os.environ['I5_RUN_ID']+'/mongodb.archive.gz'
assert m['bucket']=='veyviz-staging-mongodb-backups' and m['name']==name
generation=str(m['generation']);assert generation.isdecimal() and int(generation)>0
subprocess.run(['gcloud','storage','cp','gs://veyviz-staging-mongodb-backups/'+name+'#'+generation,str(p/'download.archive.gz'),'--project=veyviz-staging','--quiet'],check=True)
md5=hashlib.md5();sha=hashlib.sha256();size=0
with (p/'download.archive.gz').open('rb') as f:
 for data in iter(lambda:f.read(1024*1024),b''):md5.update(data);sha.update(data);size+=len(data)
assert size==int(m['size']) and size>0
assert base64.b64encode(md5.digest()).decode()==m['md5_hash']
assert sha.hexdigest()==(p/'original.sha256').read_text().strip()
assert isinstance(m['crc32c_hash'],str) and m['crc32c_hash']
destination=p/'downloaded';destination.mkdir(mode=0o700)
with tarfile.open(p/'download.archive.gz','r:gz') as archive:
 members=archive.getmembers();assert 0<len(members)<=100000
 seen=set();types={};total=0
 for member in members:
  path=pathlib.PurePosixPath(member.name);parts=path.parts
  assert parts and not path.is_absolute() and parts[0] in ['veyviz_prod_alerts','veyviz_prod_analytics']
  assert '\x00' not in member.name and len(member.name.encode('utf8'))<=4096 and all(len(x.encode('utf8'))<=255 for x in parts)
  assert not any(x in ['.','..',''] for x in member.name.rstrip('/').split('/')) and '\\' not in member.name
  assert (member.isfile() or member.isdir()) and not member.issym() and not member.islnk()
  key=str(path);assert key not in seen;seen.add(key);types[key]=member.isdir()
  assert member.size>=0 and member.size<=4*1024**3;total+=member.size;assert total<=8*1024**3
 assert all(any(path.startswith(name+'/') for path in seen) for name in ['veyviz_prod_alerts','veyviz_prod_analytics'])
 for key in types:
  for parent in pathlib.PurePosixPath(key).parents:
   if str(parent) in types:assert types[str(parent)],'I5_ARCHIVE_FILE_PARENT'
 assert total<=max(0,shutil.disk_usage(destination).free-256*1024**2),'I5_ARCHIVE_DISK_RESERVE'
 for member in members:
  target=destination.joinpath(*pathlib.PurePosixPath(member.name).parts)
  if member.isdir():target.mkdir(mode=0o700,parents=True,exist_ok=True)
  else:
   target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
   with archive.extractfile(member) as src,target.open('xb') as dst:shutil.copyfileobj(src,dst,1024*1024)
(p/'download.archive.gz').unlink()
(p/'verified-archive.json').write_text(json.dumps({'archiveObject':name,'sourceArchiveGeneration':generation,'archiveSha256':sha.hexdigest(),'archiveBytes':size,'archiveMd5':m['md5_hash'],'archiveCrc32cMetadata':m['crc32c_hash'],'archiveMd5Verified':True,'archiveSha256Source':'generation-pinned-download'})+'\n')
I5_FIXED_PY
`;
const RESTORE=MONGO+String.raw`test -f "$WORK/verified-archive.json"
cleanup() { mongo --file "$WORK/cleanup.js" > "$WORK/cleanup.json"; }
trap 'rc=$?; trap - EXIT; cleanup || rc=1; exit "$rc"' EXIT
for SOURCE in veyviz_prod_alerts veyviz_prod_analytics; do
  export I5_RESTORE_DATABASE="$SOURCE"
  TARGET="$SOURCE"_i5_"${'${I5_RUN_ID#i5-prerequisite-}'}"
  mongo --file "$WORK/claim.js"
  restore --dir="$WORK/downloaded" --stopOnError --numParallelCollections=1 --numInsertionWorkersPerCollection=1 --nsInclude="$SOURCE.*" --nsFrom="$SOURCE.*" --nsTo="$TARGET.*"
  mongo --file "$WORK/verify.js" > "$WORK/$SOURCE.restore.json"
done
cleanup
trap - EXIT
`;
const PROOF=CLOUD+String.raw`"$PYTHON" - <<'I5_FIXED_PY'
import json,os,pathlib
p=pathlib.Path('/backup/i5-current');run=os.environ['I5_RUN_ID'];build=os.environ['I5_PRODUCER_BUILD_ID'];source=json.loads((p/'source.json').read_bytes());cleanup=json.loads((p/'cleanup.json').read_bytes());archive=json.loads((p/'verified-archive.json').read_bytes())
assert source['runId']==cleanup['runId']==run and source['producerBuildId']==cleanup['producerBuildId']==build
assert cleanup['remainingRestoreSmokeDbs']==[] and cleanup['exactOwnedTargetsVerified'] is True and cleanup['oldAndShortPrefixAbsenceVerified'] is True
rows=[]
for name in ['veyviz_prod_alerts','veyviz_prod_analytics']:
 row=json.loads((p/(name+'.restore.json')).read_bytes());assert row['sourceDatabase']==name and row['restoreDatabase']==name+'_i5_'+run.removeprefix('i5-prerequisite-')
 assert row['sourceCollections']>0 and row['sourceCollections']==row['restoredCollections'];row['restoreSmokeDbDropped']=True;rows.append(row)
proof={'runId':run,'sourceBackupRunId':run,'producerBuildId':build,'archiveFormat':'tar-gzip-bson-directories-v1','method':'gcs-generation-pinned-mongorestore-smoke-proof','bucket':'veyviz-staging-mongodb-backups',**archive,'databaseCount':2,'databases':rows,'remainingRestoreSmokeDbs':[],'oldAndShortPrefixAbsenceVerified':True,'pointInTimeConsistencyProven':False,'perCollectionDocumentOrIndexCountsProven':False}
(p/'proof.json').write_text(json.dumps(proof,sort_keys=True)+'\n')
I5_FIXED_PY
gcloud storage cp --if-generation-match=0 "$WORK/proof.json" "gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/$I5_RUN_ID/restore-proof.json" --project=veyviz-staging --quiet
gcloud storage objects describe "gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/$I5_RUN_ID/restore-proof.json" --format=json --project=veyviz-staging > "$WORK/proof-metadata.json"
`;
function buildCurrentBackupJob(renderedJob,renderedCronJob,input){
 exact(input,['kind','runId','producerBuildId','sourceRevision','sourceTree','expectedJobSha256','expectedCronJobSha256'],'I5_PRODUCER_INPUT_FIELDS');
 assert.equal(input.kind,'i5-current-backup-input-v1');assert.match(input.runId,/^i5-prerequisite-[a-f0-9]{32}$/);assert.match(input.producerBuildId,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
 for(const k of ['sourceRevision','sourceTree'])assert.match(input[k],/^[a-f0-9]{40}$/);
 assert.match(input.expectedJobSha256,/^[a-f0-9]{64}$/);assert.equal(hash(Buffer.from(canonical(renderedJob))),input.expectedJobSha256,'I5_PRODUCER_JOB_PREIMAGE_CHANGED');
 assert.equal(renderedJob.kind,'Job');assert.equal(renderedJob.metadata?.name,'mongodb-backup-restore-proof');assert(!renderedJob.metadata.namespace||renderedJob.metadata.namespace==='veyviz-staging');
 const original=renderedJob.spec?.template?.spec;assert(original&&original.serviceAccountName==='mongodb'&&original.restartPolicy==='Never','I5_PRODUCER_POD_SCOPE');
 const all=[...(original.initContainers??[]),...(original.containers??[])];assert(new Set(all.map(x=>x.name)).size===all.length);
 const byName=name=>{const c=all.find(x=>x.name===name);assert(c,'I5_PRODUCER_CONTAINER_REQUIRED');assert.match(c.image,/@sha256:[a-f0-9]{64}$/);assert(c.securityContext?.allowPrivilegeEscalation===false&&c.securityContext?.runAsNonRoot===true&&c.securityContext?.runAsUser===999,'I5_PRODUCER_CONTAINER_SECURITY');return c;};
 assert.match(input.expectedCronJobSha256,/^[a-f0-9]{64}$/);assert.equal(hash(Buffer.from(canonical(renderedCronJob))),input.expectedCronJobSha256,'I5_PRODUCER_CRON_PREIMAGE_CHANGED');
 assert.equal(renderedCronJob.kind,'CronJob');assert.equal(renderedCronJob.metadata?.name,'mongodb-logical-backup');
 const cron=renderedCronJob.spec?.jobTemplate?.spec?.template?.spec;assert(cron?.serviceAccountName===original.serviceAccountName);
 const mongo=cron.initContainers?.find(x=>x.name==='mongodump');assert(mongo,'I5_PRODUCER_DUMP_IMAGE_REQUIRED');assert.match(mongo.image,/@sha256:[a-f0-9]{64}$/);
 assert(mongo.securityContext?.allowPrivilegeEscalation===false&&mongo.securityContext?.runAsNonRoot===true&&mongo.securityContext?.runAsUser===999,'I5_PRODUCER_DUMP_SECURITY');
 const cloud=byName('upload-proof');assert((mongo.volumeMounts??[]).some(x=>x.name==='backup'&&x.mountPath==='/backup'));assert((cloud.volumeMounts??[]).some(x=>x.name==='backup'&&x.mountPath==='/backup'));
 for(const mount of mongo.volumeMounts??[]){const a=(original.volumes??[]).find(x=>x.name===mount.name),b=(cron.volumes??[]).find(x=>x.name===mount.name);assert(a&&b&&canonical(a)===canonical(b),'I5_PRODUCER_VOLUME_SOURCE_CHANGED');}
 const output=structuredClone(renderedJob),pod=output.spec.template.spec;
 const make=(base,name,script)=>{const c=structuredClone(base);c.name=name;c.command=['/bin/sh','-ec'];c.args=[script];const allowed=base===mongo?['MONGODB_HOST','MONGODB_PORT']:['CLOUDSDK_CONFIG'];c.env=(c.env??[]).filter(x=>allowed.includes(x.name));assert.equal(new Set(c.env.map(x=>x.name)).size,c.env.length,'I5_PRODUCER_DUPLICATE_ENV');c.env.push({name:'I5_RUN_ID',value:input.runId},{name:'I5_PRODUCER_BUILD_ID',value:input.producerBuildId},{name:'I5_SOURCE_REVISION',value:input.sourceRevision},{name:'I5_SOURCE_TREE',value:input.sourceTree});return c;};
 pod.initContainers=[make(mongo,'mongodump',DUMP),make(cloud,'upload-archive',UPLOAD),make(cloud,'download-archive',DOWNLOAD),make(mongo,'restore-smoke',RESTORE)];pod.containers=[make(cloud,'upload-proof',PROOF)];
 output.spec.backoffLimit=0;output.spec.activeDeadlineSeconds=1800;
 output.metadata.labels={...output.metadata.labels,'veyviz.io/i5-prerequisite-run':input.runId};output.metadata.annotations={...Object.fromEntries(Object.entries(output.metadata.annotations??{}).filter(([k])=>!k.startsWith('backup.veyviz.com/'))),'veyviz.io/i5-producer-build':input.producerBuildId,'backup.veyviz.com/method':'gcs-generation-pinned-mongorestore-smoke-proof','backup.veyviz.com/no-secret-values':'true'};
 return output;
}
function patchBackupTemplate(before,expectedSha256,job){
 assert(Buffer.isBuffer(before)&&hash(before)===expectedSha256,'I5_PRODUCER_TEMPLATE_PREIMAGE_CHANGED');
 const marker=Buffer.from('{{- $proof := $backup.proofJob | default dict -}}'),at=before.indexOf(marker);
 assert(at>0&&before.indexOf(marker,at+1)===-1,'I5_PRODUCER_TEMPLATE_BOUNDARY_CHANGED');
 const suffix=marker.toString()+'\n{{- if $proof.enabled }}\n---\n{{ "'+Buffer.from(canonical(job)).toString('base64')+'" | b64dec }}\n{{- end }}\n{{- end }}\n';
 return Buffer.concat([before.subarray(0,at),Buffer.from(suffix)]);
}
module.exports={buildCurrentBackupJob,patchBackupTemplate,DATABASES,OLD_PREFIXES,canonical,hash};
if(require.main===module){
 const fs=require('node:fs');const value=JSON.parse(fs.readFileSync(0,'utf8'));
 exact(value,['job','cronJob','input','templateBase64','templateSha256'],'I5_PRODUCER_PACKET_FIELDS');
 const job=buildCurrentBackupJob(value.job,value.cronJob,value.input),before=Buffer.from(value.templateBase64,'base64');assert.equal(before.toString('base64'),value.templateBase64);
 const template=patchBackupTemplate(before,value.templateSha256,job);
 process.stdout.write(JSON.stringify({job,templateBase64:template.toString('base64'),templateSha256:hash(template)})+'\n');
}
