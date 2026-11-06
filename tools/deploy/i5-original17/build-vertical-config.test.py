"""Cloud-only checks of selected qualification recipe composition; no provider calls."""
import copy
import base64
import importlib.util
import json
import os
import subprocess
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

P=Path(__file__).with_name('build-vertical-config.py')
spec=importlib.util.spec_from_file_location('i5_vertical_selected',P)
FACTORY=importlib.util.module_from_spec(spec);spec.loader.exec_module(FACTORY)

class SelectedRecipeTests(unittest.TestCase):
    def setUp(self):
        self.binding={'providerId':'a105c302-25d6-4ddc-bea8-191f598bc34b'}
        self.descriptor={'binding':'binding-pin'}
        self.plan={'requestSha256':'a'*64,'images':{'operations-ledger-service':{'providerNative':{'sha256':'15ce10aef3a90caf5fd49da5ad1516dc889233d8560d45332bdddf40c2c9a5d8'}}}}
        self.values={'binding-pin':json.dumps(self.binding).encode(),'plan-pin':json.dumps(self.plan).encode(),'scope-pin':b'{}'}
        self.admission={'imageBinding':self.descriptor,'recipe':{'imageBinding':self.descriptor,'scope':'scope-pin','qualificationPlan':'plan-pin'}}
        self.provider=json.dumps({'id':self.binding['providerId']}).encode()
        self.owner=SimpleNamespace(pinned=lambda pin:self.provider if isinstance(pin,dict) else self.values[pin],selected_image_descriptor=lambda descriptor,scope:None)
        self.request={'steps':[{'id':'unit-and-carrier-fixtures','env':[]},{'id':'complete262-native-derivation-and-request-validation'},{'id':'complete262-remove-private-inputs'},{'id':'retain-originals'},{'id':'require-complete-source-proof','args':['-ceu','true']}]}
    def build(self,admission=None):
        loader=SimpleNamespace(exec_module=lambda module:None)
        with patch.object(FACTORY.importlib.util,'spec_from_file_location',return_value=SimpleNamespace(loader=loader)),patch.object(FACTORY.importlib.util,'module_from_spec',return_value=self.owner):
            return FACTORY._attach_successor_image_proof(copy.deepcopy(self.request),admission or self.admission)
    def test_selected_stages_precede_private_removal_and_gate_final(self):
        result=self.build();ids=[s['id'] for s in result['steps']]
        selected=lambda identity:next(value.split('=',1)[1] for step in result['steps'] if step['id']==identity for value in step.get('env',[]) if value.startswith('I5_SELECTED_BINDING_B64='))
        self.assertEqual(selected('unit-and-carrier-fixtures'),selected('bind-official-successor-image'))
        self.assertEqual(json.loads(base64.b64decode(selected('unit-and-carrier-fixtures'))),self.binding)
        required=['fetch-official-successor-image','bind-official-successor-image','complete262-native-derivation-and-request-validation','selected-source-oracles','seal-selected-originals','retain-selected-originals','cleanup-selected-originals','complete262-remove-private-inputs']
        self.assertEqual([x for x in ids if x in required],required)
        source=next(s for s in result['steps'] if s['id']=='selected-source-oracles')['args'][-1]
        for value in ['I5_PHASE_PREVIEW_FIXTURE=1','I5_QUALIFIED_SUCCESSOR_AUDIT=1','I5_QUALIFIED_SUCCESSOR_RECOVERY=1','selected-assembly-negative.json','i5-phase-preview.json']:
            self.assertIn(value,source)
        final=next(s for s in result['steps'] if s['id']=='require-complete-source-proof')['args'][-1]
        for value in ['selected-source.status','selected-seal','selected-retain','selected-cleanup']:self.assertIn(value,final)
        seal=next(s for s in result['steps'] if s['id']=='seal-selected-originals')['args'][-1]
        self.assertIn('seal-runtime-originals.mjs',seal);self.assertIn('selected-carrier-fixture',seal)
        diag=['bind-official-successor-image','fetch-successor-diagnostic-key','seal-successor-diagnostics','retain-successor-diagnostics','cleanup-successor-diagnostics','complete262-native-derivation-and-request-validation']
        self.assertEqual([x for x in ids if x in diag],diag)
        for value in ['successor-diagnostic-key','successor-diagnostic-seal','successor-diagnostic-retain','successor-diagnostic-cleanup']:self.assertIn(value,final)
        with tempfile.TemporaryDirectory() as temp:
            d=Path(temp);docker=d/'docker';removed=d/'removed';docker.write_text("""#!/bin/bash
case "$1" in
 ps) if [[ "$*" == *name=* ]]; then test "$MODE" = absent || echo abcdef012345; elif test "$MODE" = owned && test ! -e "$REMOVED"; then echo abcdef012345; fi;;
 inspect) if test "$MODE" = foreign; then echo another-build; else echo "$BUILD_ID"; fi;;
 logs) echo fixture;;
 rm) printf '%s' "$3" > "$REMOVED";;
 *) exit 1;;
esac
""");docker.chmod(0o700)
            script=FACTORY._owned_mongo_cleanup_script().replace('$$','$').replace('/workspace/results/',str(d)+'/')
            env={**os.environ,'PATH':str(d)+os.pathsep+os.environ['PATH'],'BUILD_ID':'11111111-1111-4111-8111-111111111111','REMOVED':str(removed)}
            for mode,expected in [('owned','0'),('foreign','1'),('absent','0')]:
                removed.unlink(missing_ok=True);env['MODE']=mode
                result=subprocess.run(['bash','-c',script],env=env,capture_output=True,timeout=10)
                self.assertEqual(result.returncode,0);self.assertEqual((d/'cleanup.status').read_text(),expected)
                self.assertEqual(removed.exists(),mode=='owned')
                if mode=='owned':self.assertEqual(removed.read_text(),'abcdef012345')
        assembled={'source':{'connectedRepository':{'revision':'a'*40}},'serviceAccount':'fixture'};recipe={'baseline':'fixture'}
        fixture=FACTORY._fixture_admission(assembled,recipe,'b'*40);self.assertEqual(fixture['executorSourceRevision'],'b'*40);self.assertEqual(fixture['recipe'],recipe);self.assertNotEqual(fixture['source']['connectedRepository']['revision'],fixture['executorSourceRevision'])
        with self.assertRaisesRegex(ValueError,'^I5_FIXTURE_EXECUTOR_SOURCE_CHANGED$'):FACTORY._fixture_admission(assembled,recipe,'bad')
    def test_changed_descriptor_and_provider_pin_refuse_after_valid_case(self):
        self.build()
        bad=copy.deepcopy(self.admission);bad['recipe']['imageBinding']={'binding':'changed'}
        with self.assertRaisesRegex(ValueError,'^I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED$'):self.build(bad)
        self.build();self.plan['images']['operations-ledger-service']['providerNative']['sha256']='0'*64
        self.values['plan-pin']=json.dumps(self.plan).encode()
        with self.assertRaisesRegex(ValueError,'^I5_SUCCESSOR_PROVIDER_PIN_CHANGED$'):self.build()

if __name__=='__main__':
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(SelectedRecipeTests))
    raise SystemExit(0 if result.wasSuccessful() and result.testsRun==2 and not result.skipped else 1)
