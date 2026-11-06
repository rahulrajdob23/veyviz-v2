"""Cloud-only checks of selected qualification recipe composition; no provider calls."""
import copy
import importlib.util
import json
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
        self.request={'steps':[{'id':'complete262-native-derivation-and-request-validation'},{'id':'complete262-remove-private-inputs'},{'id':'retain-originals'},{'id':'require-complete-source-proof','args':['-ceu','true']}]}
    def build(self,admission=None):
        loader=SimpleNamespace(exec_module=lambda module:None)
        with patch.object(FACTORY.importlib.util,'spec_from_file_location',return_value=SimpleNamespace(loader=loader)),patch.object(FACTORY.importlib.util,'module_from_spec',return_value=self.owner):
            return FACTORY._attach_successor_image_proof(copy.deepcopy(self.request),admission or self.admission)
    def test_selected_stages_precede_private_removal_and_gate_final(self):
        result=self.build();ids=[s['id'] for s in result['steps']]
        required=['fetch-official-successor-image','bind-official-successor-image','complete262-native-derivation-and-request-validation','selected-source-oracles','seal-selected-originals','retain-selected-originals','cleanup-selected-originals','complete262-remove-private-inputs']
        self.assertEqual([x for x in ids if x in required],required)
        source=next(s for s in result['steps'] if s['id']=='selected-source-oracles')['args'][-1]
        for value in ['I5_PHASE_PREVIEW_FIXTURE=1','I5_QUALIFIED_SUCCESSOR_AUDIT=1','I5_QUALIFIED_SUCCESSOR_RECOVERY=1','selected-assembly-negative.json','i5-phase-preview.json']:
            self.assertIn(value,source)
        final=next(s for s in result['steps'] if s['id']=='require-complete-source-proof')['args'][-1]
        for value in ['selected-source.status','selected-seal','selected-retain','selected-cleanup']:self.assertIn(value,final)
        seal=next(s for s in result['steps'] if s['id']=='seal-selected-originals')['args'][-1]
        self.assertIn('seal-runtime-originals.mjs',seal);self.assertIn('selected-carrier-fixture',seal)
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
