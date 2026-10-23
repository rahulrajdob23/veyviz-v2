import datetime
import importlib.util
import json
import re
from pathlib import Path
import unittest
import tempfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('consumer', Path(__file__).with_name('reports-native-cloud-consumer.py'))
consumer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(consumer)

def admission():
    result = dict(rootAdmitted=True, purpose='reports-corrected-image-cloud-native-consumer', project='veyviz-staging', region='asia-south1', image=consumer.IMAGE, releaseCommit='00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9', serviceAccount='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com', leaseId='root-remote-lease', expiresAt=(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=1)).isoformat(), compiledRendererSHA256='b'*64, artifactPrefix='gs://approved-staging-test-bucket/reports-native/', artifactPrefixIsolatedFromCustomerReports=True, automaticRetry=False, sourceFiles={name:'a'*64 for name in consumer.FILES}, runnerSHA256='a'*64, wrapperSHA256='a'*64, cloudBuildConfigSHA256='a'*64)
    result.update(browserLimit=1, pdfLimit=1, listenerLimit=1, maxRunMilliseconds=60000, cleanupBudgetMilliseconds=20000, requiredHostFreeMiB=3072, uid=10001, gid=10001, realSecretBytesRead=0)
    result.update({key:True for key in ['exclusiveHostHeavy','imageAlreadyQualifiedByRoot','noRealCredentialsMounted','loopbackOnly','pdfAuthoringMarked','remoteImagePullAdmitted']})
    return result

class AdmissionTests(unittest.TestCase):
    def test_pinned_sdk_steps_select_actual_interpreter_and_preserve_consumer_argv(self):
        source = Path(__file__).with_name('reports-native-cloudbuild.yaml').read_text()
        self.assertNotIn('entrypoint: python3', source)
        for step, phase in [('admit-native-test', 'validate'), ('prepare-controlled-canaries', 'prepare'), ('retain-sanitized-receipts', 'upload')]:
            block = re.search(r'  - id: ' + step + r'\n(.*?)(?=\n  - id:|\Z)', source, re.S).group(1)
            self.assertIn('entrypoint: /bin/sh', block)
            self.assertIn("selected_python=$$(gcloud info --format='value(basic.python_location)');", block)
            self.assertIn('test -n "$$selected_python";', block)
            self.assertIn('test -x "$$selected_python";', block)
            self.assertIn('exec "$$selected_python" "$$@"', block)
            arguments = re.findall(r'^      - (?!>-)(.*)$', block, re.M)
            self.assertEqual(arguments, ['-ceu', 'sdk-observed-interpreter', 'tools/quality/reports-native-cloud-consumer.py', phase, 'reports-native-admission.json', "'${_ADMISSION_SHA256}'", "'${BUILD_ID}'", "'${PROJECT_ID}'", "'${_ARTIFACT_PREFIX}'"])
            self.assertNotIn('bundledpythonunix', block)

    @patch.object(consumer, 'digest', return_value='a'*64)
    def test_only_exact_project_image_and_effect_bounds_are_admitted(self, _digest):
        args = ('a'*64, '12345678-1234-1234-1234-123456789abc', 'veyviz-staging')
        consumer.validate(admission(), *args)
        for changes in [{'rootAdmitted':False}, {'image':consumer.IMAGE.replace('8021d3b1','55861919')}, {'browserLimit':True}, {'realSecretBytesRead':1}, {'pdfAuthoringMarked':False}, {'remoteImagePullAdmitted':False}, {'artifactPrefixIsolatedFromCustomerReports':False}, {'expiresAt':'2020-01-01T00:00:00Z'}]:
            with self.subTest(changes=changes), self.assertRaises(AssertionError): consumer.validate(dict(admission(), **changes), *args)
        with self.assertRaises(AssertionError): consumer.validate(admission(), args[0], args[1], 'wrong-project')

    @patch.object(consumer, 'digest', return_value='changed')
    def test_changed_source_refuses_without_preparation_or_subprocesses(self, _digest):
        with patch.object(consumer, 'prepare') as prepare, patch.object(consumer.subprocess, 'run') as run:
            with self.assertRaises(AssertionError): consumer.validate(admission(), 'a'*64, '12345678-1234-1234-1234-123456789abc', 'veyviz-staging')
            prepare.assert_not_called(); run.assert_not_called()

    def test_failed_or_blocked_native_results_are_uploaded_before_nonzero_verdict(self):
        for failed, cleanup_qualified, expected_exit in [(True, True, 1), (False, True, 2), (False, False, 1)]:
            with self.subTest(failed=failed, cleanup=cleanup_qualified), tempfile.TemporaryDirectory() as directory:
                out = Path(directory); output = out / 'output'; output.mkdir()
                observer = {'image': consumer.IMAGE, 'status': 'failed' if failed else 'observed', 'assessment': {'status': 'failed' if failed else 'blocked', 'nativeContainmentAccepted': False}}
                for name, value in {'render-observer.attempt.json': {}, 'render-observer.actual.json': observer, 'remote-wrapper.actual.json': {'nativeExitCode':1 if failed else 2}, 'remote-cleanup.actual.json': {'ownedContainerAbsent':True, 'nativeFinallyCleanupQualified':cleanup_qualified}}.items():
                    (output / name).write_text(json.dumps(value))
                events = []
                def uploaded(args, **kwargs):
                    self.assertIn(str(output / 'render-observer.actual.json'), args)
                    self.assertIn(str(output / 'render-observer.attempt.json'), args)
                    self.assertIn(str(output / 'remote-cleanup.actual.json'), args)
                    self.assertIn(str(output / 'publisher.actual.json'), args)
                    self.assertIn('--if-generation-match=0', args)
                    self.assertEqual(kwargs['timeout'], 60)
                    self.assertEqual(json.loads((output / 'publisher.actual.json').read_text())['exitCode'], expected_exit)
                    events.append('uploaded')
                with patch.object(consumer, 'OUT', out), patch.object(consumer.subprocess, 'run', side_effect=uploaded):
                    result = consumer.publish(admission(), '12345678-1234-1234-1234-123456789abc')
                events.append('verdict')
                self.assertEqual(events, ['uploaded', 'verdict'])
                self.assertEqual(result['exitCode'], expected_exit)
                self.assertFalse(result['nativeContainmentAccepted'])

    def test_missing_actual_and_oversized_receipts_are_retained_as_failure_without_uploading_unsafe_files(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory); output = out / 'output'; output.mkdir()
            oversized = output / 'native.stderr.log'; oversized.write_bytes(b'x' * (2*1024*1024 + 1))
            with patch.object(consumer, 'OUT', out), patch.object(consumer.subprocess, 'run') as upload:
                result = consumer.publish(admission(), '12345678-1234-1234-1234-123456789abc')
            self.assertNotIn(str(oversized), upload.call_args.args[0])
            self.assertIn(str(output / 'publisher.actual.json'), upload.call_args.args[0])
            self.assertEqual(result['exitCode'], 1)
            self.assertTrue(any('Missing required receipt' in issue for issue in result['issues']))

if __name__ == '__main__': unittest.main()
