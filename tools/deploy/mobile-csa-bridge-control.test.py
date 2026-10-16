"""Run only in the authorized Cloud checks; external commands and POST are fakes."""
import copy
import datetime
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('bridge_control', Path(__file__).with_name('mobile-csa-bridge-control.py'))
control = importlib.util.module_from_spec(spec)
spec.loader.exec_module(control)


class BridgeControlTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        for relative in [control.WRAPPER, control.DISPATCHER, control.CONTROL]:
            target = self.repo / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(relative.encode())
        self.now = datetime.datetime(2026, 10, 16, tzinfo=datetime.timezone.utc)
        stamp = lambda minutes: (self.now + datetime.timedelta(minutes=minutes)).isoformat().replace('+00:00', 'Z')
        source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/fixed-live-capsule.tar.gz', 'generation': '1'}}
        account = 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'
        self.request = json.dumps({'source': source, 'serviceAccount': account, 'timeout': '3600s', 'steps': [{'name': 'fixture-only-never-executed', 'args': ['fixed']}]}, separators=(',', ':')).encode()
        self.inputs = {'uri': 'gs://veyviz-staging-release-evidence/fixed/live-request.json', 'generation': '1', 'sha256': control.digest(self.request), 'admissionPath': str(self.repo / 'admission.json'), 'sourceRevision': 'a' * 40, 'caller': 'root@example.invalid', 'execute': True}
        self.admission = {'kind': 'mobile-csa-bridge-cloud-submission-177-five-v1', 'effectType': 'unchanged-me-csa-bridge', 'project': 'veyviz-staging', 'region': 'global', 'canonicalEntryPoint': control.WRAPPER, 'cloudRequest': {key: self.inputs[key] for key in ['uri', 'generation', 'sha256']}, 'executorSourceRevision': self.inputs['sourceRevision'], 'expectedOperatorAccount': self.inputs['caller'], 'issuedAt': stamp(0), 'startNotAfter': stamp(29), 'completeNotAfter': stamp(60), 'source': source, 'sourceArchiveSha256': '0' * 64, 'buildServiceAccount': account}
        self.proof = {'buildId': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'providerStatus': 'SUCCESS', 'canonicalPolicyProofCount': 5, 'liveBridgeAssertionPassed': False, 'runtimeEffectsAuthorized': False, 'runtimeMutations': 0, 'providerRequests': 0, 'sendRequests': 0}
        for key in ['qualificationPassed', 'exactRequestedStepsJoinedAfterStandardSubstitution', 'originalControlPinsJoined', 'mandatoryOriginalProofGatePassed', 'retentionAllUploadsAndReceiptPassed']:
            self.proof[key] = True
        self.admission['qualification'] = {'buildId': self.proof['buildId'], 'proofPath': str(self.repo / 'actual.safe.json')}
        self.seal_proof()
        for key in ['rootReviewed', 'runtimeEffectsAuthorized']:
            self.admission[key] = True
        for key, relative in [('wrapperSha256', control.WRAPPER), ('dispatcherSha256', control.DISPATCHER), ('controlSha256', control.CONTROL)]:
            self.admission[key] = control.digest((self.repo / relative).read_bytes())
        self.calls, self.posts = [], []
        self.seal()

    def seal_proof(self):
        raw = json.dumps(self.proof).encode()
        Path(self.admission['qualification']['proofPath']).write_bytes(raw)
        self.admission['qualification']['proofSha256'] = control.digest(raw)
        if 'correctionLiveSourceProof' in self.admission:
            capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
            capsule = json.loads(capsule_path.read_bytes())
            capsule['qualificationProofSha256'] = self.admission['qualification']['proofSha256']
            capsule_raw = json.dumps(capsule).encode()
            capsule_path.write_bytes(capsule_raw)
            self.admission['correctionLiveSourceProof']['sha256'] = control.digest(capsule_raw)

    def seal(self):
        raw = json.dumps(self.admission).encode()
        Path(self.inputs['admissionPath']).write_bytes(raw)
        self.inputs['admissionSha256'] = control.digest(raw)

    def run_command(self, args):
        self.calls.append(args)
        if args[0] == 'git':
            return (self.inputs['sourceRevision'] + '\n').encode()
        if args[1:3] == ['auth', 'list']:
            return (self.inputs['caller'] + '\n').encode()
        if args[1:3] == ['storage', 'cat']:
            self.assertEqual(args[3], self.inputs['uri'] + '#' + self.inputs['generation'])
            return self.request
        raise AssertionError('Unexpected command; no host product execution allowed')

    def send(self, raw, token):
        self.posts.append(raw)
        self.assertEqual(token, 'fixture-only')
        return {'name': 'operations/fixture', 'metadata': {'build': {'id': 'fixture', 'status': 'QUEUED'}}}

    def submit(self):
        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
            return control.submit(self.inputs, self.repo, run=self.run_command, send=self.send, now=lambda: self.now)

    def test_preview_never_fetches_capsule_or_submits(self):
        self.inputs['execute'] = False
        result = self.submit()
        self.assertEqual(result, {'preview': True, 'requestFetched': False, 'submitted': False, 'runtimeEffectsExecutedLocally': 0})
        self.assertTrue(all(row[0] == 'git' for row in self.calls))
        self.assertEqual(self.posts, [])
        self.assertFalse((self.repo / 'canonical-bridge-submission.intent.actual.json').exists())

    def test_one_unchanged_request_and_duplicate_refusal(self):
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-bridge-submission.operation.actual.json').is_file())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)

    def test_closed_scope_source_and_admission_refusals(self):
        for key, bad in [('rootReviewed', False), ('runtimeEffectsAuthorized', False), ('rootReviewed', 'true'), ('effectType', 'first-use-marker'), ('project', 'wrong'), ('region', 'wrong'), ('canonicalEntryPoint', 'wrong'), ('executorSourceRevision', 'b' * 40), ('expectedOperatorAccount', 'other@example.invalid'), ('wrapperSha256', '1' * 64), ('dispatcherSha256', '1' * 64), ('controlSha256', '1' * 64)]:
            with self.subTest(key=key, bad=bad):
                changed = copy.deepcopy(self.admission)
                changed[key] = bad
                with self.assertRaises(ValueError):
                    control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_lease_cannot_renew_extend_or_spend_helm_reserve(self):
        for key, minute in [('issuedAt', 1), ('startNotAfter', 30), ('completeNotAfter', 61), ('completeNotAfter', 39)]:
            with self.subTest(key=key, minute=minute):
                changed = copy.deepcopy(self.admission)
                changed[key] = (self.now + datetime.timedelta(minutes=minute)).isoformat().replace('+00:00', 'Z')
                with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
                    control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        self.now += datetime.timedelta(minutes=21)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_mutated_request_cannot_submit(self):
        self.request += b' '
        with self.assertRaisesRegex(ValueError, 'REQUEST_BYTES_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_resealed_request_cannot_change_admitted_cloud_source(self):
        request = json.loads(self.request)
        request['source']['storageSource']['generation'] = '2'
        self.request = json.dumps(request).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.seal()
        with self.assertRaisesRegex(ValueError, 'FIXED_CLOUD_REQUEST_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_failed_or_incomplete_original_qualification_cannot_submit(self):
        for key, bad in [('providerStatus', 'FAILURE'), ('qualificationPassed', False), ('originalControlPinsJoined', False), ('mandatoryOriginalProofGatePassed', False), ('retentionAllUploadsAndReceiptPassed', False), ('canonicalPolicyProofCount', 4), ('runtimeMutations', 1)]:
            with self.subTest(key=key):
                original = copy.deepcopy(self.proof)
                self.proof[key] = bad
                self.seal_proof()
                self.seal()
                with self.assertRaises(ValueError):
                    self.submit()
                self.proof = original
        self.assertEqual(self.posts, [])

    def test_uncertain_post_keeps_intent_and_never_retries(self):
        def uncertain(raw, token):
            self.posts.append(raw)
            raise TimeoutError('fixture timeout')
        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
            with self.assertRaises(TimeoutError):
                control.submit(self.inputs, self.repo, run=self.run_command, send=uncertain, now=lambda: self.now)
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)


    def as_correction(self):
        self.admission.update(kind='mobile-runtime-controller-metadata-correction-cloud-submission-177-five-v1', effectType='runtime-controller-chart-metadata-correction')
        self.admission['correction'] = {'controllerImage': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:' + '1' * 64, 'controllerSourceCommit': '2' * 40, 'controllerImageQualificationReceiptSha256': '3' * 64, 'correctionBindingSha256': '4' * 64, 'correctedIdentityUidSetSha256': '5' * 64, 'qualificationSourceArchiveSha256': '6' * 64, 'qualifiedControlSetSha256': '7' * 64}
        self.proof.update(self.admission['correction'])
        self.proof.update(correctionQualificationPassed=True, mandatoryCorrectionProofGatePassed=True, sourceDefinedMetadataOnly=True, allCorrectedUidsMatched=True, controllerImageOnly=True, controllerImageQualificationPassed=True, completeLiveInventoryUnchanged=True, correctedConfigMapCount=3, completeLiveInventoryCount=271, uniqueIdentityCount=270, originalBridgeOraclePassed=False, liveCorrectionAssertionPassed=False, sourceArchiveSha256=self.admission['correction']['qualificationSourceArchiveSha256'])
        self.seal_proof()
        capsule = {'kind': 'finite-controller-correction-live-capsule-source-proof-v1', 'allQualifiedEngineSourceControlMembersByteEqual': True, 'allOriginalProofBindingsJoined': True, 'qualificationSourceArchiveSha256': self.admission['correction']['qualificationSourceArchiveSha256'], 'qualifiedControlSetSha256': self.admission['correction']['qualifiedControlSetSha256'], 'qualificationProofSha256': self.admission['qualification']['proofSha256'], 'qualificationBuildId': self.proof['buildId'], 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'liveSource': self.admission['source']}
        capsule_path = self.repo / 'correction-live-source-proof.json'
        capsule_raw = json.dumps(capsule).encode()
        capsule_path.write_bytes(capsule_raw)
        self.admission['correctionLiveSourceProof'] = {'path': str(capsule_path), 'sha256': control.digest(capsule_raw)}
        self.seal()

    def test_named_correction_preview_and_one_exact_submission(self):
        self.as_correction()
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-runtime-controller-metadata-correction-submission.intent.actual.json').exists())
        self.assertFalse((self.repo / 'canonical-bridge-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)

    def test_named_correction_cannot_relabel_bridge_or_hide_missing_proofs(self):
        self.as_correction()
        for key, bad in [('originalBridgeOraclePassed', True), ('correctedConfigMapCount', 4), ('uniqueIdentityCount', 271), ('allCorrectedUidsMatched', False), ('controllerImageQualificationPassed', False), ('sourceDefinedMetadataOnly', False), ('controllerImage', 'unqualified'), ('controllerSourceCommit', 'f' * 40), ('correctionBindingSha256', 'f' * 64), ('runtimeMutations', 1)]:
            original = copy.deepcopy(self.proof)
            self.proof[key] = bad
            self.seal_proof()
            with self.assertRaises(ValueError):
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
            self.proof = original
        self.seal_proof()
        for key, bad in [('kind', 'mobile-csa-bridge-cloud-submission-177-five-v1'), ('effectType', 'unchanged-me-csa-bridge')]:
            changed = copy.deepcopy(self.admission)
            changed[key] = bad
            with self.assertRaises(ValueError):
                control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_named_correction_uncertain_post_never_retries(self):
        self.as_correction()
        def uncertain(raw, token):
            self.posts.append(raw)
            raise TimeoutError('fixture timeout')
        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
            with self.assertRaises(TimeoutError):
                control.submit(self.inputs, self.repo, run=self.run_command, send=uncertain, now=lambda: self.now)
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)


    def test_named_correction_live_archive_distinct_but_member_proof_exact(self):
        self.as_correction()
        self.assertNotEqual(self.proof['sourceArchiveSha256'], self.admission['sourceArchiveSha256'])
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        original = json.loads(capsule_path.read_bytes())
        for key, bad in [('allQualifiedEngineSourceControlMembersByteEqual', False), ('allOriginalProofBindingsJoined', False), ('qualificationSourceArchiveSha256', 'f' * 64), ('qualifiedControlSetSha256', 'f' * 64), ('qualificationProofSha256', 'f' * 64), ('liveSourceArchiveSha256', 'f' * 64), ('liveSource', {'storageSource': {'generation': 'other'}})]:
            changed = copy.deepcopy(original)
            changed[key] = bad
            raw = json.dumps(changed).encode()
            capsule_path.write_bytes(raw)
            admission = copy.deepcopy(self.admission)
            admission['correctionLiveSourceProof']['sha256'] = control.digest(raw)
            with self.assertRaises(ValueError):
                control.validate(self.inputs, admission, self.repo, self.now, self.run_command)
        raw = json.dumps(original).encode()
        capsule_path.write_bytes(raw)
        self.admission['correctionLiveSourceProof']['sha256'] = control.digest(raw)
        for image in ['asia-south1-docker.pkg.dev/veyviz-staging/other/runtime-config-controller@sha256:' + '1' * 64, 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/other@sha256:' + '1' * 64]:
            admission = copy.deepcopy(self.admission)
            admission['correction']['controllerImage'] = image
            with self.assertRaises(ValueError):
                control.validate(self.inputs, admission, self.repo, self.now, self.run_command)


if __name__ == '__main__':
    unittest.main()
