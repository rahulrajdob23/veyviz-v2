"""Synthetic JSON checks only; never starts a server or submits a Cloud request."""
import base64
import copy
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('qualification_request', Path(__file__).with_name('validate-qualification-request.py'))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def fixture():
    payload = {name: base64.b64encode(b'{}' if name == 'selection.json' else b'# controlled fixture').decode() for name in guard.PAYLOAD}
    data = base64.b64encode(json.dumps(payload).encode()).decode()
    steps = [{'id': name, 'args': ['-ceu', 'true'], 'env': ['BUILD_ID=$BUILD_ID'], 'volumes': [guard.PRIVATE.copy()]} for name in guard.ORDER]
    next(step for step in steps if step['id'] == 'prepare')['args'] = ['-e', 'materialize', data]
    next(step for step in steps if step['id'] == 'seal-before-driver-cleanup')['args'] = ['-ceu', 'echo $$BUILD_ID >/run/veyviz-private/result']
    return {'steps': steps}


class RequestChecks(unittest.TestCase):
    def test_valid_and_identical_submitted_bytes(self):
        raw = json.dumps(fixture()).encode()
        sent = []
        self.assertEqual(guard.checked_submit(raw, lambda value: sent.append(value)), None)
        self.assertIs(sent[0], raw)

    def test_binding_and_order_failures_never_submit(self):
        changes = [
            lambda q: q['steps'][7].update(env=[]),
            lambda q: q['steps'][7].update(volumes=[]),
            lambda q: q['steps'][9].update(waitFor=['-']),
            lambda q: q['steps'][14].update(waitFor=['seal-predicate-private']),
            lambda q: q['steps'].append(copy.deepcopy(q['steps'][0])),
            lambda q: q['steps'][7]['env'].append('BUILD_ID=other'),
            lambda q: q['steps'][1]['args'].__setitem__(2, 'not-base64'),
        ]
        for change in changes:
            q = fixture()
            change(q)
            sent = []
            with self.assertRaises(guard.RequestError):
                guard.checked_submit(json.dumps(q).encode(), lambda raw: sent.append(raw))
            self.assertEqual(sent, [])

    def test_embedded_payload_binding_and_unmapped_payload(self):
        for unknown in [False, True]:
            q = fixture()
            encoded = json.loads(base64.b64decode(q['steps'][1]['args'][2]))
            if unknown:
                encoded['unreviewed.cjs'] = base64.b64encode(b'process.env.BUILD_ID').decode()
            else:
                encoded['per-file-driver.cjs'] = base64.b64encode(b'process.env.BUILD_ID').decode()
                q['steps'][5]['env'] = []
            q['steps'][1]['args'][2] = base64.b64encode(json.dumps(encoded).encode()).decode()
            with self.assertRaises(guard.RequestError):
                guard.validate_request_bytes(json.dumps(q).encode())

    def test_duplicate_json_keys_refuse_without_echoing_values(self):
        with self.assertRaisesRegex(guard.RequestError, '^duplicate_json_key$'):
            guard.validate_request_bytes(b'{"SENTINEL_PRIVATE_VALUE":1,"SENTINEL_PRIVATE_VALUE":2}')


if __name__ == '__main__':
    unittest.main()
