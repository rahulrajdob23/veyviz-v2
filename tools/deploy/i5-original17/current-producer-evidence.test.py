"""Cloud-only command-boundary fixtures; real verifier semantics run in its Node suite."""

import copy,datetime,importlib.util,json,os,tempfile,unittest

from pathlib import Path

from unittest.mock import patch

spec=importlib.util.spec_from_file_location('evidence',Path(__file__).with_name('current-producer-evidence.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

ps=importlib.util.spec_from_file_location('normalizer',Path(__file__).with_name('current-prerequisite-producer.py'));normalizer=importlib.util.module_from_spec(ps);ps.loader.exec_module(normalizer)

BUILD='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';RUN='i5-prerequisite-'+'a'*32

class CollectorTests(unittest.TestCase):

 def fixture(self,kind='i5-current-prerequisite-effect-admission-v1'):

  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);root=Path(tmp.name);repo=root/'repo';repo.mkdir();control=root/('i5-control-'+BUILD);proof=root/('capture-proof-'+BUILD);capture=root/('capture-'+BUILD);prepared=root/('i5-current-prerequisite-'+BUILD)

  for p in [control,proof,capture,prepared]:p.mkdir()

  (control/'owner').write_text(BUILD);verifier=repo/'tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs';verifier.parent.mkdir(parents=True);verifier.write_bytes(b'fixture-source-verifier')

  preparer=verifier.with_name('current-prerequisite-producer.py');preparer.write_bytes(Path(__file__).with_name('current-prerequisite-producer.py').read_bytes())

  source={'revision':'1'*40,'tree':'2'*40};prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+RUN+'/'

  rows=[{'authority':'authority','database':'scoped','migration':'migration','collection':'collection-'+str(n),'indexes':[{'name':'fixed','key':{'tenantId':1,'id':1},'unique':True,'v':2}],'steps':[{'action':'skip','drop':[]}]} for n in range(7)]

  audit={'kind':'i5-index-readonly-result-v1','writesPerformed':False,'selfChecks':5,'scriptSha256':m.SCRIPT_SHA,'rows':rows,'buildId':BUILD,'sourceRevision':source['revision'],'observedAtUtc':'2026-11-07T00:00:20Z'};expected=m.canonical(m.project_indexes(audit))+b'\n'

  jobs=[];pods=[]

  for n,name in enumerate(['mongodb-backup-restore-proof','mongodb-index-migrations']):

   uid=str(n+1)*8+'-1111-4111-8111-'+'1'*12;poduid=str(n+3)*8+'-1111-4111-8111-'+'1'*12

   jobs.append({'kind':'Job','metadata':{'name':name,'uid':uid,'creationTimestamp':'2026-11-07T00:00:02Z','labels':{'veyviz.io/i5-prerequisite-run':RUN},'annotations':{'veyviz.io/i5-producer-build':BUILD}},'spec':{'template':{'spec':{'initContainers':[{'name':'init'+str(i),'env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]} for i in range(4)],'containers':[{'name':'main','env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]}]}}},'status':{'succeeded':1,'completionTime':'2026-11-07T00:00:10Z','conditions':[{'type':'Complete','status':'True'}]}})

   pods.append({'kind':'Pod','metadata':{'name':name+'-pod','uid':poduid,'ownerReferences':[{'kind':'Job','name':name,'uid':uid}]},'spec':{'template':{'spec':{'initContainers':[{'name':'init'+str(i),'env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]} for i in range(4)],'containers':[{'name':'main','env':[{'name':'I5_PRODUCER_BUILD_ID','value':BUILD}]}]}}},'status':{'phase':'Succeeded'}})

  jobsraw=m.canonical({'checkpoint':jobs[0],'index':jobs[1]})+b'\n';(prepared/'expected-jobs.json').write_bytes(jobsraw)

  plan={'kind':'i5-current-prerequisite-prepared-v1','executionState':'PREPARED_NOT_ADMITTED','target':normalizer.TARGET,'source':source,'runId':RUN,'baselineRevision':262,'baselineMembers':{k:'a'*64 for k in ['release','values','manifest','hooks']},'charts':{role:str(prepared/role/'veyviz-hub') for role in ['on','off']},'values':{role:str(prepared/(role+'.values.json')) for role in ['on','off']},'expectedJobsSha256':m.sha(jobsraw),'expectedJobsTemplateSha256':m.sha(m.canonical(normalizer.normalize_jobs(json.loads(jobsraw),BUILD))),'archiveFormat':'tar-gzip-bson-directories-v1','archiveUri':'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+RUN+'/mongodb.archive.gz','proofUri':'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/'+RUN+'/restore-proof.json','normalEffectsRequire':'fixture reviewed controls','effectPerformed':False,'preservedTenantHook':{},'upgradeHookInventory':[{'name':x['metadata']['name'],'bodySha256':m.sha(m.canonical(x))} for x in jobs]};planraw=m.canonical(plan);(prepared/'prepared.json').write_bytes(planraw)

  admission={'kind':kind,'source':source,'runId':RUN,'producerRequestUri':prefix+'request.json','expectedIndexReadback':{'uri':prefix+'expected-indexes.json','generation':'12','sha256':m.sha(expected),'bytes':len(expected)},'prepared':{'planTemplateSha256':m.sha(m.canonical(normalizer.prepared_template(plan,json.loads(jobsraw),BUILD,root))),'expectedJobsTemplateSha256':plan['expectedJobsTemplateSha256']}};raw=m.canonical(admission);path=control/'effect-admission.json';path.write_bytes(raw)

  (proof/'current-runtime-preflight.private.json').write_bytes(m.canonical({'kind':'i5-current-prerequisite-runtime-preflight-v1','producerBuildId':BUILD,'source':source,'runId':RUN,'admissionSha256':m.sha(raw),'planSha256':m.sha(planraw)}))

  request={'source':{'connectedRepository':{'revision':source['revision']}},'serviceAccount':m.ACCOUNT,'timeout':'9000s','options':{'logging':'CLOUD_LOGGING_ONLY'},'substitutions':{'_I5_EFFECT_ADMISSION_SHA256':m.sha(raw),'_I5_EXPECTED_JOBS_TEMPLATE_SHA256':plan['expectedJobsTemplateSha256'],'_I5_RUN_ID':RUN,'_I5_SOURCE_TREE':source['tree'],'_I5_EXPECTED_INDEX_SHA256':m.sha(expected)},'steps':[{'id':'reviewed','args':['fixed']}]} 

  provider={**copy.deepcopy(request),'id':BUILD,'status':'WORKING','createTime':'2026-11-07T00:00:01Z','startTime':'2026-11-07T00:00:01Z'}

  backup={'sourceArchiveGeneration':'14','archiveSha256':'b'*64};objects={admission['producerRequestUri']:('11',m.canonical(request)),admission['expectedIndexReadback']['uri']:('12',expected),plan['proofUri']:('13',m.canonical(backup)),plan['archiveUri']:('14',b'archive')}

  state={'provider':provider,'jobs':jobs,'pods':pods,'audit':audit,'uploads':[],'commands':[],'node':[],'creation':'2026-11-07T00:00:00Z','nodeAcceptance':False,'badVerifier':False}

  def io(args,input=None):

   state['commands'].append(args)

   if args[0]=='git':

    if 'show' in args:return preparer.read_bytes() if args[-1].endswith('current-prerequisite-producer.py') else b'changed' if state['badVerifier'] else verifier.read_bytes()

    return (source['tree'] if args[-1]=='HEAD^{tree}' else source['revision']).encode()+b'\n'

   if args[0]=='kubectl':

    if args[-2:]==['config','current-context']:return (m.CONTEXT+'\n').encode()

    return m.canonical({'items':state['jobs'] if args[args.index('get')+1]=='jobs' else state['pods']})

   if args[0]==m.NODE:

    value=json.loads(input);state['node'].append((args[-1],value,len(state['uploads'])))

    result={'runtimeAcceptance':state['nodeAcceptance'],'producerId':BUILD,'runId':RUN}

    if args[-1]=='verifyInflightRequest':result.update(kind='i5-current-prerequisite-inflight-request-v1',requestSha256=m.sha(value['requestBytes'].encode()))

    else:result.update(kind='i5-current-prerequisite-inflight-evidence-v1',jobs=value['descriptor']['jobs'])

    return m.canonical(result)

   if args[:3]==['gcloud','builds','describe']:return m.canonical(state['provider'])

   if args[:4]==['gcloud','storage','objects','describe']:

    uri,sep,generation=args[4].partition('#');actual,data=objects[uri];bucket,name=uri[5:].split('/',1)

    return m.canonical({'bucket':bucket,'name':name,'generation':actual,'size':len(data),'creation_time':state['creation'],'md5_hash':'fixture','crc32c_hash':'fixture'})

   if args[:3]==['gcloud','storage','cat']:

    uri,generation=args[3].split('#');actual,data=objects[uri];self.assertEqual(generation,actual);return data

   if args[:3]==['gcloud','storage','cp']:

    self.assertIn('--if-generation-match=0',args);p=Path(args[3]);uri=args[4];self.assertNotIn(uri,objects);objects[uri]=(str(100+len(state['uploads'])),p.read_bytes());state['uploads'].append(uri);return b''

   raise AssertionError('unexpected fixed command '+str(args[:3]))

  for context in [patch.object(m,'PRIVATE',root),patch.object(m,'command',side_effect=io),patch.dict(os.environ,{'I5_CURRENT_EFFECT_ADMISSION_SHA256':m.sha(raw),'BUILD_ID':BUILD})]:context.start();self.addCleanup(context.stop)

  def pre():return m.verify_current_request(repo,BUILD,path)

  def collect():

   (proof/'index-readonly-binding.post.private.json').write_bytes(m.canonical(state['audit']));return m.collect_current_run(capture,prepared,repo,BUILD,path)

  return state,objects,pre,collect,admission,path

 def test_normal_pre_on_and_current_collection_are_nonterminal_and_upload_after_verification(self):

  state,objects,pre,collect,admission,path=self.fixture();v=pre();self.assertEqual(set(v),{'kind','runId','producerId','runtimeAcceptance'});self.assertFalse(v['runtimeAcceptance']);self.assertEqual(state['uploads'],[])

  result=collect();self.assertFalse(result['inflightEvidence']['runtimeAcceptance']);self.assertEqual(len(state['uploads']),2);self.assertTrue(all(count==0 for _,_,count in state['node']));self.assertEqual(result['descriptor']['producer']['request']['generation'],'11');self.assertEqual(set(result),{'descriptor','inflightEvidence'})

  self.assertFalse(any(word in command for command in state['commands'] for word in ['upgrade','install','rollback','apply','delete']))

  for metadata in ['2026-11-07T00:00:00+0000','2026-11-07T00:00:00+00:00','2026-11-07T00:00:00Z']:

   state,_,pre,_,_,_=self.fixture();state['creation']=metadata;state['provider']['createTime']='2026-11-07T00:00:01.522039519Z';self.assertFalse(pre()['runtimeAcceptance']);self.assertEqual(state['uploads'],[])

  self.assertLess(m.stamp('2026-11-07T08:13:24+0000'),m.stamp('2026-11-07T08:30:40.522039519Z'))

  self.assertEqual(m.stamp('1970-01-01T00:00:00Z'),0);self.assertEqual(m.stamp('1970-01-01T01:00:00+0100'),0);self.assertEqual(m.stamp('1970-01-01T00:00:00+0100'),-3600000000000);self.assertEqual(m.stamp('1969-12-31T23:00:00-01:00'),0);self.assertEqual(m.stamp('1969-12-31T23:59:59.999999999Z'),-1)

  self.assertEqual(m.stamp('1970-01-01T00:00:00+0000'),m.stamp('1970-01-01T00:00:00+00:00'))

  self.assertLess(m.stamp('2026-11-07T00:00:00.000000001Z'),m.stamp('2026-11-07T00:00:00.000000002Z'))

 def test_valid_first_changed_request_provider_or_index_cannot_publish(self):

  for fault,reason in [('generation','I5_COLLECT_PRE_REQUEST_CHANGED'),('admission','I5_COLLECT_REQUEST_ADMISSION_CHANGED'),('provider','I5_COLLECT_WORKING_PROVIDER_REQUIRED'),('stale','I5_COLLECT_POST_INDEX_NOT_CURRENT'),('stale-ns','I5_COLLECT_POST_INDEX_NOT_CURRENT'),('indexes','I5_COLLECT_INDEX_READBACK_CHANGED'),('planner','I5_COLLECT_INDEX_CHANGE_REFUSED'),('acceptance','I5_COLLECT_INFLIGHT_VERIFICATION_REQUIRED')]:

   with self.subTest(fault=fault):

    _,_,pre,collect,_,_=self.fixture();pre();self.assertFalse(collect()['inflightEvidence']['runtimeAcceptance'])

    state,objects,pre,collect,admission,path=self.fixture();pre()

    if fault=='generation':objects[admission['producerRequestUri']]=('99',objects[admission['producerRequestUri']][1])

    if fault=='admission':state['provider']['substitutions']['_I5_EFFECT_ADMISSION_SHA256']='0'*64

    if fault=='provider':state['provider']['status']='SUCCESS'

    if fault=='stale':state['audit']['observedAtUtc']='2026-11-07T00:00:09Z'

    if fault=='stale-ns':state['audit']['observedAtUtc']='2026-11-07T00:00:10.000000001Z';state['jobs'][1]['status']['completionTime']='2026-11-07T00:00:10.000000002Z'

    if fault=='indexes':state['audit']['rows'][0]['indexes'][0]['unique']=False

    if fault=='planner':state['audit']['rows'][0]['steps'][0]['action']='recreate'

    if fault=='acceptance':state['nodeAcceptance']=True

    with self.assertRaisesRegex(ValueError,reason):collect()

    self.assertEqual(state['uploads'],[])

 def test_valid_first_pre_on_refuses_late_request_options_source_and_missing_proof(self):

  for fault,reason in [('late','I5_COLLECT_REQUEST_NOT_PREPOST'),('late-ns','I5_COLLECT_REQUEST_NOT_PREPOST'),('naive','I5_COLLECT_TIME_REQUIRED'),('malformed','I5_COLLECT_TIME_REQUIRED'),('options','I5_COLLECT_PROVIDER_OPTIONS_CHANGED'),('source','I5_COLLECT_VERIFIER_SOURCE_CHANGED'),('pin','I5_COLLECT_ADMISSION_CHANGED')]:

   with self.subTest(fault=fault):

    _,_,pre,_,_,_=self.fixture();self.assertFalse(pre()['runtimeAcceptance'])

    state,_,pre,_,_,path=self.fixture()

    if fault=='late':state['creation']='2026-11-07T00:00:02Z'

    if fault=='late-ns':state['creation']='2026-11-07T00:00:01.000000002Z';state['provider']['createTime']='2026-11-07T00:00:01.000000001Z'

    if fault=='naive':state['creation']='2026-11-07T00:00:00'

    if fault=='malformed':state['creation']='not-a-time'

    if fault=='options':state['provider']['options']['logging']='NONE'

    if fault=='source':state['badVerifier']=True

    if fault=='pin':path.write_bytes(path.read_bytes()+b' ')

    with self.assertRaisesRegex(ValueError,reason):pre()

    self.assertEqual(state['uploads'],[])

  for invalid in ['2026-02-30T00:00:00Z','2026-11-07T00:00:60Z','2026-11-07T00:00:00+2400','2026-11-07T00:00:00+0060','2026-11-07T00:00:00.0000000001Z','2026-11-07T00:00:00-0000','2026-11-07T00:00:00-00:00']:

   _,_,pre,_,_,_=self.fixture();self.assertFalse(pre()['runtimeAcceptance'])

   state,_,pre,_,_,_=self.fixture();state['creation']=invalid

   with self.assertRaisesRegex(ValueError,'I5_COLLECT_TIME_REQUIRED'):pre()

   self.assertEqual(state['uploads'],[])

  state,_,_,collect,_,_=self.fixture()

  with self.assertRaisesRegex(ValueError,'I5_COLLECT_FILE_REQUIRED'):collect()

  self.assertEqual(state['uploads'],[])

 def test_v2_preserves_nonterminal_request_and_same_run_collection(self):
  state,_,pre,collect,_,_=self.fixture('i5-current-prerequisite-effect-admission-v2')
  self.assertFalse(pre()['runtimeAcceptance']);self.assertEqual(state['uploads'],[])
  self.assertFalse(collect()['inflightEvidence']['runtimeAcceptance']);self.assertEqual(len(state['uploads']),2)
  self.assertFalse(any(word in command for command in state['commands'] for word in ['upgrade','install','rollback','apply','delete']))
  state,_,pre,_,_,_=self.fixture('i5-current-prerequisite-effect-admission-v3')
  with self.assertRaisesRegex(ValueError,'I5_COLLECT_ADMISSION_KIND'):pre()
  self.assertEqual(state['uploads'],[])
if __name__=='__main__':unittest.main()

