"""Cloud-only bridge contract; real selected validation, intercepted original reads and POST."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE=Path(__file__).parent
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
control=load('selected_bridge_control',HERE/'mobile-csa-bridge-control.py')
fixture_module=load('selected_admission_fixture',HERE/'count-reader-selected-admission.test.py')
helper=fixture_module.m

def raw(value):return json.dumps(value,separators=(',',':')).encode()
def sha(value):return hashlib.sha256(value).hexdigest()

class SelectedBridgeTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.repo=Path(self.tmp.name)
        self.inputs,self.admission,self.request,self.now,self.fixture_run,self.storage=fixture_module.SelectedAdmissionTest().fixture(self.repo)
        self.inputs.update(execute=True,centralConnectedOnly=False,admissionPath=str(self.repo/'admission.json'))
        self.admission['canonicalEntryPoint']=control.WRAPPER
        for key,relative in [('wrapperSha256',control.WRAPPER),('dispatcherSha256',control.DISPATCHER),('controlSha256',control.CONTROL)]:
            path=self.repo/relative;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(('bridge-fixture:'+relative).encode());self.admission[key]=sha(path.read_bytes())
        self.helper_path=self.repo/'tools/deploy/count-reader-selected-admission.py';self.helper_path.write_bytes((HERE/'count-reader-selected-admission.py').read_bytes())
        self.originals={str(path.relative_to(self.repo)).replace('\\','/'):path.read_bytes() for path in self.repo.rglob('*') if path.is_file()}
        self.request_bytes=raw(self.request);self.posts=[];self.calls=[];self.seal()
        self.real_loader=control.selected_reader_admission
    def seal(self):
        body=raw(self.admission);Path(self.inputs['admissionPath']).write_bytes(body);self.inputs['admissionSha256']=sha(body)
    def run(self,args):
        self.calls.append(args)
        if args[0]=='git' and 'show' in args:return self.originals[args[-1].split(':',1)[1]]
        if args[0]=='git':return self.fixture_run(args)
        if args[1:3]==['auth','list']:return (self.inputs['caller']+'\n').encode()
        if args[1:3]==['storage','cat']:return self.request_bytes
        return self.fixture_run(args)
    def loader(self,*args):
        module=self.real_loader(*args)
        # Only fixture original transport is substituted; source verification and selected validator are real.
        module.storage=self.storage
        return module
    def send(self,body,token,region='global'):
        self.posts.append((body,region));self.assertEqual(token,'fixture-token')
        return {'name':'operations/fixture','metadata':{'build':{'id':'fixture','status':'QUEUED'}}}
    def submit(self):
        with patch.dict(os.environ,{'CLOUDSDK_AUTH_ACCESS_TOKEN':'fixture-token'}),patch.object(control,'selected_reader_admission',side_effect=self.loader):
            return control.submit(self.inputs,self.repo,run=self.run,send=self.send,now=lambda:self.now)
    def test_valid_selected_request_posts_exact_bytes_once_to_asia_and_refuses_duplicate(self):
        self.assertTrue(self.submit()['submitted']);self.assertEqual(self.posts,[(self.request_bytes,'asia-south1')])
        self.assertTrue((self.repo/'canonical-d4-reader-selected-probe-submission.intent.actual.json').is_file())
        with self.assertRaisesRegex(ValueError,'^BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION$'):self.submit()
        self.assertEqual(len(self.posts),1)
    def test_distinct_valid_stages_use_distinct_once_only_intents(self):
        self.assertTrue(self.submit()['submitted'])
        selected=self.admission['selected'];old_storage=self.storage;private=json.loads(old_storage(None,None,selected['privateInput']));private['stage']='install'
        revision='c'*40;permit_id='22222222-2222-4222-8222-222222222222';cohort={'cohortId':'d'*64,'helmRevision':10,'sourceRevision':revision};continuity={'version':2,'cohortId':cohort['cohortId'],'permitId':permit_id,'predecessor':{'helmRevision':10,'sourceRevision':revision},'successor':{'helmRevision':11,'sourceRevision':revision}}
        permit={'action':'admit','permitId':permit_id,'expiresAt':int(self.now.timestamp()*1000)+6000000,'admission':{'mode':'controlled_detection_rows_v1','tenantId':'tenant-a','capabilityQualification':{'tenantId':'tenant-a','registryIds':['camera-a']}}}
        private.update(cohort=cohort,continuity=continuity,permit=permit,priorAdmission=None);private_bytes=raw(private);selected['stage']='install';selected['privateInput']={**selected['privateInput'],'generation':'4','sha256':sha(private_bytes)}
        self.request['steps']=[helper.effect_step('install',selected['privateInput'],selected['retentionKey'])];self.request_bytes=raw(self.request);self.inputs['generation']='5';self.inputs['sha256']=sha(self.request_bytes);self.admission['cloudRequest']={'uri':self.inputs['uri'],'generation':'5','sha256':self.inputs['sha256']}
        self.storage=lambda run,gcloud,ref:private_bytes if ref==selected['privateInput'] else self.request_bytes if ref==self.admission['cloudRequest'] else old_storage(run,gcloud,ref)
        self.seal();self.assertTrue(self.submit()['submitted'])
        self.assertTrue((self.repo/'canonical-d4-reader-selected-probe-submission.intent.actual.json').is_file());self.assertTrue((self.repo/'canonical-d4-reader-selected-install-submission.intent.actual.json').is_file());self.assertEqual([region for _,region in self.posts],['asia-south1','asia-south1'])
        with self.assertRaisesRegex(ValueError,'^BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION$'):self.submit()
        self.assertEqual(len(self.posts),2)
    def test_changed_helper_refused_before_any_post(self):
        with patch.object(control,'selected_reader_admission',side_effect=self.loader):control.validate(self.inputs,self.admission,self.repo,self.now,self.run)
        self.helper_path.write_bytes(self.helper_path.read_bytes()+b'\n# changed\n')
        with self.assertRaisesRegex(ValueError,'^D4_ADMISSION_HELPER_SOURCE_CHANGED$'):self.submit()
        self.assertEqual(self.posts,[])
    def test_central_only_mismatch_refused_before_any_post(self):
        with patch.object(control,'selected_reader_admission',side_effect=self.loader):control.validate(self.inputs,self.admission,self.repo,self.now,self.run)
        self.inputs['centralConnectedOnly']=True
        with self.assertRaisesRegex(ValueError,'^CENTRAL_EXPLICIT_MODE_REQUIRED$'):self.submit()
        self.assertEqual(self.posts,[])
    def test_changed_request_bytes_refused_before_any_post(self):
        with patch.object(control,'selected_reader_admission',side_effect=self.loader):control.validate(self.inputs,self.admission,self.repo,self.now,self.run)
        self.request_bytes+=b' '
        with self.assertRaisesRegex(ValueError,'^BRIDGE_REQUEST_BYTES_CHANGED$'):self.submit()
        self.assertEqual(self.posts,[])
    def test_changed_request_recipe_refused_even_if_outer_hash_rebound(self):
        with patch.object(control,'selected_reader_admission',side_effect=self.loader):control.validate(self.inputs,self.admission,self.repo,self.now,self.run)
        changed=copy.deepcopy(self.request);changed['timeout']='3600s';self.request_bytes=raw(changed)
        self.inputs['sha256']=sha(self.request_bytes);self.admission['cloudRequest']['sha256']=self.inputs['sha256'];old_storage=self.storage
        self.storage=lambda run,gcloud,ref:self.request_bytes if ref==self.admission['cloudRequest'] else old_storage(run,gcloud,ref)
        self.seal()
        with self.assertRaisesRegex(ValueError,'^D4_REQUEST_RECIPE_CHANGED$'):self.submit()
        self.assertEqual(self.posts,[])

if __name__=='__main__':unittest.main()
