# DRAIN-only source-bound owner mapping. Runs after the unchanged original step5 child.
import base64,hashlib,json,os,pathlib,re,subprocess,sys
root=pathlib.Path('/run/veyviz-private/capture-'+os.environ['BUILD_ID']);proof=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID'])
try:
 assert os.environ.get('I5_ROLLOUT_PHASE')=='drain'
 source=base64.b64decode(os.environ['I5_ALERTS_DRAIN_B64'],validate=True);assert hashlib.sha256(source).hexdigest()==os.environ['I5_ALERTS_DRAIN_SHA256']
 raw=(root/'i5-predecessor-pods.json').read_bytes();inventory=json.loads((root/'i5-predecessor-inventory.json').read_bytes());history=json.loads((root/'history.before.json').read_bytes());workloads=json.loads((root/'workloads.before.json').read_bytes())['items']
 assert inventory['kind']=='i5-predecessor-inventory-v1' and inventory['owner']=='alerts' and inventory['phase']=='drain' and inventory['buildId']==os.environ['BUILD_ID'] and inventory['complete'] is True and inventory['watchComplete'] is False
 assert history[-1]['status']=='deployed' and history[-1]['revision']==inventory['revision'] and hashlib.sha256(raw).hexdigest()==inventory['podsSha256']
 predecessors=inventory['predecessors'];ips=[x['podIP'] for x in predecessors if set(x['containerIds'])-set(x['terminalContainerIds'])];assert ips and len(set(ips))==len(ips) and all(isinstance(x,str) and x for x in ips)
 dep=[w for w in workloads if w.get('kind')=='Deployment' and w.get('metadata',{}).get('name')=='alerts-service'];assert len(dep)==1
 rs={w['metadata']['uid'] for w in workloads if w.get('kind')=='ReplicaSet' and any(x.get('uid')==dep[0]['metadata']['uid'] for x in w.get('metadata',{}).get('ownerReferences',[]))}
 selected=[w for w in workloads if w.get('kind')=='Pod' and not w.get('metadata',{}).get('deletionTimestamp') and any(x.get('uid') in rs for x in w.get('metadata',{}).get('ownerReferences',[])) and w.get('status',{}).get('phase')=='Running' and any(x.get('name')=='alerts-service' and x.get('ready') is True and str(x.get('imageID','')).endswith(inventory['imageDigest']) for x in w.get('status',{}).get('containerStatuses',[]))]
 assert selected and selected[0]['metadata']['uid'] in {x['uid'] for x in predecessors}
 wrapper='const x=JSON.parse(require("node:fs").readFileSync(0,"utf8"));process.env.I5_OWNER_OBSERVE_EXECUTE="1";process.env.LEDGER_BARRIER_PHASE="before";process.env.LEDGER_OLD_ALERTS_IPS_JSON=JSON.stringify(x.ips);require("node:vm").runInThisContext(Buffer.from(x.source,"base64").toString())'
 data=json.dumps({'source':base64.b64encode(source).decode(),'ips':ips},separators=(',',':')).encode()
 result=subprocess.run(['kubectl','--request-timeout=12s','-n','veyviz-staging','exec','-i',selected[0]['metadata']['name'],'-c','alerts-service','--','node','-e',wrapper],input=data,capture_output=True,timeout=12)
 assert result.returncode==0;observation=json.loads(result.stdout)
 hashes=sorted(hashlib.sha256(json.dumps(ip,separators=(',',':')).encode()).hexdigest() for ip in ips)
 assert observation['kind']=='alerts-owner-boundary-observation-v1' and observation['phase']=='before' and observation['ipHashes']==hashes and observation['mappedOldIpCount']==len(ips) and observation['activationSafe'] is False
 assert isinstance(observation['capturedAt'],int) and all(re.fullmatch('[a-f0-9]{64}',observation[x]) for x in ('principalHash','primaryHash'))
 fd=os.open(proof/'i5-alerts-drain-before.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'wb') as target:target.write(result.stdout)
except Exception:
 print('I5_ALERTS_BEFORE_OBSERVATION_UNAVAILABLE',file=sys.stderr);raise SystemExit(2)
