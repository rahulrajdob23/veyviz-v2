"""Cloud-only synthetic transport tests; no live custody is asserted."""
import base64,copy,hashlib,importlib.util,json,pathlib,subprocess,tempfile,unittest
P=pathlib.Path(__file__).with_name('current-runtime-capsule.py');spec=importlib.util.spec_from_file_location('runtime_capsule',P);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
raw=lambda x:json.dumps(x,sort_keys=True,separators=(',',':')).encode()
class RuntimeCapsuleTest(unittest.TestCase):
 def fixture(self):
  run='i5-prerequisite-'+'a'*32;bid='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';src={'revision':'1'*40,'tree':'2'*40};files={name:raw({'fixture':name}) for name in m.NAMES if name!='complete-capture-binding.json'};files['history.after.json']=files['history.before.json'];capture={'revision':263,'workloadsSha256':m.sha(files['workloads.before.json'])};b={'kind':'i5-current-prerequisite-final-capture-v1','producerBuildId':bid,'runId':run,'source':src,'revision':263,'proofJobEnabled':False,'beforeAfterHistoryIdentical':True,'chartSha256':'c'*64,'members':[{'name':n,'sha256':m.sha(v),'bytes':len(v)} for n,v in files.items()]};files['complete-capture-binding.json']=raw(b)
  rows=[{'root':'/run/veyviz-private/'+('capture-final-proof-' if n=='complete-capture-binding.json' else 'capture-final-')+bid,'relative':n,'sha256':m.sha(v),'bytes':len(v),'base64':base64.b64encode(v).decode()} for n,v in files.items()];capsule=raw({'buildId':bid,'attempt':run,'files':rows});h=m.sha(capsule);ref={'uri':'gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+h+'.json','generation':'11','sha256':h,'bytes':len(capsule)};seal={'kind':'canonical-cloud-runtime-sealed-originals-v1','algorithm':'RSA-OAEP-SHA256+AES-256-GCM','publicKeySHA256':m.KEY,'accepted':False,'buildId':bid,'attempt':run,'plaintextSHA256':h,'inventory':[{k:v for k,v in row.items() if k!='base64'} for row in rows]};envelope=raw(seal);prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run+'/';capture.update(uri=prefix+'capture.json',generation='12',sha256=m.sha(envelope));request=raw({'serviceAccount':m.ACCOUNT,'source':{'connectedRepository':{'revision':src['revision']}},'substitutions':{'_I5_RUN_ID':run,'_I5_SOURCE_TREE':src['tree']},'steps':[{'id':'source','name':'fixture'}]});req={'uri':prefix+'request.json','generation':'13','sha256':m.sha(request)};binding={'kind':'i5-current-prerequisite-binding-v1','runId':run,'producer':{'id':bid,'request':req},'capture':capture,'source':src};provider={'id':bid,'status':'SUCCESS','serviceAccount':m.ACCOUNT,'source':{'connectedRepository':{'revision':src['revision']}},'steps':[{'id':'source','name':'fixture','status':'SUCCESS'}]};objects={ref['uri']+'#11':capsule,capture['uri']+'#12':envelope,req['uri']+'#13':request};metas={ref['uri']+'#11':{'bucket':'veyviz-staging_cloudbuild','name':ref['uri'].split('veyviz-staging_cloudbuild/',1)[1],'generation':'11','size':len(capsule)},capture['uri']+'#12':{'bucket':'veyviz-staging-release-evidence','name':capture['uri'].split('veyviz-staging-release-evidence/',1)[1],'generation':'12','size':len(envelope)}}
  def io(args):
   if args[:2]==['storage','cat']:return objects[args[2]]
   if args[:3]==['storage','objects','describe']:return raw(metas[args[3]])
   if args[:2]==['builds','describe']:return raw(provider)
   raise AssertionError('unexpected IO')
  return ref,binding,io,objects,seal,provider,files,metas
 def test_node_parity_and_valid_first_tamper(self):
  ref,binding,io,objects,seal,provider,files,metas=self.fixture();script="const x=JSON.parse(require('fs').readFileSync(0));const v=require('./current-source-capsule.cjs').unpack(x.seal,Buffer.from(x.capsule,'base64'),x.binding);process.stdout.write(v['workloads.before.json'].toString('base64'))";payload={'seal':seal,'capsule':base64.b64encode(objects[ref['uri']+'#11']).decode(),'binding':binding};node=subprocess.check_output(['node','-e',script],input=raw(payload),cwd=P.parent);self.assertEqual(base64.b64decode(node),files['workloads.before.json'])
  def accept(r=ref,b=binding):
   with tempfile.TemporaryDirectory() as d:
    v=m.materialize(r,b,d,io);self.assertEqual(pathlib.Path(d,'current-native-workloads.original.json').read_bytes(),files['workloads.before.json']);return v
  self.assertFalse(accept()['runtimeAcceptance'])
  for field in ['generation','run','member','envelope','provider']:
   accept();r=copy.deepcopy(ref);b=copy.deepcopy(binding)
   if field=='generation':
    r['generation']='99';objects[r['uri']+'#99']=objects[ref['uri']+'#11'];metas[r['uri']+'#99']=dict(metas[ref['uri']+'#11'])
   elif field=='run':b['runId']='i5-prerequisite-'+'b'*32
   elif field=='member':b['capture']['workloadsSha256']='f'*64
   elif field=='envelope':b['capture']['sha256']='f'*64
   else:provider['status']='WORKING'
   reason={'generation':'I5_RUNTIME_GENERATION','run':'I5_RUNTIME_ENVELOPE_SCOPE','member':'I5_RUNTIME_WORKLOAD_CHANGED','envelope':'I5_RUNTIME_ENVELOPE_CHANGED','provider':'I5_RUNTIME_PROVIDER_CHANGED'}[field]
   with self.assertRaisesRegex(ValueError,reason):accept(r,b)
   provider['status']='SUCCESS'
 def test_valid_then_mixed_root_and_cipher_binding_refused(self):
  ref,binding,io,objects,seal,provider,files,metas=self.fixture()
  def once(r,b):
   with tempfile.TemporaryDirectory() as d:return m.materialize(r,b,d,io)
  self.assertFalse(once(ref,binding)['runtimeAcceptance'])
  capsule=json.loads(objects[ref['uri']+'#11']);capsule['files'][0]['root']='/run/veyviz-private/capture-'+provider['id'];seal['inventory'][0]['root']=capsule['files'][0]['root'];updated=raw(capsule);h=m.sha(updated);seal['plaintextSHA256']=h;envelope=raw(seal);r=dict(ref,uri='gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+h+'.json',sha256=h,bytes=len(updated));b=copy.deepcopy(binding);b['capture']['sha256']=m.sha(envelope);objects[r['uri']+'#11']=updated;objects[b['capture']['uri']+'#12']=envelope;metas[r['uri']+'#11']={'bucket':'veyviz-staging_cloudbuild','name':r['uri'].split('veyviz-staging_cloudbuild/',1)[1],'generation':'11','size':len(updated)};metas[b['capture']['uri']+'#12']['size']=len(envelope)
  with self.assertRaisesRegex(ValueError,'I5_RUNTIME_MEMBER_ROOT'):once(r,b)
  ref,binding,io,objects,seal,provider,files,metas=self.fixture();self.assertFalse(once(ref,binding)['runtimeAcceptance']);objects[binding['capture']['uri']+'#12']+=b' '
  with self.assertRaisesRegex(ValueError,'I5_RUNTIME_ENVELOPE_CHANGED'):once(ref,binding)
if __name__=='__main__':unittest.main()
