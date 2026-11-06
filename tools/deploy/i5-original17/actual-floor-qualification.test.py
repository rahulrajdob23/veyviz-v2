"""Cloud-only real assembler/request-validator checks using pinned actual inputs."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ASSEMBLER = load('actual_floor_assembler', Path(__file__).with_name('assemble-original17-ledger.py'))
CONTROL = load('actual_floor_control', ROOT / 'tools/deploy/mobile-csa-bridge-control.py')
ACTUAL261 = load('actual_floor_capture', Path(__file__).with_name('actual261.py'))


class ActualFloorRequestTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path('/workspace/inputs/actual-floor')
        cls.admission = json.loads((cls.folder / 'request-admission.json').read_bytes())
        recipe = cls.admission['recipe']
        cls.baseline = json.loads(CONTROL.fresh_bytes(recipe['baseline']))
        cls.scope = CONTROL.fresh_bytes(recipe['scope'])
        cls.original = CONTROL.fresh_bytes(recipe['originalRequest'])
        if cls.baseline['baselineRevision'] != 261:
            raise ValueError('I5_ACTUAL_FLOOR_BASELINE261_REQUIRED')
        cls.capture_raw = Path('/workspace/inputs/actual261.capture.json').read_bytes()
        cls.capture_provider = json.loads(Path('/workspace/inputs/actual261.provider.json').read_bytes())
        cls.capture_binding = ACTUAL261.validate(cls.baseline, cls.capture_raw, cls.capture_provider)
        Path('/workspace/results/actual261-binding.json').write_text(json.dumps(cls.capture_binding) + '\n')
        cls.request = ASSEMBLER.assemble(cls.baseline, cls.scope, cls.original)
        raw = (json.dumps(cls.request, indent=2) + '\n').encode()
        if hashlib.sha256(raw).hexdigest() != os.environ['I5_ACTUAL_REQUEST_SHA']:
            raise ValueError('I5_ACTUAL_FLOOR_REQUEST_HASH_CHANGED')

    def refused(self, request):
        with self.assertRaisesRegex(ValueError, '^I5_ORIGINAL17_REQUEST_BODY_CHANGED$'):
            CONTROL.validate_i5_original17_request(request, self.admission, ROOT)

    def test_actual261_request_uses_real_assembler_and_validator(self):
        CONTROL.validate_i5_original17_request(self.request, self.admission, ROOT)

    def test_independently_assembled259_request_refuses_same_actual261_recipe(self):
        CONTROL.validate_i5_original17_request(self.request, self.admission, ROOT)
        representative = json.loads(Path('/workspace/results/baseline-fixture.json').read_bytes())
        self.assertEqual(representative['baselineRevision'], 259)
        request = ASSEMBLER.assemble(representative, Path('/workspace/results/scope.json').read_bytes(), self.original)
        self.refused(request)

    def test_changed_actual_nonce_is_specifically_refused(self):
        CONTROL.validate_i5_original17_request(self.request, self.admission, ROOT)
        request = copy.deepcopy(self.request)
        nonce = request['substitutions']['_I1_RESERVATION_NONCE']
        request['substitutions']['_I1_RESERVATION_NONCE'] = ('b' if nonce[0] != 'b' else 'a') + nonce[1:]
        self.refused(request)
        with self.assertRaisesRegex(ValueError, '^I5_ACTUAL261_CAPTURE_PROOF_BYTES_CHANGED$'):
            ACTUAL261.validate(self.baseline, self.capture_raw + b' ', self.capture_provider)

    def test_changed_actual_hooks_hash_is_specifically_refused(self):
        CONTROL.validate_i5_original17_request(self.request, self.admission, ROOT)
        request = copy.deepcopy(self.request)
        entries = request['steps'][0]['env']
        found = [i for i, value in enumerate(entries) if value.startswith('BASELINE_HOOKS_SHA256=')]
        self.assertEqual(len(found), 1)
        entries[found[0]] = 'BASELINE_HOOKS_SHA256=' + '0' * 64
        self.refused(request)
        baseline = copy.deepcopy(self.baseline); baseline['hooksSha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, '^I5_ACTUAL261_RETAINED_BASELINE_CHANGED$'):
            ACTUAL261.validate(baseline, self.capture_raw, self.capture_provider)

    def test_changed_actual_carrier_source_is_specifically_refused(self):
        CONTROL.validate_i5_original17_request(self.request, self.admission, ROOT)
        request = copy.deepcopy(self.request)
        revision = request['source']['connectedRepository']['revision']
        request['source']['connectedRepository']['revision'] = ('b' if revision[0] != 'b' else 'a') + revision[1:]
        self.refused(request)
        provider = copy.deepcopy(self.capture_provider)
        provider['source']['connectedRepository']['revision'] = '0' * 40
        with self.assertRaisesRegex(ValueError, '^I5_ACTUAL261_CAPTURE_PROVIDER_CHANGED$'):
            ACTUAL261.validate(self.baseline, self.capture_raw, provider)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(ActualFloorRequestTests))
    passed = result.wasSuccessful() and result.testsRun == 5 and not result.skipped
    Path('/workspace/results/actual-floor-summary.json').write_text(json.dumps({
        'passed': passed, 'testsRun': result.testsRun, 'expectedTests': 5,
        'failedCaseIds': [test.id().split('.')[-1] for test, _ in result.failures + result.errors],
        'skipped': len(result.skipped), 'stage': 'REAL_REQUEST_VALIDATOR',
    }) + '\n')
    if not passed:
        raise SystemExit(1)
    Path('/workspace/results/actual-floor-validation.json').write_text(json.dumps({
        'kind': 'i5-actual261-request-validation-v1', 'passed': True, 'caseCount': 5,
        'realAssembler': True, 'realRequestValidator': True, 'fullSubmitInvoked': False,
        'baselineRevision': 261, 'requestSha256': os.environ['I5_ACTUAL_REQUEST_SHA'],
        'negativeRefusal': 'I5_ORIGINAL17_REQUEST_BODY_CHANGED', 'runtimeWrites': 0,
    }) + '\n')
