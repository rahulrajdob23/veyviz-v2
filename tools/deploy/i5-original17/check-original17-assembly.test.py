"""Cloud-only regression against the retained original and q3 assembled request."""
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
        assert hashlib.sha256(candidate).hexdigest() == '06dad031d29c872a9d3b60b939200014fff173146f46a9eb5c279c13076f21a9'
        cls.candidate = json.loads(candidate)
        result = cls.run_audit(cls.candidate)
        assert result.returncode == 0, result.stderr
        assert result.stdout.strip() == 'original17-envelope-and-consumed-payloads: PASS'

    @classmethod
    def run_audit(cls, candidate):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / 'candidate.json'
            path.write_text(json.dumps(candidate), encoding='utf-8')
            return subprocess.run([sys.executable, str(cls.audit), str(cls.original), str(path)], capture_output=True, text=True, timeout=15)

    def rejected(self, candidate, reason):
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


if __name__ == '__main__':
    unittest.main(verbosity=2)
