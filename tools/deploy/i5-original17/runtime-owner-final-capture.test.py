"""Cloud-only tests of actual final OFF capture with mocked read boundaries."""
import base64, copy, gzip, importlib.util, json, os, pathlib, tempfile, types, unittest
from unittest import mock

spec=importlib.util.spec_from_file_location('current_prerequisite_effect',pathlib.Path(__file__).with_name('current-prerequisite-effect.py'))
effect=importlib.util.module_from_spec(spec);spec.loader.exec_module(effect)
JOB='11111111-1111-1111-1111-111111111111'
RUN='i5-prerequisite-'+'a'*32
SOURCE={'revision':'a'*40,'tree':'b'*40}
DIGEST='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a'

def fixture(root):
 history=[{'revision':264,'status':'deployed'}]
 values={'mongodb':{'backup':{'proofJob':{'enabled':False}}},'images':{'api-gateway':{'digest':DIGEST}}}
 chart={'metadata':{'name':'fixture'},'modtime':'2026-11-07T13:00:00Z','templates':[],'files':[]}
 release={'name':'veyviz-staging','namespace':'veyviz-staging','version':264,'info':{'status':'deployed'},'chart':chart}
 def workload(kind,name):
  return {'kind':kind,'metadata':{'name':name,'uid':name+'-uid','generation':1},'spec':{'replicas':1},'status':{'readyReplicas':1,'availableReplicas':1,'observedGeneration':1}}
 native={'items':[workload('Deployment','unrelated-app'),workload('StatefulSet','unrelated-store')]}
 protected={'items':copy.deepcopy(native['items'])+[{'kind':'NetworkPolicy','metadata':{'namespace':'veyviz-staging','name':'fixture','uid':'policy-uid'},'spec':{'podSelector':{}}}]}
 base=root/('capture-'+JOB);base.mkdir()
 for name,value in [('values.before.json',json.dumps(values).encode()),('stored-release.before.private.json',json.dumps(release).encode()),('workloads.before.json',json.dumps(native).encode()),('runtime.before.private.json',json.dumps(protected).encode()),('manifest.before.yaml',b'manifest'),('hooks.before.yaml',b'hooks')]: (base/name).write_bytes(value)
 events=[]; owner=types.SimpleNamespace(owned_proof=lambda name:root/'proof',wait_converged=lambda proof:events.append('wait'),begin=lambda proof:events.append('begin'),finish=lambda proof:events.append('finish'),verify=lambda *args:(events.append('verify') or {'effectInvariantSha256':'c'*64}))
 def run(args,**kwargs):
  if args[0]=='gcloud':data=b''
  elif args[:3]==['kubectl','config','current-context']:data=(effect.CTX+'\n').encode()
  elif args[0]=='helm' and 'history' in args:data=json.dumps(history).encode()
  elif args[0]=='helm' and 'values' in args:data=json.dumps(values).encode()
  elif args[0]=='helm' and 'manifest' in args:data=b'manifest'
  elif args[0]=='helm' and 'hooks' in args:data=b'hooks'
  elif args[0]=='kubectl' and effect.NATIVE_KINDS in args:data=json.dumps(native).encode()
  elif args[0]=='kubectl' and effect.PROTECTED_KINDS in args:data=json.dumps(protected).encode()
  elif args[0]=='kubectl' and any(str(x).startswith('secret/sh.helm.release') for x in args):
   encoded=base64.b64encode(base64.b64encode(gzip.compress(json.dumps(release).encode()))).decode()
   data=json.dumps({'metadata':{'name':'sh.helm.release.v1.veyviz-staging.v264','namespace':'veyviz-staging'},'data':{'release':encoded}}).encode()
  else:raise AssertionError('unexpected synthetic command')
  return types.SimpleNamespace(returncode=0,stdout=data)
 def mapped(value):
  text=str(value);prefix='/run/veyviz-private/'
  return root/text[len(prefix):] if text.startswith(prefix) else pathlib.Path(value)
 return types.SimpleNamespace(values=values,chart=chart,release=release,native=native,protected=protected,events=events,owner=owner,run=run,path=mapped,base=base)

class FinalCapture(unittest.TestCase):
 def capture(self,root,f,reference):
  with mock.patch.object(effect,'Path',side_effect=f.path),mock.patch.object(effect.subprocess,'run',side_effect=f.run),mock.patch.object(effect,'load_sibling',return_value=f.owner),mock.patch.object(effect.os,'umask'),mock.patch.dict(os.environ,{'BUILD_ID':JOB,'PROJECT_ID':'veyviz-staging'},clear=False):
   return effect.capture_final_off(RUN,SOURCE,262,reference)
 def test_v2_valid_bracket_returns_original_binding_format(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);f=fixture(root);result=self.capture(root,f,{'effectInvariantSha256':'c'*64})
   self.assertEqual(f.events,['wait','begin','finish','verify']);self.assertEqual(result['kind'],'i5-current-prerequisite-final-capture-v1');self.assertEqual(result['producerBuildId'],JOB);self.assertEqual(result['runId'],RUN);self.assertEqual(result['revision'],264);self.assertFalse(result['proofJobEnabled']);self.assertTrue(result['beforeAfterHistoryIdentical']);self.assertEqual(len(result['members']),8)
 def test_v2_changed_invariant_refuses(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);f=fixture(root);self.assertEqual(self.capture(root,f,{'effectInvariantSha256':'c'*64})['revision'],264)
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);f=fixture(root)
   with self.assertRaisesRegex(ValueError,'I5_CAPTURE_OWNER_INVARIANT_CHANGED'):self.capture(root,f,{'effectInvariantSha256':'d'*64})
 def test_v1_retains_protected_and_chart_exactness(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);f=fixture(root);self.assertEqual(self.capture(root,f,None)['revision'],264)
  for change,reason in [('protected','I5_CAPTURE_PROTECTED_CHANGED'),('chart','I5_CAPTURE_FINAL_CHART_CHANGED')]:
   with self.subTest(change=change),tempfile.TemporaryDirectory() as tmp:
    root=pathlib.Path(tmp);f=fixture(root)
    if change=='protected':f.protected['items'][-1]['spec']['podSelector']={'matchLabels':{'foreign':'x'}}
    else:f.release['chart']['metadata']['name']='changed'
    with self.assertRaisesRegex(ValueError,reason):self.capture(root,f,None)
 def test_v2_unrelated_deployment_and_statefulset_readiness_are_required(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);f=fixture(root);self.assertEqual(self.capture(root,f,{'effectInvariantSha256':'c'*64})['revision'],264)
  for kind in ('Deployment','StatefulSet'):
   with self.subTest(kind=kind),tempfile.TemporaryDirectory() as tmp:
    root=pathlib.Path(tmp);f=fixture(root);next(x for x in f.native['items'] if x['kind']==kind)['status']['readyReplicas']=0
    with self.assertRaisesRegex(ValueError,'I5_CAPTURE_WORKLOAD_NOT_READY'):self.capture(root,f,{'effectInvariantSha256':'c'*64})

if __name__=='__main__':unittest.main()
