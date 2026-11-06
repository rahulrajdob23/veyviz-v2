"""Source-only closed admission checks; all Cloud originals are explicit fixtures."""
import copy
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('selected_admission',Path(__file__).with_name('count-reader-selected-admission.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def h(v):return hashlib.sha256(v).hexdigest()
def j(v):return json.dumps(v,separators=(',',':')).encode()
class SelectedAdmissionTest(unittest.TestCase):
    def fixture(self,root):
        rev='a'*40;tree='b'*40;now=dt.datetime(2026,1,1,tzinfo=dt.timezone.utc);end='2026-01-01T01:59:00Z';uri='gs://veyviz-staging-release-evidence/release-evidence/test/input';request_uri='gs://veyviz-staging-release-evidence/release-evidence/test/request';keyuri='gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin';key={'uri':keyuri,'generation':'3','sha256':'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'}
        private={'kind':'d4-reader-successor-v1','stage':'probe','source':{'revision':rev,'tree':tree},'lease':{'owner':'Root','exclusive':True,'leaseId':'fixture-lease','expiresAt':end},'members':{},'runnerContracts':{},'runnerContractHash':h(m.canonical({})),'retentionPublicKeySha256':key['sha256'],'probeRecipeHash':'c'*64};raw=j(private);ref={'uri':uri,'generation':'1','sha256':h(raw)};src={'connectedRepository':{'repository':m.REPOSITORY,'revision':rev}}
        for path in set(m.REQUIRED)|{'wrapper','dispatcher','control'}:
            p=root/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(('fixture:'+path).encode())
        qstep=dict(m.qualification_step(key,'11111111-1111-4111-8111-111111111111'),status='SUCCESS');provider={'id':'11111111-1111-4111-8111-111111111111','projectId':'veyviz-staging','status':'SUCCESS','source':src,'serviceAccount':m.SERVICE_ACCOUNT,'options':{'logging':'CLOUD_LOGGING_ONLY','pool':{},'workerRelease':'legacy'},'steps':[qstep]};providerraw=j(provider);selected={'stage':'probe','privateInput':ref,'retentionKey':key,'sourceTree':tree,'qualification':{'providerId':provider['id'],'region':'asia-south1','providerSha256':h(providerraw)}}
        admission={'kind':'qualified-d4-reader-successor-v1','effectType':'d4-reader-selected-only','project':'veyviz-staging','region':'asia-south1','canonicalEntryPoint':'wrapper','cloudRequest':{},'executorSourceRevision':rev,'expectedOperatorAccount':'fixture@example','rootReviewed':True,'runtimeEffectsAuthorized':True,'wrapperSha256':h((root/'wrapper').read_bytes()),'dispatcherSha256':h((root/'dispatcher').read_bytes()),'controlSha256':h((root/'control').read_bytes()),'issuedAt':'2026-01-01T00:00:00Z','startNotAfter':'2026-01-01T00:30:00Z','completeNotAfter':end,'source':src,'buildServiceAccount':m.SERVICE_ACCOUNT,'soleHelmEffectOwner':True,'noParallelBootstrapOrManualWriter':True,'noAutomaticRetry':True,'providerEffectsAuthorized':False,'phoneEffectsAuthorized':False,'sendAuthorized':False,'selected':selected}
        request={'source':src,'serviceAccount':admission['buildServiceAccount'],'timeout':'4800s','steps':[m.effect_step('probe',ref,key)],'options':{'logging':'CLOUD_LOGGING_ONLY'}};requestraw=j(request);admission['cloudRequest']={'uri':request_uri,'generation':'2','sha256':h(requestraw)};inputs={**admission['cloudRequest'],'sourceRevision':rev,'caller':'fixture@example'}
        def run(args):
            if 'rev-parse' in args:return ((tree if 'HEAD^{tree}' in args else rev)+'\n').encode()
            if 'show' in args:return (root/args[-1].split(':',1)[1]).read_bytes()
            if 'builds' in args:return providerraw
            raise AssertionError('unexpected command')
        def storage(_run,_gcloud,binding):
            if binding==ref:return raw
            if binding==key:return b'fixture-public-key-boundary'
            if binding==admission['cloudRequest']:return requestraw
            raise ValueError('unexpected reference')
        return inputs,admission,request,now,run,storage
    def valid(self,inputs,a,root,now,run,storage):
        with patch.object(m,'storage',side_effect=storage):
            self.assertEqual(m.validate_selected(inputs,a,root,now,run,'gcloud','wrapper','dispatcher','control')['stage'],'probe')
    def test_fixed_request_rejects_extra_effects_and_modified_scripts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);inputs,a,request,now,run,storage=self.fixture(root)
            for mutate in (lambda x:x['steps'].append(copy.deepcopy(x['steps'][0])),lambda x:x['steps'][0]['args'].append('extra'),lambda x:x['steps'][0]['env'].append('D4_UNREVIEWED=1'),lambda x:x.update(images=['unexpected'])):
                self.valid(inputs,a,root,now,run,storage);self.assertTrue(m.validate_selected_request(request,a));changed=copy.deepcopy(request);mutate(changed)
                with self.assertRaisesRegex(ValueError,'^D4_REQUEST_RECIPE_CHANGED$'):m.validate_selected_request(changed,a)
    def test_valid_qualification_and_strict_source_and_lease(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);inputs,a,request,now,run,storage=self.fixture(root)
            cases=((lambda x:x.update(region='global'),'D4_TARGET_REFUSED'),(lambda x:x['selected'].update(sourceTree='0'*40),'D4_PRIVATE_INPUT_CHANGED'),(lambda x:x.update(noAutomaticRetry=False),'D4_EFFECT_SCOPE_REFUSED'),(lambda x:x.update(buildServiceAccount='projects/veyviz-staging/serviceAccounts/other@veyviz-staging.iam.gserviceaccount.com'),'D4_SERVICE_ACCOUNT_REFUSED'),(lambda x:x.update(completeNotAfter='2026-01-01T00:31:00Z'),'D4_LEASE_REFUSED'))
            for mutate,code in cases:
                self.valid(inputs,a,root,now,run,storage);bad=copy.deepcopy(a);mutate(bad)
                with patch.object(m,'storage',side_effect=storage),self.assertRaisesRegex(ValueError,'^'+code+'$'):m.validate_selected(inputs,bad,root,now,run,'gcloud','wrapper','dispatcher','control')
    def test_private_original_and_qualification_bytes_are_not_caller_assertions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);inputs,a,request,now,run,storage=self.fixture(root);self.valid(inputs,a,root,now,run,storage)
            raw=b'valid';ref={'uri':'gs://veyviz-staging-release-evidence/release-evidence/test/input','generation':'1','sha256':h(raw)}
            self.assertEqual(m.storage(lambda _args:raw,'gcloud',ref),raw)
            with self.assertRaisesRegex(ValueError,'^D4_PRIVATE_REF_CHANGED$'):m.storage(lambda _args:b'changed','gcloud',ref)
            self.valid(inputs,a,root,now,run,storage)
            def changed(args):return b'{"status":"SUCCESS"}' if 'builds' in args else run(args)
            with patch.object(m,'storage',side_effect=storage),self.assertRaisesRegex(ValueError,'^D4_QUALIFICATION_HASH_CHANGED$'):m.validate_selected(inputs,a,root,now,changed,'gcloud','wrapper','dispatcher','control')
            self.valid(inputs,a,root,now,run,storage);(root/'tools/deploy/count-reader-selected-runtime.cjs').write_text('tampered')
            def original(args):
                if 'show' in args and args[-1].endswith('count-reader-selected-runtime.cjs'):return b'original'
                return run(args)
            with patch.object(m,'storage',side_effect=storage),self.assertRaisesRegex(ValueError,'^D4_COMMITTED_FILE_CHANGED$'):m.validate_selected(inputs,a,root,now,original,'gcloud','wrapper','dispatcher','control')
    def test_qualification_rejects_other_service_account_logging_and_substitutions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);inputs,a,request,now,run,storage=self.fixture(root)
            original=json.loads(run(['builds']))
            cases=(lambda p:p.update(serviceAccount='projects/veyviz-staging/serviceAccounts/other@veyviz-staging.iam.gserviceaccount.com'),lambda p:p['options'].update(logging='LEGACY'),lambda p:p.update(substitutions={'_EXTRA':'value'}),lambda p:p['options'].update(automapSubstitutions=True))
            for mutate in cases:
                self.valid(inputs,a,root,now,run,storage);bad=copy.deepcopy(a);provider=copy.deepcopy(original);mutate(provider);raw=j(provider);bad['selected']['qualification']['providerSha256']=h(raw)
                def changed(args):return raw if 'builds' in args else run(args)
                with patch.object(m,'storage',side_effect=storage),self.assertRaisesRegex(ValueError,'^D4_QUALIFICATION_SCOPE_CHANGED$'):m.validate_selected(inputs,bad,root,now,changed,'gcloud','wrapper','dispatcher','control')
    def test_build_substitution_preserves_shell_variables_and_pins_service_account(self):
        key={'uri':'u','generation':'1','sha256':'a'*64};unresolved=m.qualification_step(key);resolved=m.qualification_step(key,'11111111-1111-4111-8111-111111111111')
        self.assertEqual(unresolved['args'][1].replace('$$','$'),resolved['args'][1]);self.assertIn('BUILD_ID=$BUILD_ID',unresolved['env']);self.assertIn('BUILD_ID=11111111-1111-4111-8111-111111111111',resolved['env'])
        self.assertEqual(m.effect_step('probe',key,key)['args'][1].replace('$$','$'),m.SCRIPT)
        self.assertIn('seal toolchain',resolved['args'][1]);self.assertIn('seal node',resolved['args'][1]);self.assertIn('seal python',resolved['args'][1]);self.assertIn('trap cleanup EXIT',resolved['args'][1])
    def test_all_stages_are_fixed_and_unknown_is_refused(self):
        ref={'uri':'u','generation':'1','sha256':'a'*64}
        for stage in m.STAGES:
            step=m.effect_step(stage,ref,ref);self.assertEqual(step['env'].count('D4_SELECTED_STAGE='+stage),1);self.assertEqual(step['args'][1].count('tools/deploy/count-reader-selected-runtime.cjs'),1)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);inputs,a,request,now,run,storage=self.fixture(root);self.valid(inputs,a,root,now,run,storage)
            with self.assertRaisesRegex(ValueError,'^D4_STAGE_REFUSED$'):m.effect_step('arbitrary',ref,ref)
if __name__=='__main__':unittest.main()
