import tempfile
import unittest
import http.client
import json
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from controlled_receiver import AdmissionStore, dispatch_identity, handler, CALLBACK

class ControlledAdmission(unittest.TestCase):
    def payload(self):
        return {'tenantId': 'tenant-a', 'searchId': 'search-a', 'taskId': 'task-a', 'callbackUrl': CALLBACK,
                'person': {'personId': 'person-a', 'faceUrl': 'https://private.example/face?Signature=secret'},
                'source': {'type': 'recording', 'recordingId': 'recording-a', 'cameraId': 'camera-a',
                           'url': 'https://private.example/source?Signature=secret',
                           'recordingInterval': {'from': '2026-10-15T00:00:00Z', 'to': '2026-10-15T00:00:10Z', 'basis': 'recordings_owner'}}}

    def test_same_dispatch_is_durable_and_conflict_refused_without_signed_url_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / 'jobs.sqlite3')
            identity = dispatch_identity(self.payload(), 'tenant-a')
            first = AdmissionStore(path).admit(identity)
            duplicate = AdmissionStore(path).admit(identity)
            self.assertEqual(first[0], duplicate[0])
            self.assertFalse(first[1])
            self.assertTrue(duplicate[1])
            with self.assertRaises(ValueError):
                changed = self.payload()
                changed['person']['personId'] = 'other-person'
                AdmissionStore(path).admit(dispatch_identity(changed, 'tenant-a'))
            for patch in [{'requestId': 'changed-request'}, {'person': {**self.payload()['person'], 'similarityThreshold': 0.8}}]:
                with self.assertRaises(ValueError):
                    AdmissionStore(path).admit(dispatch_identity({**self.payload(), **patch}, 'tenant-a'))
            records = AdmissionStore(path).read('tenant-a', 'search-a')
            self.assertEqual(len(records), 1)
            self.assertNotIn('Signature', str(records))
            self.assertEqual(AdmissionStore(path).read('tenant-b', 'search-a'), [])

    def test_real_recording_tenant_and_callback_bindings_are_required(self):
        for patch in [{'tenantId': 'tenant-b'}, {'callbackUrl': 'https://unapproved.example/callback'},
                      {'source': {'type': 'approvedUrl', 'url': 'https://public.example'}}, {'person': {'personId': ''}}]:
            with self.assertRaises(ValueError):
                dispatch_identity({**self.payload(), **patch}, 'tenant-a')

    def test_authenticated_http_admission_and_private_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            store = AdmissionStore(str(Path(directory) / 'jobs.sqlite3'))
            server = ThreadingHTTPServer(('127.0.0.1', 0), handler(store, 'inert-unit-bearer', 'tenant-a'))
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                connection = http.client.HTTPConnection(*server.server_address)
                connection.request('POST', '/api/forensics/searches', json.dumps(self.payload()), {'Content-Type': 'application/json'})
                denied = connection.getresponse()
                self.assertEqual(denied.status, 401)
                denied.read()
                headers = {'Content-Type': 'application/json', 'Authorization': 'Bearer inert-unit-bearer', 'x-veyviz-tenant-id': 'tenant-a'}
                connection.request('POST', '/api/forensics/searches', json.dumps(self.payload()), headers)
                accepted = connection.getresponse()
                self.assertEqual(accepted.status, 202)
                self.assertTrue(json.loads(accepted.read())['job_id'].startswith('hub-mock-'))
                connection.request('GET', '/jobs?searchId=search-a', headers={'Authorization': 'Bearer inert-unit-bearer'})
                records = connection.getresponse()
                self.assertEqual(records.status, 200)
                body = records.read().decode()
                self.assertNotIn('Signature', body)
                self.assertNotIn('secret', body)
                connection.close()
            finally:
                server.shutdown()
                server.server_close()
                thread.join()

if __name__ == '__main__':
    unittest.main()
