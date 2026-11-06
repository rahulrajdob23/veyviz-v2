'use strict';
// Cloud only: the runner must create the uniquely named labelled Mongo container and bind /backup.
// This proves local dump/restore and ownership; the GCS download is a simulated generation-pinned transport.
const test=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {buildCurrentBackupJob,canonical,hash}=require('./current-prerequisite-backup.cjs');
const build=process.env.BUILD_ID||'',container='i5-prereq-mongo-'+build,backup='/workspace/i5-prereq-backup-'+build;
const mongoImage='mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243';
const cloudImage='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0';
let failureSequence=0;
function captureFailure(args,result){
 if(process.env.I5_DISPOSABLE_SYNTHETIC_DIAGNOSTIC!=='true')return;
 const dir='/workspace/artifacts/i5-current-prerequisite-source',owner='/workspace/i5-prereq-owner-'+build;
 assert.match(build,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
 assert(fs.lstatSync(dir).isDirectory()&&!fs.lstatSync(dir).isSymbolicLink());assert.equal(fs.realpathSync(dir),dir);
 assert(fs.lstatSync(owner).isFile()&&!fs.lstatSync(owner).isSymbolicLink());assert.equal(fs.readFileSync(owner,'utf8'),build);
 assert(++failureSequence<=32,'FIXTURE_DIAGNOSTIC_LIMIT');
 const script=String(args[args.length-1]||''),stage=script.includes('restore --dir=')?'restore':script.includes('mongodb.archive.gz')?'archive':args[0]==='run'?'simulated-download':'fixture-command';
 const tail=value=>Buffer.from(String(value||''),'utf8').subarray(-8192).toString('utf8');
 const report={kind:'i5-disposable-synthetic-docker-failure-v1',sourceFixtureOnly:true,runtimeAcceptance:false,stage,status:Number.isInteger(result.status)?result.status:null,stdout:tail(result.stdout),stderr:tail(result.stderr)};
 fs.writeFileSync(path.join(dir,'synthetic-docker-failure-'+String(failureSequence).padStart(2,'0')+'.json'),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});
}
function docker(args,input){const actual=args[0]==='run'?['run','--label','i5.prerequisite.fixture='+build,...args.slice(1)]:args;const x=cp.spawnSync('docker',actual,{input,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});if(x.status!==0){captureFailure(args,x);throw Error('FIXTURE_DOCKER_COMMAND_FAILED: '+String(x.status));}return x.stdout.trim();}
function assertOwner(){assert.match(build,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);const a=JSON.parse(docker(['inspect',container]));assert.equal(a.length,1);const c=a[0];assert.equal(c.Config.Labels['i5.prerequisite.fixture'],build);assert.equal(c.Config.Image,mongoImage);assert.equal(c.HostConfig.NetworkMode,'none');const m=c.Mounts.filter(x=>x.Destination==='/backup');assert.equal(m.length,1);assert.equal(m[0].Type,'bind');assert.equal(m[0].Source,backup);assert.equal(fs.realpathSync(backup),backup);}
function inside(args,input){assertOwner();const rest=[...args],options=[];if(rest[0]==='--user')options.push(rest.shift(),rest.shift());while(rest[0]==='-e')options.push(rest.shift(),rest.shift());return docker(['exec','-i',...options,container,...rest],input);}
function ownWork(){inside(['chown','-R','999:999','/backup']);}
function shell(script,run){ownWork();return inside(['--user','999:999','-e','HOME=/tmp','-e','I5_RUN_ID='+run,'-e','I5_PRODUCER_BUILD_ID='+build,'-e','MONGODB_HOST=127.0.0.1','-e','MONGODB_PORT=27017','sh','-ec',script]);}
function mongo(js){return inside(['--user','999:999','-e','HOME=/tmp','mongosh','--host','127.0.0.1','--port','27017','--quiet','--eval',js]);}
function fixture(run){const sc={allowPrivilegeEscalation:false,runAsNonRoot:true,runAsUser:999},mongo={name:'mongodump',image:'example/mongo@sha256:'+'a'.repeat(64),securityContext:sc,volumeMounts:[{name:'backup',mountPath:'/backup'}],env:[]},cloud={name:'upload-proof',image:'example/cloud@sha256:'+'b'.repeat(64),securityContext:sc,volumeMounts:[{name:'backup',mountPath:'/backup'}],env:[]};const job={kind:'Job',metadata:{name:'mongodb-backup-restore-proof'},spec:{template:{spec:{serviceAccountName:'mongodb',restartPolicy:'Never',volumes:[{name:'backup',emptyDir:{}}],initContainers:[],containers:[cloud]}}}},cron={kind:'CronJob',metadata:{name:'mongodb-logical-backup'},spec:{jobTemplate:{spec:{template:{spec:{serviceAccountName:'mongodb',volumes:[{name:'backup',emptyDir:{}}],initContainers:[mongo]}}}}}};return buildCurrentBackupJob(job,cron,{kind:'i5-current-backup-input-v1',runId:run,producerBuildId:build,sourceRevision:'1'.repeat(40),sourceTree:'2'.repeat(40),expectedJobSha256:hash(Buffer.from(canonical(job))),expectedCronJobSha256:hash(Buffer.from(canonical(cron)))});}
function resetWork(){assertOwner();inside(['sh','-ec','test -d /backup && rm -rf -- /backup/i5-current /backup/simulated-store /backup/bin /backup/fake-requests']);}
function names(){return JSON.parse(mongo('print(JSON.stringify(db.getSiblingDB("admin").runCommand({listDatabases:1,nameOnly:true}).databases.map(x=>x.name)))'));}
function script(out,name){return [...out.spec.template.spec.initContainers,...out.spec.template.spec.containers].find(c=>c.name===name).args[0];}
test('disposable Mongo executes exact two-db dump and restore with simulated pinned download and owned cleanup',{timeout:300000},()=>{
 assertOwner();const before=names().filter(x=>!['admin','config','local'].includes(x));assert.deepEqual(before,[]);
 const run='i5-prerequisite-'+crypto.randomBytes(16).toString('hex'),suffix=run.slice(-32),out=fixture(run);
 try{
  mongo('db.getSiblingDB("veyviz_prod_alerts").sample.insertOne({_id:1});db.getSiblingDB("veyviz_prod_analytics").sample.insertOne({_id:2});db.getSiblingDB("fixture_unrelated").sample.insertOne({_id:3})');
  shell(script(out,'mongodump'),run);
  const root=path.join(backup,'i5-current'),archive=path.join(root,'mongodb.archive.gz'),bytes=fs.readFileSync(archive);assert(bytes.length>0);
  const listing=inside(['tar','-tzf','/backup/i5-current/mongodb.archive.gz']).split('\n').filter(Boolean);assert(listing.some(x=>x.startsWith('veyviz_prod_alerts/')));assert(listing.some(x=>x.startsWith('veyviz_prod_analytics/')));assert(listing.every(x=>x.startsWith('veyviz_prod_alerts/')||x.startsWith('veyviz_prod_analytics/')));
  fs.copyFileSync(archive,path.join(backup,'simulated-store'));fs.unlinkSync(archive);fs.mkdirSync(path.join(backup,'bin'));
  fs.writeFileSync(path.join(backup,'bin','gcloud'),'#!/bin/sh\nset -eu\nif test "$1" = info && test "$2" = "--format=value(basic.python_location)"; then printf "%s\\n" /usr/lib/google-cloud-sdk/platform/bundledpythonunix/bin/python3.14; exit 0; fi\ntest "$1" = storage && test "$2" = cp\ncase "$3" in *"#123") ;; *) exit 8;; esac\nprintf "%s\\n" "$3" > /backup/fake-requests\ncp /backup/simulated-store "$4"\n',{mode:0o755});
  fs.writeFileSync(path.join(root,'archive-metadata.json'),JSON.stringify({bucket:'veyviz-staging-mongodb-backups',name:'ops-backups/mongodb/'+run+'/mongodb.archive.gz',generation:'123',size:bytes.length,md5_hash:crypto.createHash('md5').update(bytes).digest('base64'),crc32c_hash:'SIMULATED_METADATA'}));
  ownWork();const result=docker(['run','--rm','--user','999:999','--network','none','--mount','type=bind,src='+backup+',dst=/backup','-e','I5_RUN_ID='+run,'-e','PATH=/backup/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','--entrypoint','sh',cloudImage,'-ec',script(out,'download-archive')]);void result;
  assert(fs.readFileSync(path.join(backup,'fake-requests'),'utf8').trim().endsWith('#123'));const archiveProof=JSON.parse(fs.readFileSync(path.join(root,'verified-archive.json')));assert.equal(archiveProof.archiveSha256Source,'generation-pinned-download');assert.equal(archiveProof.archiveBytes,bytes.length);
  shell(script(out,'restore-smoke'),run);const cleanup=JSON.parse(fs.readFileSync(path.join(root,'cleanup.json')));assert.equal(cleanup.exactOwnedTargetsVerified,true);assert.deepEqual(cleanup.remainingRestoreSmokeDbs,[]);const after=names();assert(after.includes('fixture_unrelated'));assert(!after.includes('veyviz_prod_alerts_i5_'+suffix));assert(!after.includes('veyviz_prod_analytics_i5_'+suffix));
 }finally{resetWork();}
});
test('pre-existing exact target is held without deleting its data',{timeout:120000},()=>{
 assertOwner();const run='i5-prerequisite-'+crypto.randomBytes(16).toString('hex'),target='veyviz_prod_alerts_i5_'+run.slice(-32),out=fixture(run);
 try{shell(script(out,'mongodump'),run);resetWork();mongo(`db.getSiblingDB("${target}").foreign.insertOne({_id:1})`);assert.throws(()=>shell(script(out,'mongodump'),run),/FIXTURE_DOCKER_COMMAND_FAILED/);assert.equal(mongo(`print(db.getSiblingDB("${target}").foreign.countDocuments())`),'1');}
 finally{assertOwner();mongo(`require('assert/strict').equal(db.getSiblingDB("${target}").dropDatabase().ok,1)`);resetWork();}
});
test('changed owner marker prevents cleanup and preserves the target',{timeout:120000},()=>{
 assertOwner();const run='i5-prerequisite-'+crypto.randomBytes(16).toString('hex'),target='veyviz_prod_alerts_i5_'+run.slice(-32),out=fixture(run);
 try{
  shell(script(out,'mongodump'),run);
  const dump=script(out,'mongodump'),prefix=dump.slice(0,dump.indexOf('mkdir "$WORK"'));assert(prefix.length>0);
  shell(prefix+'export I5_RESTORE_DATABASE=veyviz_prod_alerts\nmongo --file "$WORK/claim.js"\n',run);
  mongo(`db.getSiblingDB("${target}").getCollection('_veyviz_i5_restore_owner').updateOne({_id:"${run}"},{$set:{producerBuildId:"foreign"}})`);
  assert.throws(()=>shell(prefix+'mongo --file "$WORK/cleanup.js"\n',run),/FIXTURE_DOCKER_COMMAND_FAILED/);
  assert.equal(mongo(`print(db.getSiblingDB("${target}").getCollection('_veyviz_i5_restore_owner').countDocuments({_id:"${run}",producerBuildId:"foreign"}))`),'1');
 }finally{assertOwner();mongo(`require('assert/strict').equal(db.getSiblingDB("${target}").dropDatabase().ok,1)`);resetWork();}
});
test('simulated downloaded archives reject traversal, links, duplicate paths and special entries before extraction',{timeout:300000},()=>{
 assertOwner();const run='i5-prerequisite-'+crypto.randomBytes(16).toString('hex'),out=fixture(run);
 const py=`import io,sys,tarfile\np='/backup/simulated-store';kind=sys.argv[1]\nwith tarfile.open(p,'w:gz') as t:\n for name in ['veyviz_prod_alerts/a.bson','veyviz_prod_analytics/b.bson']:\n  x=tarfile.TarInfo(name);x.size=1;t.addfile(x,io.BytesIO(b'x'))\n if kind!='valid':\n  x=tarfile.TarInfo({'traversal':'veyviz_prod_alerts/../../escaped','link':'veyviz_prod_alerts/link','duplicate':'veyviz_prod_alerts/a.bson','special':'veyviz_prod_alerts/device','parent':'veyviz_prod_alerts/a.bson/child','long':'veyviz_prod_alerts/'+('x'*256)}[kind])\n  if kind=='link':x.type=tarfile.SYMTYPE;x.linkname='../../escaped'\n  elif kind=='special':x.type=tarfile.FIFOTYPE\n  else:x.size=1\n  t.addfile(x,io.BytesIO(b'x') if x.size else None)`;
 try{for(const kind of ['valid','traversal','valid','link','valid','duplicate','valid','special','valid','parent','valid','long']){
   resetWork();fs.mkdirSync(path.join(backup,'i5-current'));fs.mkdirSync(path.join(backup,'bin'));
   ownWork();docker(['run','--rm','--user','999:999','--network','none','--mount','type=bind,src='+backup+',dst=/backup','--entrypoint','/usr/lib/google-cloud-sdk/platform/bundledpythonunix/bin/python3.14',cloudImage,'-c',py,kind]);
   const bytes=fs.readFileSync(path.join(backup,'simulated-store')),root=path.join(backup,'i5-current');
   fs.writeFileSync(path.join(root,'source.json'),'{}');fs.writeFileSync(path.join(root,'original.sha256'),crypto.createHash('sha256').update(bytes).digest('hex'));
   fs.writeFileSync(path.join(root,'archive-metadata.json'),JSON.stringify({bucket:'veyviz-staging-mongodb-backups',name:'ops-backups/mongodb/'+run+'/mongodb.archive.gz',generation:'123',size:bytes.length,md5_hash:crypto.createHash('md5').update(bytes).digest('base64'),crc32c_hash:'SIMULATED_METADATA'}));
   fs.writeFileSync(path.join(backup,'bin','gcloud'),'#!/bin/sh\nset -eu\nif test "$1" = info && test "$2" = "--format=value(basic.python_location)"; then printf "%s\\n" /usr/lib/google-cloud-sdk/platform/bundledpythonunix/bin/python3.14; exit 0; fi\ntest "$1" = storage && test "$2" = cp\ncase "$3" in *"#123") ;; *) exit 8;; esac\ncp /backup/simulated-store "$4"\n',{mode:0o755});
   ownWork();const download=()=>docker(['run','--rm','--user','999:999','--network','none','--mount','type=bind,src='+backup+',dst=/backup','-e','I5_RUN_ID='+run,'-e','PATH=/backup/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','--entrypoint','sh',cloudImage,'-ec',script(out,'download-archive')]);
   if(kind==='valid'){download();assert(fs.existsSync(path.join(root,'verified-archive.json')));}else{assert.throws(download,/FIXTURE_DOCKER_COMMAND_FAILED/);assert(!fs.existsSync(path.join(root,'verified-archive.json')));assert.deepEqual(fs.readdirSync(path.join(root,'downloaded')),[]);}
   assert(!fs.existsSync(path.join(backup,'escaped')));
  }}finally{resetWork();}
});
test('historical restore prefix is read-only refused and never deleted',{timeout:120000},()=>{
 assertOwner();const run='i5-prerequisite-'+crypto.randomBytes(16).toString('hex'),old='veyviz_prod_alerts_i1r01_fixture',out=fixture(run);
 try{shell(script(out,'mongodump'),run);resetWork();mongo(`db.getSiblingDB("${old}").foreign.insertOne({_id:1})`);assert.throws(()=>shell(script(out,'mongodump'),run),/FIXTURE_DOCKER_COMMAND_FAILED/);assert.equal(mongo(`print(db.getSiblingDB("${old}").foreign.countDocuments())`),'1');}
 finally{assertOwner();mongo(`require('assert/strict').equal(db.getSiblingDB("${old}").dropDatabase().ok,1)`);resetWork();}
});
test('fixture removes only its three synthetic source databases',{timeout:120000},()=>{
 assertOwner();const expected=['fixture_unrelated','veyviz_prod_alerts','veyviz_prod_analytics'];assert.deepEqual(names().filter(x=>!['admin','config','local'].includes(x)).sort(),expected);
 for(const name of expected){assertOwner();mongo(`require('assert/strict').equal(db.getSiblingDB("${name}").dropDatabase().ok,1)`);}
 assert.deepEqual(names().filter(x=>!['admin','config','local'].includes(x)),[]);
});
