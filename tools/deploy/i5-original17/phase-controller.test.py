"""Synthetic Cloud-only controller fixture; all provider operations and POST are fakes."""
import copy,datetime,hashlib,importlib.util,json,os,pathlib,re,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[3]
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
C=load('phase_controller',ROOT/'tools/deploy/mobile-csa-bridge-control.py');Q=load('phase_qualification',ROOT/'tools/deploy/i5-original17/qualification.py');F=load('phase_factory',ROOT/'tools/deploy/i5-original17/build-vertical-config.py')
def raw(x):return json.dumps(x,separators=(',',':'),ensure_ascii=False).encode()
def sha(x):return hashlib.sha256(x).hexdigest()
class PhaseControllerTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='i5-phase-controller-');self.addCleanup(self.tmp.cleanup);self.dir=pathlib.Path(self.tmp.name);fixture=json.loads(pathlib.Path(os.environ['I5_PHASE_FIXTURE_OUTPUT']).read_bytes());assert fixture['sourceFixtureOnly'] is True;self.drainFixture=fixture;self.fixture=fixture['active'] if self._testMethodName=='test_complete_synthetic_active_submits_once_after_two_producer_checks' else fixture;self.now=datetime.datetime.now(datetime.timezone.utc);self.rev='1'*40;self.tree='2'*40;self.calls=[];self.objects={};self.providers={};self.sent=[]
  self.original=pathlib.Path(os.environ['I5_ORIGINAL_REQUEST_FIXTURE']);self.floorBaseline=pathlib.Path('/workspace/results/baseline-fixture.json');self.floorScope=pathlib.Path('/workspace/results/scope.json');self.floorPlan=pathlib.Path('/workspace/inputs/qualification-plan.json');self.floorRequest=pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']);self.hooks=pathlib.Path(os.environ['I5_NATIVE_HOOKS_FIXTURE'])
  self.baseline=self.pin('baseline.json',self.fixture['baseline']);self.phaseInput=self.pin('phase.json',self.fixture['phaseInput']);self.scope=self.pin('scope.json',raw(self.fixture['scope'])+b'\n');self.requestBytes=raw(self.fixture['request']);self.requestSha=sha(self.requestBytes);self.uri='gs://veyviz-staging-release-evidence/fixture/phase-request.json';self.generation='77';self.objects[self.uri+'#77']=self.requestBytes
  b=self.fixture['fullBindings']['floor'] if 'fullBindings' in self.fixture else self.fixture['fullBinding'];provider=json.loads(b['provider']['raw']);self.providers[provider['id']]=provider;prefix='gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/'+provider['id']+'/u1-proof-public/';requestUri='gs://veyviz-staging-release-evidence/fixture/producer-request.json';items=[(requestUri,'10',b['request']), (prefix+'originals.sealed.json','11',b['envelope']), (prefix+'ledger-floor-closure.json','12',self.fixture['originalFloor'])];objects={}
  for uri,g,item in items:
   data=item['raw'].encode();meta={'generation':g,'storage_url':uri,'size':len(data),'creation_time':'2026-11-04T00:20:00Z'};self.objects[uri+'#'+g]=data;self.objects[uri+'#'+g+':metadata']=raw(meta);objects[item['sha256']]={'uri':uri,'generation':g,'sha256':item['sha256'],'bytes':len(data)}
  manifest={'kind':'i5-original17-phase-member-manifest-v1','objects':objects,'producers':{'floor':{'buildId':provider['id'],'request':b['request']['sha256'],'envelope':b['envelope']['sha256']}},'members':{'floorClosure':{'producer':'floor','filename':'ledger-floor-closure.json','object':self.fixture['originalFloor']['sha256']}}}
  if 'fullBindings' in self.fixture:
   db=self.fixture['fullBindings']['drain'];dp=json.loads(db['provider']['raw']);self.providers[dp['id']]=dp;dprefix='gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/'+dp['id']+'/u1-proof-public/';entries=[('gs://veyviz-staging-release-evidence/fixture/drain-request.json','20',db['request']), (dprefix+'originals.sealed.json','11',db['envelope']), (dprefix+'ledger-drain-closure.json','12',self.fixture['drain']), (dprefix+'ledger-floor-closure.json','12',self.fixture['postFloor'])]
   for uri,g,item in entries:
    data=item['raw'].encode();meta={'generation':g,'storage_url':uri,'size':len(data),'creation_time':'2026-11-04T00:20:00Z'};self.objects[uri+'#'+g]=data;self.objects[uri+'#'+g+':metadata']=raw(meta);objects[item['sha256']]={'uri':uri,'generation':g,'sha256':item['sha256'],'bytes':len(data)}
   manifest['producers']['drain']={'buildId':dp['id'],'request':db['request']['sha256'],'envelope':db['envelope']['sha256']};manifest['members']['drainClosure']={'producer':'drain','filename':'ledger-drain-closure.json','object':self.fixture['drain']['sha256']};manifest['members']['postDrainFloor']={'producer':'drain','filename':'ledger-floor-closure.json','object':self.fixture['postFloor']['sha256']}
  self.manifest=self.pin('manifest.json',manifest)
  packet=self.fixture['phaseInput'];base=packet['baseline'];scope=self.fixture['scope'];deadline=(self.now+datetime.timedelta(seconds=5300)).isoformat();plan={'kind':'i5-original17-phase-plan-v1','phase':scope['phase'],'baselineRevision':base['revision'],'baselineHashes':{k:base[k]['sha256'] for k in ('history','values','manifest','hooks','workloads','chart')},'overlay':scope['overlay'],'retainedJob':scope['retainedJob'],'floorMemberSha256':self.fixture['originalFloor']['sha256'],'drainMemberSha256':self.fixture['drain']['sha256'] if 'drain' in self.fixture else None,'observationSha256':scope.get('observationSha256'),'source':self.fixture['request']['source'],'requestSha256':self.requestSha,'operationBudget':{'reserveSeconds':4470,'maximumPreEffectAgeSeconds':930,'helmTimeoutSeconds':1800,'rollbackTimeoutSeconds':1800,'hardDeadlineUtc':deadline}};self.plan=self.pin('plan.json',plan);self.qplan=self.pin('qplan.json',plan)
  originalPin={'path':str(self.original),'sha256':sha(self.original.read_bytes())};pinpath=lambda p:{'path':str(p),'sha256':sha(p.read_bytes())};floorRecipe={'baseline':pinpath(self.floorBaseline),'scope':pinpath(self.floorScope),'originalRequest':originalPin,'phaseInput':None,'executorRevision':self.rev,'executorTree':self.tree};floorFixture={'baseline':pinpath(self.floorBaseline),'scope':pinpath(self.floorScope),'qualificationPlan':pinpath(self.floorPlan),'requestSha256':sha(self.floorRequest.read_bytes())};source=self.fixture['request']['source'];qid='44444444-4444-4444-4444-444444444444';self.qoutput='gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/'+qid+'/results/phase-proof.json';self.qgeneration='88';proof={'kind':'i5-original17-phase-source-qualification-v1','buildId':qid,'phase':scope['phase'],'stableQualificationPlanSha256':Q.stable_phase_plan_sha256(raw(plan)),'requestSha256':self.requestSha,'originalFloorProofSha256':'9'*64,'phaseFixturesPassed':True,'runtimeWrites':0};self.qproof=self.pin('proof.json',proof);self.objects[self.qoutput+'#88']=raw(proof);self.objects[self.qoutput+'#88:metadata']=raw({'generation':'88','storage_url':self.qoutput,'size':len(raw(proof)),'creation_time':self.now.isoformat()})
  self.inputs={'uri':self.uri,'generation':'77','sha256':self.requestSha,'sourceRevision':self.rev,'caller':'operator@example.test','execute':True};self.admission={'kind':C.I5_ORIGINAL17_PHASE_KIND,'effectType':C.I5_TWO_PHASE_EFFECT,'project':'veyviz-staging','region':'asia-south1','canonicalEntryPoint':C.WRAPPER,'rootReviewed':True,'runtimeEffectsAuthorized':True,'cloudRequest':{k:self.inputs[k] for k in ('uri','generation','sha256')},'executorSourceRevision':self.rev,'expectedOperatorAccount':self.inputs['caller'],'wrapperSha256':sha((ROOT/C.WRAPPER).read_bytes()),'dispatcherSha256':sha((ROOT/C.DISPATCHER).read_bytes()),'controlSha256':sha((ROOT/C.CONTROL).read_bytes()),'issuedAt':(self.now-datetime.timedelta(seconds=1)).isoformat(),'startNotAfter':(self.now+datetime.timedelta(seconds=600)).isoformat(),'completeNotAfter':deadline,'source':source,'buildServiceAccount':C.SCOPED_STAGING_ACCOUNT,'capsulePlan':self.plan,'qualification':{'proof':self.qproof,'providerNative':None},'recipe':{'baseline':self.baseline,'scope':self.scope,'originalRequest':originalPin,'qualificationOutput':{'uri':self.qoutput,'generation':'88','sha256':self.qproof['sha256']},'executorTree':self.tree,'qualificationPlan':self.qplan,'phaseInput':self.phaseInput,'phaseManifest':self.manifest,'producerRecipes':{'floor':floorRecipe},'hooks':pinpath(self.hooks),'floorQualification':floorFixture}}
  expected=F.build_phase_qualification_request(self.admission,self.inputs);
  def expand(v):
   if isinstance(v,str):
    text=v.replace('$$','\x00');text=re.sub(r'\$(?:\{(PROJECT_ID|BUILD_ID|_SOURCE_REVISION)\}|(PROJECT_ID|BUILD_ID|_SOURCE_REVISION)\b)',lambda m:{'PROJECT_ID':'veyviz-staging','BUILD_ID':qid,'_SOURCE_REVISION':self.rev}[m.group(1) or m.group(2)],text);return text.replace('\x00','$')
   if isinstance(v,list):return [expand(x) for x in v]
   if isinstance(v,dict):return {k:expand(x) for k,x in v.items()}
   return v
  qprovider={**copy.deepcopy(expected),'id':qid,'projectId':'veyviz-staging','status':'SUCCESS','sourceProvenance':{},'startTime':(self.now-datetime.timedelta(minutes=1)).isoformat(),'finishTime':(self.now+datetime.timedelta(minutes=1)).isoformat()};qprovider['steps']=[dict(expand(x),status='SUCCESS',exitCode=0) for x in expected['steps']];self.providers[qid]=qprovider;self.admission['qualification']['providerNative']=self.pin('qprovider.json',qprovider)
  if scope['phase']=='active':
   dbase=self.pin('producer-drain-baseline.json',self.drainFixture['baseline']);dscope=self.pin('producer-drain-scope.json',raw(self.drainFixture['scope'])+b'\n');self.admission['recipe']['producerRecipes']['drain']={'baseline':dbase,'scope':dscope,'originalRequest':originalPin,'phaseInput':self.pin('producer-drain-input.json',self.drainFixture['phaseInput']),'executorRevision':self.rev,'executorTree':self.tree}
  self.commit_admission()
 def pin(self,name,obj):
  data=obj if isinstance(obj,bytes) else raw(obj);p=self.dir/name;p.write_bytes(data);return {'path':str(p),'sha256':sha(data)}
 def commit_admission(self):
  data=raw(self.admission);p=self.dir/'admission.json';p.write_bytes(data);self.inputs.update(admissionPath=str(p),admissionSha256=sha(data))
 def run_command(self,args):
  self.calls.append(args)
  if args[0]=='git':
   if args[3]=='rev-parse':return ((self.tree if args[4].endswith('^{tree}') else self.rev)+'\n').encode()
   if args[3]=='show':return (ROOT/args[4].split(':',1)[1]).read_bytes()
  if args[:3]==[C.GCLOUD,'auth','list']:return (self.inputs['caller']+'\n').encode()
  if args[:3]==[C.GCLOUD,'auth','print-access-token']:return b'fixture-token'
  if args[:3]==[C.GCLOUD,'builds','describe']:return raw(self.providers[args[3]])
  if args[:4]==[C.GCLOUD,'storage','objects','describe']:return self.objects[args[4]+':metadata']
  if args[:3]==[C.GCLOUD,'storage','cat']:return self.objects[args[3]]
  if args[0]=='node':return subprocess.check_output(args,cwd=ROOT,timeout=30)
  raise AssertionError('unexpected fixture call '+repr(args))
 def send(self,data,token,region=None):self.sent.append((data,region));return {'name':'fixture-operation','metadata':{'build':{'id':'fixture','status':'QUEUED'}}}
 def test_complete_synthetic_drain_submits_once_after_custody(self):
  result=C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now);self.assertTrue(result['submitted']);self.assertEqual(len(self.sent),1);self.assertEqual(sha(self.sent[0][0]),self.requestSha);self.assertEqual(self.sent[0][1],'asia-south1');self.assertGreaterEqual(sum(x[:3]==[C.GCLOUD,'builds','describe'] and x[3].startswith('1111') for x in self.calls),2)
  with self.assertRaises(ValueError):C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now)
  self.assertEqual(len(self.sent),1)
 def test_complete_synthetic_active_submits_once_after_two_producer_checks(self):
  result=C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now);self.assertTrue(result['submitted']);self.assertEqual(len(self.sent),1);self.assertEqual(sha(self.sent[0][0]),self.requestSha);self.assertEqual(self.sent[0][1],'asia-south1');self.assertGreaterEqual(sum(x[:3]==[C.GCLOUD,'builds','describe'] and x[3].startswith('2222') for x in self.calls),2)
 def test_changed_producer_request_refuses_before_post(self):
  manifest=json.loads(pathlib.Path(self.manifest['path']).read_bytes());key=manifest['producers']['floor']['request'];uri=manifest['objects'][key]['uri']+'#'+manifest['objects'][key]['generation'];self.objects[uri]=b'{}'
  with self.assertRaises(ValueError):C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now)
  self.assertEqual(self.sent,[])
 def test_expired_reserve_refuses_before_provider_call(self):
  with self.assertRaises(ValueError):C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now+datetime.timedelta(seconds=1000))
  self.assertFalse(self.sent);self.assertFalse(any(x[:3]==[C.GCLOUD,'builds','describe'] for x in self.calls))
 def test_floor_member_cannot_be_relabelled_as_drain_producer(self):
  manifest=json.loads(pathlib.Path(self.manifest['path']).read_bytes());manifest['members']['floorClosure']['producer']='drain';self.admission['recipe']['phaseManifest']=self.pin('bad-manifest.json',manifest);self.commit_admission()
  with self.assertRaises(ValueError):C.submit(self.inputs,ROOT,run=self.run_command,send=self.send,now=lambda:self.now)
  self.assertFalse(self.sent);self.assertFalse(any(x[:3]==[C.GCLOUD,'builds','describe'] for x in self.calls))
if __name__=='__main__':unittest.main()
