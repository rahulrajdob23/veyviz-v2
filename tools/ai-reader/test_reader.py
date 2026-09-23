import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import Mock

from reader import Reader, Media, Hub


class ReaderTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.hub, self.media = Mock(), Mock()
        self.media.ready.return_value = True
        self.hub.request.return_value = self.session(1300)
        self.reader = Reader(self.hub, self.media, 'box', 'cam', lambda: self.now, lambda: self.now)

    def session(self, expires):
        return {'sessionId': 'session', 'expiresAt': expires, 'admission': {'readUrl': 'rtsp://private/hd_ai'}}

    def test_renewal_does_not_restart_media(self):
        self.reader.tick()
        self.now = 1061
        self.hub.request.return_value = self.session(1361)
        self.reader.tick()
        self.assertEqual(self.media.start.call_count, 1)
        self.assertEqual(self.reader.deadline, 1361)
        self.assertEqual(self.hub.request.call_args.args[0], 'PATCH')

    def test_outage_does_not_extend_authorization(self):
        self.reader.tick()
        self.hub.request.side_effect = OSError('offline')
        self.now = 1061
        self.reader.tick()
        self.assertEqual(self.reader.deadline, 1300)
        self.now = 1300
        with self.assertRaisesRegex(RuntimeError, 'expired'):
            self.reader.tick()
        self.media.stop.assert_called_once()
        self.assertIsNone(self.reader.session)

    def test_real_upstream_failure_gets_fresh_admission(self):
        self.reader.tick()
        self.media.ready.return_value = False
        self.now = 1011
        self.hub.request.return_value = self.session(1311)
        self.reader.tick()
        self.assertEqual(self.media.start.call_count, 2)
        methods = [call.args[0] for call in self.hub.request.call_args_list]
        self.assertEqual(methods, ['POST', 'DELETE', 'POST'])

    def test_explicit_revocation_stops_media_immediately(self):
        self.reader.tick()
        self.now = 1061
        self.hub.request.side_effect = urllib.error.HTTPError('https://ingest', 403, 'denied', {}, None)
        with self.assertRaisesRegex(RuntimeError, 'withdrawn'):
            self.reader.tick()
        self.media.stop.assert_called_once()
        self.assertIsNone(self.reader.session)

    def test_rejects_untrusted_transport_and_persists_local_credentials(self):
        with self.assertRaises(ValueError):
            Hub('http://ingest', '.')
        with tempfile.TemporaryDirectory() as directory:
            first, second = Media(directory), Media(directory)
            self.assertEqual(first.credentials, second.credentials)
            self.assertGreater(len(first.credentials['password']), 32)
            self.assertTrue((Path(directory) / 'local-credentials.json').exists())


if __name__ == '__main__':
    unittest.main()
