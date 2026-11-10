"""Controller file checks only; no application imports or services."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

spec = importlib.util.spec_from_file_location('controller_state', Path(__file__).with_name('controller-state.py'))
state = importlib.util.module_from_spec(spec)
spec.loader.exec_module(state)


class StateChecks(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / 'state.json'
        self.original = b'{"original":true}\n'
        self.path.write_bytes(self.original)
        self.digest = hashlib.sha256(self.original).hexdigest()

    def test_unicode_and_exact_backup(self):
        receipt = state.replace_json(self.path, self.digest, {'label': 'മലയാളം → ✓'})
        self.assertEqual(json.loads(self.path.read_bytes()), {'label': 'മലയാളം → ✓'})
        self.assertEqual(Path(receipt['backup']).read_bytes(), self.original)

    def test_encode_failure_preserves_original_without_value_diagnostics(self):
        for value in ({'x': object()}, {'x': '\ud800'}, {'x': float('nan')}):
            output = io.StringIO()
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
                with self.assertRaisesRegex(state.StateWriteError, '^encode_failed$'):
                    state.replace_json(self.path, self.digest, value)
            self.assertEqual(self.path.read_bytes(), self.original)
            self.assertEqual(output.getvalue(), '')

    def test_stale_preimage_and_existing_lock_refuse(self):
        with self.assertRaisesRegex(state.StateWriteError, 'preimage_changed'):
            state.replace_json(self.path, '0' * 64, {})
        lock = self.path.with_name('.state.json.writer.lock')
        lock.write_bytes(b'other-owner')
        with self.assertRaisesRegex(state.StateWriteError, 'lock_failed'):
            state.replace_json(self.path, self.digest, {})
        self.assertEqual(lock.read_bytes(), b'other-owner')
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_two_cooperating_writers_have_one_winner(self):
        def write(index):
            try:
                state.replace_json(self.path, self.digest, {'writer': index})
                return True
            except state.StateWriteError:
                return False
        with ThreadPoolExecutor(max_workers=2) as executor:
            self.assertEqual(sum(executor.map(write, [1, 2])), 1)

    def test_replace_failure_preserves_original_and_backup(self):
        with patch.object(state.os, 'replace', side_effect=OSError('SENTINEL_PRIVATE_VALUE')):
            with self.assertRaisesRegex(state.StateWriteError, '^replace_failed$') as caught:
                state.replace_json(self.path, self.digest, {})
        self.assertNotIn('SENTINEL_PRIVATE_VALUE', str(caught.exception))
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertEqual(next(self.path.parent.glob('*.bak')).read_bytes(), self.original)

    def test_temporary_readback_mismatch_never_replaces(self):
        original_read = Path.read_bytes
        def changed(path):
            return b'corrupt' if path.suffix == '.tmp' else original_read(path)
        with patch.object(Path, 'read_bytes', changed):
            with self.assertRaisesRegex(state.StateWriteError, 'temporary_mismatch'):
                state.replace_json(self.path, self.digest, {})
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_conflicting_backup_refuses(self):
        backup = self.path.with_name(self.path.name + '.' + self.digest + '.bak')
        backup.write_bytes(b'wrong')
        with self.assertRaisesRegex(state.StateWriteError, 'backup_mismatch'):
            state.replace_json(self.path, self.digest, {})
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_post_replace_readback_failure_is_reported_with_recovery_bytes(self):
        original_replace = state.os.replace
        def replace_then_damage(source, target):
            original_replace(source, target)
            Path(target).write_bytes(b'unexpected')
        with patch.object(state.os, 'replace', replace_then_damage):
            with self.assertRaisesRegex(state.StateWriteError, 'readback_mismatch'):
                state.replace_json(self.path, self.digest, {})
        self.assertEqual(next(self.path.parent.glob('*.bak')).read_bytes(), self.original)


if __name__ == '__main__':
    unittest.main()
