"""Cloud-only regression against the retained original and canonically pinned assembled fixture."""
import base64
import re
import copy
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest


class Original17AssemblyAuditTests(unittest.TestCase):
    required_steps = (2, 4, 7, 11, 13)
    audit = pathlib.Path(__file__).with_name('check-original17-assembly.py')

    @classmethod
    def setUpClass(cls):
        cls.original = pathlib.Path(os.environ['I5_ORIGINAL17_REQUEST'])
        candidate = pathlib.Path(os.environ['I5_ASSEMBLED_REQUEST']).read_bytes()
        assert hashlib.sha256(cls.original.read_bytes()).hexdigest() == '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3'
        expected=os.environ['I5_REQUEST_SHA'];assert re.fullmatch('[a-f0-9]{64}',expected)
        assert hashlib.sha256(candidate).hexdigest() == expected
        cls.candidate = json.loads(candidate)
        result = cls.run_audit(cls.candidate)
        assert result.returncode == 0, result.stderr
        assert result.stdout.strip() == 'original17-envelope-and-consumed-payloads: PASS'

    @classmethod
    def run_audit(cls, candidate):
        build=os.environ['BUILD_ID'];assert re.fullmatch('[a-f0-9-]{36}',build)
        root=pathlib.Path('/run/veyviz-private')/('capture-proof-'+build);assert root.is_dir() and not root.is_symlink()
        with tempfile.TemporaryDirectory(prefix='assembly-negative-',dir=root) as directory:
            path = pathlib.Path(directory) / 'candidate.json'
            path.write_text(json.dumps(candidate), encoding='utf-8')
            return subprocess.run([sys.executable, str(cls.audit), str(cls.original), str(path)], capture_output=True, text=True, timeout=15)

    def rejected(self, candidate, reason):
        self.assertEqual(self.run_audit(self.candidate).returncode,0,'I5_ASSEMBLY_VALID_BASELINE_REFUSED')
        result = self.run_audit(candidate)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('original17-envelope-and-consumed-payloads: PASS', result.stdout)
        # Traceback source lines can contain other assertion labels on the same line.
        self.assertEqual(result.stderr.rstrip().splitlines()[-1], 'AssertionError: ' + str(reason))

    def test_actual_retained_candidate_passes(self):
        self.assertEqual(self.run_audit(self.candidate).returncode, 0)

    def test_missing_node_path_refuses_each_required_step(self):
        for index in self.required_steps:
            with self.subTest(index=index):
                candidate = copy.deepcopy(self.candidate)
                candidate['steps'][index]['env'] = [v for v in candidate['steps'][index]['env'] if not v.startswith('NODE_PATH=')]
                self.rejected(candidate, (index, 'I5_NODE_PATH_REQUIRED'))

    def test_wrong_node_path_refuses_each_required_step(self):
        for index in self.required_steps:
            for value in ('', '/workspace/other', '/workspace/node_modules:/tmp', '/workspace/node_modules/'):
                with self.subTest(index=index, value=value):
                    candidate = copy.deepcopy(self.candidate)
                    candidate['steps'][index]['env'] = [('NODE_PATH=' + value) if v.startswith('NODE_PATH=') else v for v in candidate['steps'][index]['env']]
                    self.rejected(candidate, (index, 'I5_NODE_PATH_VALUE_CHANGED'))

    def test_node_path_refuses_every_other_step(self):
        for index in set(range(17)) - set(self.required_steps):
            with self.subTest(index=index):
                candidate = copy.deepcopy(self.candidate)
                candidate['steps'][index].setdefault('env', []).append('NODE_PATH=/workspace/node_modules')
                self.rejected(candidate, (index, 'I5_NODE_PATH_UNEXPECTED_STEP'))

    def test_duplicate_and_unrelated_environment_remain_rejected(self):
        for index in self.required_steps:
            for entry in ('NODE_PATH=/workspace/node_modules', 'UNREVIEWED_ENV=1'):
                with self.subTest(index=index, entry=entry):
                    candidate = copy.deepcopy(self.candidate)
                    candidate['steps'][index]['env'].append(entry)
                    reason = ('I5_DUPLICATE_ENV', 'NODE_PATH') if entry.startswith('NODE_PATH=') else (index, 'unexpected env')
                    self.rejected(candidate, reason)
        original = json.loads(self.original.read_bytes())
        unchanged = next(v for v in original['steps'][1]['env'] if v in self.candidate['steps'][1]['env'])
        for replacement in (None, unchanged.split('=', 1)[0] + '=changed'):
            candidate = copy.deepcopy(self.candidate)
            candidate['steps'][1]['env'] = [replacement if v == unchanged else v for v in candidate['steps'][1]['env'] if v != unchanged or replacement is not None]
            self.rejected(candidate, (1, 'removed env' if replacement is None else 'unchanged env modified'))

    def test_original_top_level_envelope_remains_pinned(self):
        for key in ('source', 'serviceAccount', 'options', 'timeout', 'tags'):
            with self.subTest(key=key):
                candidate = copy.deepcopy(self.candidate)
                candidate[key] = 'changed'
                self.rejected(candidate, key)
        candidate = copy.deepcopy(self.candidate)
        candidate['substitutions']['_UNREVIEWED'] = 'changed'
        self.rejected(candidate, 'I5_SUBSTITUTIONS_CHANGED')

    def test_original_step_metadata_and_commands_remain_pinned(self):
        for key in ('name', 'entrypoint', 'id', 'waitFor', 'allowFailure'):
            with self.subTest(key=key):
                candidate = copy.deepcopy(self.candidate)
                candidate['steps'][2][key] = 'changed'
                self.rejected(candidate, (2, 'wrapper metadata' if key in self.candidate['steps'][2] else 'step keys'))
        candidate = copy.deepcopy(self.candidate)
        candidate['steps'][2]['args'].append('changed')
        self.rejected(candidate, (2, 'I5_ARGS_CHANGED'))

    def test_runtime_owner_and_scope_payload_hash_joins_remain_required(self):
        for index, key in ((7, 'RUNTIME_VERIFY_SHA256'), (11, 'RUNTIME_VERIFY_SHA256'), (13, 'RUNTIME_VERIFY_SHA256'), (5, 'I5_OWNER_READ_SHA256'), (9, 'I5_OWNER_READ_SHA256'), (12, 'I5_OWNER_READ_SHA256'), (2, 'LEDGER_SCOPE_SHA256'), (7, 'LEDGER_SCOPE_SHA256'), (11, 'LEDGER_SCOPE_SHA256'), (13, 'LEDGER_SCOPE_SHA256')):
            with self.subTest(index=index, key=key):
                candidate = copy.deepcopy(self.candidate)
                candidate['steps'][index]['env'] = [(key + '=' + '0' * 64) if v.startswith(key + '=') else v for v in candidate['steps'][index]['env']]
                reason = {'RUNTIME_VERIFY_SHA256': 'I5_RUNTIME_PAYLOAD_HASH_CHANGED', 'I5_OWNER_READ_SHA256': 'I5_OWNER_PAYLOAD_HASH_CHANGED', 'LEDGER_SCOPE_SHA256': 'I5_SCOPE_PAYLOAD_HASH_CHANGED'}[key]
                self.rejected(candidate, (index, reason))

    def drain_negative(self, edit, reason):
        candidate=copy.deepcopy(self.candidate);env=dict(v.split('=',1) for v in candidate['steps'][0]['env']);edit(env);candidate['steps'][0]['env']=[k+'='+v for k,v in env.items()];self.rejected(candidate,reason)

    def test_missing_drain_binding_is_refused(self):
        self.drain_negative(lambda e:e.pop('I5_LEDGER_DRAIN_SHA256'),'I5_LEDGER_DRAIN_BINDING_REQUIRED')

    def test_malformed_drain_base64_is_refused(self):
        self.drain_negative(lambda e:e.update(I5_LEDGER_DRAIN_B64='!'),'I5_LEDGER_DRAIN_ENCODING_CHANGED')

    def test_noncanonical_drain_base64_is_refused(self):
        self.drain_negative(lambda e:e.update(I5_LEDGER_DRAIN_B64=e['I5_LEDGER_DRAIN_B64']+'='),'I5_LEDGER_DRAIN_ENCODING_CHANGED')

    def test_wrong_drain_hash_is_refused(self):
        self.drain_negative(lambda e:e.update(I5_LEDGER_DRAIN_SHA256='0'*64),'I5_LEDGER_DRAIN_PAYLOAD_HASH_CHANGED')

    def test_altered_drain_payload_is_refused(self):
        def edit(e):
            raw=bytearray(base64.b64decode(e['I5_LEDGER_DRAIN_B64'],validate=True));raw[0]^=1;e['I5_LEDGER_DRAIN_B64']=base64.b64encode(raw).decode()
        self.drain_negative(edit,'I5_LEDGER_DRAIN_PAYLOAD_HASH_CHANGED')

    def test_rehashed_altered_drain_payload_is_refused(self):
        def edit(e):
            raw=bytearray(base64.b64decode(e['I5_LEDGER_DRAIN_B64'],validate=True));raw[0]^=1;e['I5_LEDGER_DRAIN_B64']=base64.b64encode(raw).decode();e['I5_LEDGER_DRAIN_SHA256']=hashlib.sha256(raw).hexdigest()
        self.drain_negative(edit,'I5_LEDGER_DRAIN_SOURCE_CHANGED')


class SuccessorAssemblyAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        Original17AssemblyAuditTests.setUpClass()
        cls.base = Original17AssemblyAuditTests.candidate
        env = dict(x.split('=', 1) for x in cls.base['steps'][0]['env'])
        assert env.get('I5_SUCCESSOR_MODE') == 'qualified_successor', 'I5_SUCCESSOR_FIXTURE_REQUIRED'

    def reject(self, index, key, replacement, reason):
        self.assertEqual(Original17AssemblyAuditTests.run_audit(self.base).returncode, 0, 'I5_SUCCESSOR_VALID_BASELINE_REFUSED')
        candidate = copy.deepcopy(self.base)
        entries = candidate['steps'][index]['env']
        assert sum(x.startswith(key + '=') for x in entries) == 1
        candidate['steps'][index]['env'] = [key + '=' + replacement if x.startswith(key + '=') else x for x in entries]
        result = Original17AssemblyAuditTests.run_audit(candidate)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr.rstrip().splitlines()[-1], 'AssertionError: ' + reason)

    def test_selected_request_generation_refused(self):
        self.reject(0, 'I5_SUCCESSOR_REQUEST_GENERATION', '1', 'I5_SUCCESSOR_REQUEST_CHANGED')

    def test_selected_mode_refused(self):
        self.reject(0, 'I5_SUCCESSOR_MODE', 'legacy_archived', 'I5_SUCCESSOR_MODE_CHANGED')

    def test_selected_helper_hash_refused(self):
        self.reject(2, 'I5_IMAGE_BINDING_HELPER_SHA256', '0' * 64, 'I5_SUCCESSOR_HELPER_CHANGED')


if __name__ == '__main__':
    successor=os.environ.get('I5_QUALIFIED_SUCCESSOR_AUDIT')=='1'
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(Original17AssemblyAuditTests)
    if successor: suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(SuccessorAssemblyAuditTests))
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    ok=result.wasSuccessful() and result.testsRun==(17 if successor else 14) and not result.skipped
    pathlib.Path('/workspace/results/assembly-negative.json').write_text(json.dumps({'kind':'i5-original17-assembly-negative-source-v1','testsRun':result.testsRun,'passed':ok,'skipped':len(result.skipped),'validBaselineBeforeEveryNegative':True,'sourceFixtureOnly':True,'runtimeAcceptance':False})+'\n')
    sys.exit(0 if ok else 1)

