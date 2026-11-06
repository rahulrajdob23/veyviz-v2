"""Read-only ACTIVE boundary. Caller authenticates retained members before invoking.
All inputs and outputs are fixed private files; no credentials or raw old IPs are emitted.
"""
import base64,datetime,hashlib,json,os,pathlib,subprocess,time
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID'])
def pinned(name,env):
 raw=(p/name).read_bytes();assert hashlib.sha256(raw).hexdigest()==os.environ[env];return json.loads(raw)
def stamp():return int(time.time()*1000)
floor=pinned('i5-floor-member.original.json','I5_FLOOR_MEMBER_SHA256');drain=pinned('i5-drain-member.original.json','I5_DRAIN_MEMBER_SHA256');baseline=pinned('i5-active-baseline.json','I5_ACTIVE_BASELINE_SHA256')
assert floor['kind']=='i5-compatible-floor-install-closure-v1' and floor['ledgerPredecessors']['kind']=='i5-ledger-predecessors-v1'
oldProof=floor['ledgerPredecessors'];assert oldProof['termination']['oldUidsAbsent'] is True and oldProof['termination']['streamStayedOpen'] is True and oldProof['termination']['currentOwnersComplete'] is True
for entry in oldProof['entries']:assert sorted(entry['containerIds'])==oldProof['termination']['observedTermination'][entry['uid']]
assert drain['kind']=='i5-original17-alerts-drain-closure-v1' and drain['passed'] is True and drain['recovered'] is False and drain['originalFloorSha256']==os.environ['I5_FLOOR_MEMBER_SHA256']
# Retained closure bytes are authenticated by the caller before their pinned hashes reach this process.
selected='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb'
legacy='sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee'
if 'imageBinding' in floor or 'imageBindingSha256' in floor or 'imageBinding' in drain or 'imageBindingSha256' in drain:
 binding=floor.get('imageBinding');assert isinstance(binding,dict) and drain.get('imageBinding')==binding, 'I5_ACTIVE_BINDING_MISSING_OR_CHANGED'
 assert floor.get('imageBindingSha256')==drain.get('imageBindingSha256')==selected, 'I5_ACTIVE_BINDING_HASH_CHANGED'
 canonical=json.dumps(binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode('utf-8')
 assert hashlib.sha256(canonical).hexdigest()==selected, 'I5_ACTIVE_BINDING_FOREIGN'
 expectedFloor=binding['floorDigest'];assert floor.get('ledgerDigest')==expectedFloor, 'I5_ACTIVE_FLOOR_DIGEST_CHANGED'
else:
 expectedFloor=legacy
assert baseline['revision']==drain['afterRevision'] and baseline['alertsNonce']==drain['nonce'] and baseline['ledgerDigest']==expectedFloor, 'I5_ACTIVE_BASELINE_CHANGED'
now=stamp();assert 0<=now-baseline['capturedAt']<=885000
for k in ('values','manifest','hooks','chart','workloads','history'):
 item=baseline[k];assert hashlib.sha256(item['raw'].encode()).hexdigest()==item['sha256']
for k in ('values','manifest','hooks','chart'):assert baseline[k]['sha256']==drain['postBaselineHashes'][k]
def history():
 h=json.loads(subprocess.check_output(['helm','history','veyviz-staging','-n','veyviz-staging','-o','json'],timeout=10));assert h[-1]['revision']==baseline['revision'] and h[-1]['status']=='deployed';return h
initialHistory=history();assert initialHistory==json.loads(baseline['history']['raw'])
observed=json.loads(baseline['workloads']['raw']);fresh=json.loads(subprocess.check_output(['kubectl','--request-timeout=10s','get','deployment,replicaset,pod','-n','veyviz-staging','-o','json'],timeout=12));assert isinstance(fresh['items'],list)
ledgerOld=sorted(x['uid'] for x in floor['ledgerPredecessors']['entries']);watch=drain['termination'];assert watch['kind']=='i5-predecessor-watch-v1' and watch['owner']=='alerts' and watch['phase']=='drain' and watch['complete'] is True and watch['terminationObserved'] is True and watch['streamStayedOpen'] is True
alertsOld=sorted(watch['observedTermination']);assert ledgerOld and alertsOld and all(watch['observedTermination'][x] for x in alertsOld)
assert not any(x.get('kind')=='Pod' and x.get('metadata',{}).get('uid') in ledgerOld+alertsOld for x in fresh['items'])
def owned(service,digest):
 d=[x for x in fresh['items'] if x.get('kind')=='Deployment' and x.get('metadata',{}).get('name')==service];assert len(d)==1
 old=[x for x in observed['items'] if x.get('kind')=='Deployment' and x.get('metadata',{}).get('name')==service];assert len(old)==1 and old[0]['metadata']['uid']==d[0]['metadata']['uid'] and old[0]['spec']==d[0]['spec'];desired=d[0]['spec'].get('replicas',1);assert desired>0 and d[0]['status']['observedGeneration']>=d[0]['metadata']['generation'] and all(d[0]['status'].get(k,0)>=desired for k in ('updatedReplicas','readyReplicas','availableReplicas'))
 rs={x['metadata']['uid'] for x in fresh['items'] if x.get('kind')=='ReplicaSet' and any(r.get('uid')==d[0]['metadata']['uid'] for r in x.get('metadata',{}).get('ownerReferences',[]))}
 pods=[x for x in fresh['items'] if x.get('kind')=='Pod' and any(r.get('uid') in rs for r in x.get('metadata',{}).get('ownerReferences',[]))];assert pods
 all_service=[x for x in fresh['items'] if x.get('kind')=='Pod' and any(c.get('name')==service for c in x.get('spec',{}).get('containers',[]))];assert {x['metadata']['uid'] for x in all_service}=={x['metadata']['uid'] for x in pods}
 for pod in pods:
  assert not pod['metadata'].get('deletionTimestamp') and pod['status']['phase']=='Running' and any(c.get('name')==service and c.get('ready') is True and c.get('imageID','').endswith(digest) for c in pod['status'].get('containerStatuses',[]))
  baselinePod=[x for x in observed['items'] if x.get('kind')=='Pod' and x.get('metadata',{}).get('uid')==pod['metadata']['uid']];assert len(baselinePod)==1 and baselinePod[0]['spec']==pod['spec']
 return pods
pods={'alerts':owned('alerts-service',drain['alertsDigest']),'ledger':owned('operations-ledger-service',baseline['ledgerDigest'])}
befores={'alerts':drain['alertsBefore'],'ledger':floor['ledgerPredecessors']['before']};samples={'alerts':[],'ledger':[]}
wrapper='const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));process.env.I5_OWNER_OBSERVE_EXECUTE="1";if(x.owner==="alerts"){process.env.LEDGER_BARRIER_PHASE="after";process.env.LEDGER_OLD_ALERTS_IPS_JSON=JSON.stringify(x.before.ipHashes);process.env.LEDGER_BARRIER_BEFORE_JSON=JSON.stringify(x.before)}else{process.env.I5_LEDGER_BARRIER_MODE="after";process.env.I5_LEDGER_OLD_IPS_JSON=JSON.stringify(x.before.ipHashes);process.env.I5_LEDGER_BEFORE_JSON=JSON.stringify(x.before)}require("node:vm").runInThisContext(Buffer.from(x.source,"base64").toString())'
for n in range(2):
 for owner,service,key in [('alerts','alerts-service','I5_ALERTS_DRAIN'),('ledger','operations-ledger-service','I5_LEDGER_DRAIN')]:
  source=base64.b64decode(os.environ[key+'_B64'],validate=True);assert hashlib.sha256(source).hexdigest()==os.environ[key+'_SHA256'];payload=json.dumps({'owner':owner,'before':befores[owner],'source':base64.b64encode(source).decode()},separators=(',',':')).encode();r=subprocess.run(['kubectl','--request-timeout=12s','exec','-i',pods[owner][0]['metadata']['name'],'-n','veyviz-staging','-c',service,'--','node','-e',wrapper],input=payload,capture_output=True,timeout=12);assert r.returncode==0;v=json.loads(r.stdout);assert v['phase']=='after' and v['principalHash']==befores[owner]['principalHash'] and v['primaryHash']==befores[owner]['primaryHash'] and v['ipHashes']==befores[owner]['ipHashes'] and v['mappedOldIpCount']==0 and v['ownerTransactionOrCommitCount']==0
  if owner=='alerts':assert v['kind']=='alerts-owner-boundary-observation-v1' and v['majorityReadAfterClusterTime'] is True
  else:assert v['kind']=='i5-ledger-unreserved-observation-v1' and v['tenantScope']=='all' and v['attemptedUnreservedCount']==0 and v['predicateSha256']==befores[owner]['predicateSha256']
  samples[owner].append(v)
 if n==0:time.sleep(.25)
for owner in samples:assert samples[owner][0]['capturedAt']<samples[owner][1]['capturedAt']
assert history()==initialHistory
def objectHash(x):return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
currentOwnerPods={k:{x['metadata']['uid']:{'specSha256':objectHash(x['spec']),'ownerReferencesSha256':objectHash(x['metadata'].get('ownerReferences',[]))} for x in v} for k,v in pods.items()}
observation={'kind':'i5-pre-effect-drain-observation-v2','baselineRevision':baseline['revision'],'baselineHashes':{k:baseline[k]['sha256'] for k in ('values','manifest','hooks','chart','workloads','history')},'nonce':baseline['alertsNonce'],'capturedAt':stamp(),'currentOwnerPodUids':{k:sorted(x['metadata']['uid'] for x in v) for k,v in pods.items()},'currentOwnerPods':currentOwnerPods,'before':befores['alerts'],'after':samples['alerts'],'ledgerAfter':samples['ledger'],'termination':{'ledger':{'oldUids':ledgerOld,'terminatedUids':ledgerOld,'remainingUids':[]},'alerts':{'oldUids':alertsOld,'terminatedUids':alertsOld,'remainingUids':[]}}}
with (p/'i5-active-observation.json').open('x',encoding='utf8') as out:json.dump(observation,out,separators=(',',':'));out.write('\n')
