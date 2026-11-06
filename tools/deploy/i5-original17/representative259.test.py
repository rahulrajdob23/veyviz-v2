"""Cloud-only positive and refusal checks against the authentic retained set."""
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('i5_representative259_test', Path(__file__).with_name('representative259.py'))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class Representative259Tests(unittest.TestCase):
    def setUp(self):
        self.directory = Path('/workspace/results/projected259')
        self.provider = json.loads(Path('/workspace/inputs/representative259.provider.json').read_bytes())

    def test_authentic_generation_bound_set_has_explicit_projection_semantics(self):
        result = fixture.validate(self.directory, self.provider)
        self.assertFalse(result['byteOriginal'])
        self.assertFalse(result['runtimeComparison'])
        self.assertEqual(len(result['members']), 6)

    def test_changed_member_bytes_are_specifically_refused(self):
        fixture.validate(self.directory, self.provider)
        with tempfile.TemporaryDirectory(prefix='i5-representative259-', dir='/run/veyviz-private') as folder:
            target = Path(folder) / 'fixture'
            shutil.copytree(self.directory, target)
            path = target / 'manifest.before.yaml'
            raw = path.read_bytes()
            path.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
            with self.assertRaisesRegex(ValueError, '^I5_REPRESENTATIVE259_MEMBER_BYTES_CHANGED$'):
                fixture.validate(target, self.provider)

    def test_changed_historical_producer_source_is_specifically_refused(self):
        fixture.validate(self.directory, self.provider)
        provider = copy.deepcopy(self.provider)
        provider['source']['connectedRepository']['revision'] = '0' * 40
        with self.assertRaisesRegex(ValueError, '^I5_REPRESENTATIVE259_PROVIDER_CHANGED$'):
            fixture.validate(self.directory, provider)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Representative259Tests))
    if not result.wasSuccessful() or result.testsRun != 3 or result.skipped:
        raise SystemExit(1)
