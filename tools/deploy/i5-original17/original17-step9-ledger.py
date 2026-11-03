import json,os,pathlib,re,subprocess,time,base64,hashlib
root=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);started=time.monotonic();deadline=started+110;stage='cleanup-read'
report={'kind':'single-Ledger-floor-retained-I1-checkpoint-reuse','passed':False,'pointInTimeConsistencyProven':False,'perCollectionDocumentOrIndexCountsProven':False,'checkpointPhaseBudgetSeconds':120}
def command(args,filename,input=None,limit=None):
 remaining=deadline-time.monotonic()
 if limit:remaining=min(remaining,limit)
 if remaining<=0:raise TimeoutError()
 result=subprocess.run(args,input=input,capture_output=True,timeout=remaining);(root/filename).write_bytes(result.stdout)
 return result
def read_command(args,filename):
 r=command(args,filename)
 if r.returncode:raise subprocess.CalledProcessError(r.returncode,args)
 return json.loads(r.stdout)
try:
 gate=base64.b64decode(os.environ['FOUR_PREFIX_READ_B64']);assert hashlib.sha256(gate).hexdigest()==os.environ['FOUR_PREFIX_READ_SHA256']
 r=command(['kubectl','--request-timeout=10s','-n','veyviz-staging','exec','-i','mongodb-0','-c','mongodb','--','mongosh','--nodb','--quiet','--file','/dev/stdin'],'disposable-cleanup.actual.json',input=gate,limit=18);cleanup=json.loads(r.stdout);assert r.returncode==0 and cleanup.get('passed')is True and cleanup.get('matchingDatabaseCount')==0 and cleanup.get('globalVisibilityRequired')is True
 stage='upgrade-status';assert(root/'upgrade.status').read_text().strip()=='0'
 stage='cutover-owner-post';assert(root/'post-capture.status').read_text().strip()=='0';workloads=json.loads((root/'post-workloads.json').read_bytes())['items'];deployment=next(w for w in workloads if w['kind']=='Deployment'and w['metadata']['name']=='analytics-service');rsids={w['metadata']['uid']for w in workloads if w['kind']=='ReplicaSet'and any(o.get('uid')==deployment['metadata']['uid']for o in w['metadata'].get('ownerReferences',[]))};pods=[w for w in workloads if w['kind']=='Pod'and not w['metadata'].get('deletionTimestamp')and any(o.get('uid')in rsids for o in w['metadata'].get('ownerReferences',[]))];assert pods;assert all(w['status']['phase']=='Running'and any(c['name']=='analytics-service'and c.get('ready')is True and c.get('imageID','').endswith(os.environ['EXPECTED_POST_ANALYTICS_DIGEST'])for c in w['status'].get('containerStatuses',[]))for w in pods);pod=pods[0]['metadata']['name'];r=command(['kubectl','--request-timeout=45s','-n','veyviz-staging','exec',pod,'-c','analytics-service','--','node','-e','require("node:vm").runInThisContext(Buffer.from(process.argv[1],"base64").toString())',os.environ['CUTOVER_OWNER_POST_B64']],'cutover-owner-post.json',limit=45);post=json.loads(r.stdout);assert r.returncode==0 and post.get('complete')is True and post.get('postCutoverGuardVerified')is True and all(post.get('collections',{}).get(n)is True for n in ['rule_episodes','analytics_business_outbox','_veyviz_index_migrations'])

 stage='i5-owner-post';assert hashlib.sha256(base64.b64decode(os.environ['I5_OWNER_READ_B64'])).hexdigest()==os.environ['I5_OWNER_READ_SHA256']
 for owner,service,digest in [('ledger','operations-ledger-service',os.environ['EXPECTED_POST_LEDGER_DIGEST']),('alerts','alerts-service',os.environ['EXPECTED_POST_ALERTS_DIGEST'])]:
  dep=next(w for w in workloads if w['kind']=='Deployment'and w['metadata']['name']==service);rs={w['metadata']['uid']for w in workloads if w['kind']=='ReplicaSet'and any(o.get('uid')==dep['metadata']['uid']for o in w['metadata'].get('ownerReferences',[]))};selected=[w for w in workloads if w['kind']=='Pod'and not w['metadata'].get('deletionTimestamp')and any(o.get('uid')in rs for o in w['metadata'].get('ownerReferences',[]))]
  assert selected and all(w['status']['phase']=='Running'and any(c['name']==service and c.get('ready')is True and c.get('imageID','').endswith(digest)for c in w['status'].get('containerStatuses',[]))for w in selected)
  r=command(['kubectl','--request-timeout=25s','-n','veyviz-staging','exec',selected[0]['metadata']['name'],'-c',service,'--','node','-e','require("node:vm").runInThisContext(Buffer.from(process.argv[1],"base64").toString())',os.environ['I5_OWNER_READ_B64'],owner],'i5-owner-'+owner+'-post.json',limit=25)
  ownerResult=json.loads(r.stdout);assert r.returncode==0 and ownerResult.get('complete')is True and ownerResult.get('passed')is True and ownerResult.get('writes')==0 and ownerResult.get('newIndexEffects')==[]
  if owner=='ledger':
   assert ownerResult.get('counts',{}).get('deliveryRecords')==0 and ownerResult.get('reservationAdmissionEnabled') is False
   assert len(ownerResult.get('reservationIndexes',[]))==2 and all(x.get('state')=='exact' for x in ownerResult['reservationIndexes'])
   flags={}
   for w in selected:
    uid=w['metadata']['uid'];result=command(['kubectl','--request-timeout=8s','-n','veyviz-staging','exec',w['metadata']['name'],'-c',service,'--','node','-e',"process.stdout.write(String(process.env.LEDGER_FACT_RESERVATIONS_ENABLED))"],'ledger-floor-env-'+uid+'.txt',limit=9);assert result.returncode==0 and result.stdout.decode().strip()=='false';flags[uid]='false'
   (root/'ledger-floor-env-by-pod.json').write_text(json.dumps(flags,sort_keys=True)+'\n')

 stage='archive-metadata';archive=read_command(['gcloud','storage','objects','describe','gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/i1-precompat-20261102-r01/mongodb.archive.gz#1793637705288975','--format=json'],'mongodb.archive.gz.object-metadata.json');assert str(archive['generation'])=='1793637705288975' and int(archive['size'])==264361384 and archive['md5_hash']=='3EZk4M4Lrmj/ek6DJ/y80w==' and archive['crc32c_hash']=='0c7bCg=='
 stage='new-proof-metadata';metadata=read_command(['gcloud','storage','objects','describe','gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/i1-restore-20261102-r01/restore-proof.json#'+os.environ['CHECKPOINT_PROOF_GENERATION'],'--format=json'],'restore-proof.json.object-metadata.json');proof_generation=str(metadata['generation']);assert proof_generation.isdigit();proof=read_command(['gcloud','storage','cat','gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/i1-restore-20261102-r01/restore-proof.json#'+proof_generation],'native-restore-proof.json')
 assert proof_generation==os.environ['CHECKPOINT_PROOF_GENERATION'];assert hashlib.sha256((root/'native-restore-proof.json').read_bytes()).hexdigest()==os.environ['CHECKPOINT_PROOF_SHA256'];stage='native-proof';assert proof['runId']=='i1-restore-20261102-r01' and proof['method']=='gcs-generation-pinned-mongorestore-smoke-proof' and proof['sourceArchiveGeneration']=='1793637705288975';assert proof['sourceBackupRunId']=='i1-precompat-20261102-r01';assert proof['bucket']=='veyviz-staging-mongodb-backups' and proof['archiveObject']=='ops-backups/mongodb/i1-precompat-20261102-r01/mongodb.archive.gz'
 assert proof['databaseCount']==2 and sorted(x['sourceDatabase']for x in proof['databases'])==['veyviz_prod_alerts','veyviz_prod_analytics']
 for entry in proof['databases']:assert entry['sourceCollections']>0 and entry['restoredCollections']==entry['sourceCollections']and entry['restoreSmokeDbDropped']is True
 assert proof['remainingRestoreSmokeDbs']==[]and proof['oldAndShortPrefixAbsenceVerified']is True
 assert proof['archiveMd5']=='3EZk4M4Lrmj/ek6DJ/y80w=='and proof['archiveMd5Verified']is True and proof['archiveCrc32cMetadata']=='0c7bCg=='
 assert proof['archiveSha256Source']=='generation-pinned-download'and re.fullmatch('[a-f0-9]{64}',proof['archiveSha256'])and proof['archiveBytes']==264361384
 if time.monotonic()>deadline:raise TimeoutError()
 report.update(passed=True,checkpointReused=True,archiveGeneration='1793637705288975',archiveObject='ops-backups/mongodb/i1-precompat-20261102-r01/mongodb.archive.gz',restoreRunId='i1-restore-20261102-r01',proofGeneration=proof_generation,archiveSha256=proof['archiveSha256'],archiveBytes=264361384,archiveMd5Verified=True,generationPinnedDownloadSha256Computed=True,databases=proof['databases'],remainingRestoreSmokeDbs=[],cleanupPassed=True)
except(subprocess.TimeoutExpired,TimeoutError):report.update(errorType='CheckpointTimeout',failureBoundary=stage,timedOut=True)
except Exception as error:report.update(errorType=type(error).__name__,failureBoundary=stage)
finally:
 report['checkpointPhaseElapsedMs']=round((time.monotonic()-started)*1000);(root/'backup-checkpoint-proof.json').write_text(json.dumps(report)+'\n')
raise SystemExit(0 if report['passed']else 1)
