"""Cloud-only control checks; Cloud API calls and deployment POST are fakes."""
import copy
import base64
import datetime
import importlib.util
import io
import json
import os
import subprocess
from pathlib import Path
import tempfile
import tarfile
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


    def as_me_image_only(self):
        self.admission.update(kind=control.ME_IMAGE_KIND, effectType=control.ME_IMAGE_EFFECT, qualificationMethod=None)
        self.admission.update(dict.fromkeys(['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry'], True))
        self.admission.update(dict.fromkeys(['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized'], False))
        self.proof = {
            'id': self.admission['qualification']['buildId'], 'projectId': 'veyviz-staging', 'status': 'SUCCESS',
            'source': {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': control.ME_IMAGE_SOURCE}},
            'substitutions': {'_SOURCE_REVISION': control.ME_IMAGE_SOURCE},
            'steps': [{'id': name, 'status': 'SUCCESS'} for name in control.ME_IMAGE_STEPS],
            'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service:fixture', 'digest': 'sha256:' + '1' * 64}]},
        }
        self.seal_proof()
        names = ['/workspace/services/mobile-experience/src/' + name for name in control.ME_IMAGE_SUITES]
        self.me_junit = {'success': True, 'numTotalTests': 319, 'numPassedTests': 319, 'numTotalTestSuites': 16, 'numPassedTestSuites': 16, **dict.fromkeys(['numFailedTests', 'numFailedTestSuites', 'numPendingTests', 'numPendingTestSuites', 'numTodoTests'], 0), 'testResults': []}
        for index, name in enumerate(names):
            count = 304 if index == 0 else 1
            self.me_junit['testResults'].append({'name': name, 'status': 'passed', 'assertionResults': [{'fullName': name + ' assertion ' + str(i), 'status': 'passed'} for i in range(count)]})
        guard = self.repo / 'me-image-only.py'
        guard.write_bytes(b'# fixture guard never executed\n')
        update = {'baselineRevision': 181, 'service': 'mobile-experience-service', 'fromDigest': control.ME_IMAGE_FROM, 'toDigest': 'sha256:' + '1' * 64, 'imageSourceRevision': control.ME_IMAGE_SOURCE, 'meJUnit': self.current_metadata_repair_file('me-junit.json', self.me_junit), 'meSuiteInventory': self.current_metadata_repair_file('me-inventory.json', names), 'runtimeGuard': {'path': str(guard), 'sha256': control.digest(guard.read_bytes())}}
        request = json.loads(self.request)
        request['timeout'] = '4800s'
        request['steps'] = [{'name': 'fixture-only-never-executed', 'entrypoint': 'python3', 'args': ['/workspace/me-image-only.py']}]
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.me_manifest = {'kind': 'qualified-me-image-only-live-source-v1', 'liveSource': copy.deepcopy(self.admission['source']), 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'imageUpdate': {k: update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']}, 'runtimeGuard': {'path': guard.name, 'sha256': update['runtimeGuard']['sha256']}, 'controlFiles': [{'path': guard.name, 'sha256': update['runtimeGuard']['sha256'], 'bytes': len(guard.read_bytes())}], 'requestStepSha256': [control.digest(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
        for name, binding in [('me-provider.json', {'path': self.admission['qualification']['proofPath'], 'sha256': self.admission['qualification']['proofSha256']}), ('me-junit.json', update['meJUnit']), ('me-inventory.json', update['meSuiteInventory'])]:
            self.me_manifest['controlFiles'].append({'path': name, 'sha256': binding['sha256'], 'bytes': len(Path(binding['path']).read_bytes())})
        update['sourceManifest'] = self.current_metadata_repair_file('me-live-source.json', self.me_manifest)
        self.admission['imageUpdate'] = update
        self.seal()

    def test_me_image_only_preview_and_one_unchanged_request(self):
        self.as_me_image_only()
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-qualified-me-image-only-submission.intent.actual.json').is_file())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)

    def as_reports_image_only(self):
        self.as_me_image_only()
        self.admission.update(kind=control.REPORTS_IMAGE_KIND, effectType=control.REPORTS_IMAGE_EFFECT)
        self.proof['source']['connectedRepository']['revision'] = control.REPORTS_IMAGE_SOURCE
        self.proof['substitutions']['_SOURCE_REVISION'] = control.REPORTS_IMAGE_SOURCE
        self.proof['steps'] = [{'id': name, 'status': 'SUCCESS'} for name in ['verify-release-provenance', 'reports-buildx', 'reports-service']]
        self.proof['results']['images'][0]['name'] = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service:fixture'
        self.seal_proof()
        checks = copy.deepcopy(self.proof)
        checks['id'] = 'aceb2148-4c38-4a29-a57b-18ca6243e696'
        checks['steps'] = [{'id': name, 'status': 'SUCCESS'} for name in ['reports-printer-concurrency-regression', 'retain-reports-printer-owner-checks', 'enforce-reports-printer-owner-checks']]
        checks.pop('results')
        update = self.admission['imageUpdate']
        del update['meJUnit'], update['meSuiteInventory']
        update.update(baselineRevision=182, service='reports-service', fromDigest=control.REPORTS_IMAGE_FROM,
                      imageSourceRevision=control.REPORTS_IMAGE_SOURCE,
                      checksNative=self.current_metadata_repair_file('reports-checks.json', checks))
        runtime_input = {k: update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']}
        runtime_input.update(qualifiedBuildId=self.admission['qualification']['buildId'], qualifiedBuildSha256=self.admission['qualification']['proofSha256'],
                             expiresAt=self.admission['completeNotAfter'], providerEffectsAuthorized=False, sendAuthorized=False,
                             lease={'owner': 'Root', 'exclusive': True, 'issuedAt': self.admission['issuedAt'], 'expiresAt': self.admission['completeNotAfter']})
        update['runtimeInput'] = self.current_metadata_repair_file('reports-runtime.json', runtime_input)
        self.me_manifest.update(kind='qualified-reports-image-only-live-source-v1',
                                imageUpdate={k: update[k] for k in ['baselineRevision', 'service', 'fromDigest', 'toDigest', 'imageSourceRevision']})
        self.me_manifest['controlFiles'] = [m for m in self.me_manifest['controlFiles'] if m['path'] != 'me-provider.json']
        self.me_manifest['controlFiles'].extend([
            {'path': 'reports-provider.json', 'sha256': self.admission['qualification']['proofSha256'], 'bytes': len(Path(self.admission['qualification']['proofPath']).read_bytes())},
            {'path': 'reports-checks.json', 'sha256': update['checksNative']['sha256'], 'bytes': len(Path(update['checksNative']['path']).read_bytes())},
            {'path': 'reports-runtime.json', 'sha256': update['runtimeInput']['sha256'], 'bytes': len(Path(update['runtimeInput']['path']).read_bytes())}])
        update['sourceManifest'] = self.current_metadata_repair_file('reports-live-source.json', self.me_manifest)
        self.seal()

    def test_reports_image_only_preview_and_one_exact_cloud_request(self):
        self.as_reports_image_only()
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-qualified-reports-image-only-submission.intent.actual.json').is_file())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_reports_image_only_rejects_other_scope_or_failed_native(self):
        for field, value in [('baselineRevision', 181), ('service', 'mobile-experience-service'), ('fromDigest', control.ME_IMAGE_FROM), ('imageSourceRevision', control.ME_IMAGE_SOURCE)]:
            self.as_reports_image_only()
            self.admission['imageUpdate'][field] = value
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.as_reports_image_only()
        self.proof['status'] = 'FAILURE'
        self.seal_proof()
        self.seal()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_reports_image_only_rejects_missing_checks_or_unguarded_request(self):
        self.as_reports_image_only()
        self.admission['imageUpdate']['checksNative']['sha256'] = '0' * 64
        self.seal()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])
        self.as_reports_image_only()
        request = json.loads(self.request)
        request['steps'][0]['allowFailure'] = True
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.me_manifest['requestStepSha256'] = [control.digest(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in request['steps']]
        self.admission['imageUpdate']['sourceManifest'] = self.current_metadata_repair_file('reports-live-source.json', self.me_manifest)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'MANDATORY_CLOUD_GUARD'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_reports_image_only_rejects_different_runtime_or_deadline(self):
        for field, value in [('baselineRevision', 183), ('toDigest', 'sha256:' + '9' * 64), ('expiresAt', '2099-01-01T00:00:00Z')]:
            self.as_reports_image_only()
            update = self.admission['imageUpdate']
            runtime = json.loads(Path(update['runtimeInput']['path']).read_bytes())
            runtime[field] = value
            update['runtimeInput'] = self.current_metadata_repair_file('reports-runtime.json', runtime)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'RUNTIME_ADMISSION'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_me_image_only_deadline_contains_upgrade_and_rollback(self):
        self.as_me_image_only()
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=89)).isoformat().replace('+00:00', 'Z')
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=91)).isoformat().replace('+00:00', 'Z')
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=89)).isoformat().replace('+00:00', 'Z')
        request = json.loads(self.request)
        request['timeout'] = '3600s'
        self.request = json.dumps(request).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.seal()
        with self.assertRaisesRegex(ValueError, 'FIXED_CLOUD_REQUEST'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_me_image_only_forged_source_failed_steps_or_other_image_refused(self):
        self.as_me_image_only()
        original = copy.deepcopy(self.proof)
        for mutate in [lambda p: p['source']['connectedRepository'].update(revision='b' * 40), lambda p: p['substitutions'].update(_SOURCE_REVISION='b' * 40), lambda p: p.update(status='FAILURE'), lambda p: p['steps'][0].update(status='FAILURE'), lambda p: p['steps'][-1].update(allowFailure=True), lambda p: p['steps'].pop(), lambda p: p['results']['images'][0].update(name='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:fixture'), lambda p: p['results']['images'][0].update(digest='sha256:' + '2' * 64)]:
            self.proof = copy.deepcopy(original)
            mutate(self.proof)
            self.seal_proof()
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_me_image_only_baseline_service_extra_scope_and_send_authority_refused(self):
        self.as_me_image_only()
        original = copy.deepcopy(self.admission)
        for field, value in [('baselineRevision', 180), ('baselineRevision', True), ('service', 'api-gateway'), ('fromDigest', 'sha256:' + '2' * 64), ('imageSourceRevision', 'b' * 40), ('toDigest', control.ME_IMAGE_FROM), ('extraService', 'alerts')]:
            changed = copy.deepcopy(original)
            changed['imageUpdate'][field] = value
            with self.assertRaises(ValueError):
                control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        for field, value in [('providerEffectsAuthorized', True), ('sendAuthorized', True), ('phoneEffectsAuthorized', True), ('soleHelmEffectOwner', False), ('qualificationMethod', control.FCM_PHASE_METHOD)]:
            changed = copy.deepcopy(original)
            changed[field] = value
            with self.assertRaises(ValueError):
                control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_me_image_only_failed_incomplete_or_skipped_me_results_refused(self):
        self.as_me_image_only()
        original = copy.deepcopy(self.me_junit)
        mutations = [lambda j: j.update(success=False), lambda j: j.update(numTotalTests=318, numPassedTests=318), lambda j: j.update(numPendingTests=1), lambda j: j.update(numTodoTests=1), lambda j: j['testResults'][0]['assertionResults'][0].update(status='failed'), lambda j: j['testResults'][0]['assertionResults'][0].update(status='pending'), lambda j: j['testResults'].pop()]
        for mutate in mutations:
            current = copy.deepcopy(original)
            mutate(current)
            self.admission['imageUpdate']['meJUnit'] = self.current_metadata_repair_file('me-junit.json', current)
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.admission['imageUpdate']['meJUnit'] = self.current_metadata_repair_file('me-junit.json', original)
        self.admission['imageUpdate']['meSuiteInventory'] = self.current_metadata_repair_file('me-inventory.json', [s['name'] for s in original['testResults']][1:])
        self.seal()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_me_image_only_guard_bytes_live_source_or_request_bypass_refused(self):
        self.as_me_image_only()
        guard = Path(self.admission['imageUpdate']['runtimeGuard']['path'])
        original = guard.read_bytes()
        guard.write_bytes(original + b'# changed\n')
        with self.assertRaises(ValueError):
            self.submit()
        guard.write_bytes(original)
        self.me_manifest['liveSource']['storageSource']['generation'] = '999'
        self.admission['imageUpdate']['sourceManifest'] = self.current_metadata_repair_file('me-live-source.json', self.me_manifest)
        self.seal()
        with self.assertRaises(ValueError):
            self.submit()
        self.as_me_image_only()
        request = json.loads(self.request)
        request['steps'][0]['args'] = ['/workspace/bypass.py']
        self.request = json.dumps(request).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.seal()
        with self.assertRaisesRegex(ValueError, 'ME_IMAGE_REQUEST_STEPS_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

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

    def as_fresh_correction(self):
        self.as_correction()
        self.admission['qualificationMethod'] = control.FRESH_CORRECTION
        self.proof.update(kind='finite-controller-correction-fresh177-proof-v1', qualificationMethod=control.FRESH_CORRECTION, qualificationAccepted=False, baselineRevision=177, captureBuildId=self.proof['buildId'], captureSourceArchiveSha256=self.proof['sourceArchiveSha256'], captureControlSetSha256=self.proof['qualifiedControlSetSha256'], freshValuesSha256='8' * 64, literalManifestSha256='9' * 64, baselineHooksSha256='a' * 64, fullInventorySha256='b' * 64, capturedAt=(self.now - datetime.timedelta(minutes=1)).isoformat().replace('+00:00', 'Z'), expiresAt=(self.now + datetime.timedelta(minutes=28)).isoformat().replace('+00:00', 'Z'))
        for key in ['completeOrderedDriftCaptured', 'freshRelease177BaselineBound', 'zeroUnexplainedDifferences', 'exactFiniteCorrectionVerified', 'originalProcessScalerReadinessPassed', 'allEvidenceRetained']:
            self.proof[key] = True
        for key in ['correctionQualificationPassed', 'mandatoryCorrectionProofGatePassed']:
            self.proof.pop(key)
        self.capture = {'schema': 'all-ordered-drift-retained-v1', 'buildId': self.proof['buildId'], 'readGatePassed': True, 'proofState': 'VALID', 'wrapper': {'actualScriptExitCode': 0, 'readOnly': True}, 'qualificationAccepted': False, 'runtimeEffectsAuthorized': False, 'runtimeMutations': 0, 'outcome': {'state': 'VALID', 'value': {'exitCode': 0}}, 'proof': {'completed': True, 'readOnly': True, 'protectedInventoryUnchanged': True, 'entryCount': 271, 'uniqueIdentityCount': 270, 'getCount': 540, 'replayErrorCount': 0, 'unadmittedEntryCount': 0, 'runtimeMutations': 0, 'serverMutationRequests': 0, 'baselineRevision': 177, 'inventoryProjection': 'FULL_OBJECT_EXCEPT_STATUS_METADATA_RESOURCE_VERSION', 'completeLiveInventoryBeforeSha256': 'b' * 64, 'completeLiveInventoryAfterSha256': 'b' * 64, 'rows': [{'ordinal': i, 'replayComplete': True, 'withinExistingFiniteCandidate': True} for i in range(271)]}, 'stability': {'release177Stable': True, 'literalValuesManifestHooksUnchanged': True, 'originalWorkloadScalerProcessProjectionUnchanged': True, 'qualificationAccepted': False, 'runtimeMutations': 0}, 'baselineOriginalHashes': {filename: {'sha256': self.proof[key]} for key, filename in [('freshValuesSha256', 'values.before.json'), ('literalManifestSha256', 'manifest.before.yaml'), ('baselineHooksSha256', 'hooks.before.yaml')]}}
        self.admission['qualification']['captureReceipt'] = {'path': str(self.repo / 'capture.safe.json')}
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        capsule = json.loads(capsule_path.read_bytes())
        capsule.update(kind='finite-controller-correction-fresh177-live-capsule-source-proof-v1', freshReadSourceControlMembersByteEqual=True)
        capsule.pop('allQualifiedEngineSourceControlMembersByteEqual')
        raw = json.dumps(capsule).encode()
        capsule_path.write_bytes(raw)
        self.admission['correctionLiveSourceProof']['sha256'] = control.digest(raw)
        self.seal_capture()

    def seal_capture(self):
        raw = json.dumps(self.capture).encode()
        binding = self.admission['qualification']['captureReceipt']
        Path(binding['path']).write_bytes(raw)
        binding['sha256'] = self.proof['captureReceiptSha256'] = control.digest(raw)
        self.seal_proof()
        self.seal()

    def test_fresh_capture_method_does_not_fabricate_original_engine_pass(self):
        self.as_fresh_correction()
        self.assertNotIn('correctionQualificationPassed', self.proof)
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])

    def test_fresh_method_refuses_incomplete_unexplained_or_unstable_capture(self):
        self.as_fresh_correction()
        original = copy.deepcopy(self.capture)
        changes = [('readGatePassed', False), ('runtimeEffectsAuthorized', True), ('proofState', 'INVALID')]
        for key, value in changes:
            with self.subTest(key=key):
                self.capture = copy.deepcopy(original)
                self.capture[key] = value
                self.seal_capture()
                with self.assertRaises(ValueError):
                    self.submit()
        for key, value in [('entryCount', 270), ('getCount', 539), ('unadmittedEntryCount', 1), ('replayErrorCount', 1), ('protectedInventoryUnchanged', False), ('completeLiveInventoryAfterSha256', 'f' * 64), ('inventoryProjection', 'SPEC_ONLY')]:
            with self.subTest(key=key):
                self.capture = copy.deepcopy(original)
                self.capture['proof'][key] = value
                self.seal_capture()
                with self.assertRaises(ValueError):
                    self.submit()
        for key, value in [('ordinal', 174), ('withinExistingFiniteCandidate', False), ('replayComplete', False)]:
            with self.subTest(daemonset=key):
                self.capture = copy.deepcopy(original)
                self.capture['proof']['rows'][175][key] = value
                self.seal_capture()
                with self.assertRaises(ValueError):
                    self.submit()
        self.capture = copy.deepcopy(original)
        self.capture['baselineOriginalHashes']['values.before.json']['sha256'] = 'f' * 64
        self.seal_capture()
        with self.assertRaisesRegex(ValueError, 'RELEASE_HASH_JOIN'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fresh_method_preserves_independent_image_and_exact_uid_scope_proofs(self):
        self.as_fresh_correction()
        original = copy.deepcopy(self.proof)
        for key in ['controllerImageQualificationPassed', 'allCorrectedUidsMatched', 'sourceDefinedMetadataOnly', 'controllerImageOnly']:
            for missing in [False, True]:
                with self.subTest(key=key, missing=missing):
                    self.proof = copy.deepcopy(original)
                    if missing:
                        self.proof.pop(key)
                    else:
                        self.proof[key] = False
                    self.seal_proof()
                    self.seal()
                    with self.assertRaisesRegex(ValueError, 'FRESH_PROOF_INCOMPLETE'):
                        self.submit()
        self.assertEqual(self.posts, [])

    def as_integrated_correction(self):
        self.as_fresh_correction()
        self.admission.update(kind='mobile-finite-hub-correction-cloud-submission-177-five-v1', effectType='finite-hub-corrective-functional', effectScope=control.INTEGRATED_SCOPE)
        self.proof.update(kind='finite-hub-correction-fresh177-proof-v1', effectScope=control.INTEGRATED_SCOPE, capturedFiniteCorrectionVerified=True, integratedSourceQualificationsBound=True, mandatoryCombinedOrderedGateRequired=True, combinedTargetQualified=False)
        for key in ['controllerImageOnly', 'sourceDefinedMetadataOnly', 'exactFiniteCorrectionVerified']:
            self.proof.pop(key)
        self.scope = {'effectScope': control.INTEGRATED_SCOPE, 'baselineRevision': 177, 'rootReviewed': True, 'mandatoryCombinedOrderedGateRequired': True, 'combinedTargetQualified': False, 'sendAuthorized': False, 'preEffectControlSetSha256': 'c' * 64}
        self.admission['integratedScope'] = {'path': str(self.repo / 'integrated-scope.json')}
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        capsule = json.loads(capsule_path.read_bytes())
        capsule.update(kind='finite-hub-correction-fresh177-live-capsule-source-proof-v1', integratedPreEffectControlSetSha256='c' * 64)
        capsule_path.write_bytes(json.dumps(capsule).encode())
        self.seal_integrated()

    def seal_integrated(self):
        raw = json.dumps(self.scope).encode()
        Path(self.admission['integratedScope']['path']).write_bytes(raw)
        bound = self.admission['integratedScope']['sha256'] = self.proof['integratedScopeSha256'] = control.digest(raw)
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        capsule = json.loads(capsule_path.read_bytes())
        capsule['integratedScopeSha256'] = bound
        raw = json.dumps(capsule).encode()
        capsule_path.write_bytes(raw)
        self.admission['correctionLiveSourceProof']['sha256'] = control.digest(raw)
        self.seal_proof()
        self.seal()

    def test_integrated_admission_binds_future_cloud_gate_without_claiming_it_passed(self):
        self.as_integrated_correction()
        self.assertNotIn('controllerImageOnly', self.proof)
        self.assertFalse(self.proof['combinedTargetQualified'])
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])

    def test_integrated_cannot_relabel_future_pass_or_bypass_exact_conditional_gate(self):
        self.as_integrated_correction()
        original = copy.deepcopy(self.proof)
        for key, value in [('controllerImageOnly', True), ('sourceDefinedMetadataOnly', True), ('combinedTargetQualified', True), ('capturedFiniteCorrectionVerified', False), ('integratedSourceQualificationsBound', False), ('mandatoryCombinedOrderedGateRequired', False)]:
            with self.subTest(proof=key):
                self.proof = copy.deepcopy(original)
                self.proof[key] = value
                self.seal_integrated()
                with self.assertRaises(ValueError):
                    self.submit()
        self.proof = original
        original_scope = copy.deepcopy(self.scope)
        for key, value in [('effectScope', 'controller-only'), ('baselineRevision', 176), ('rootReviewed', False), ('mandatoryCombinedOrderedGateRequired', False), ('combinedTargetQualified', True), ('sendAuthorized', True), ('preEffectControlSetSha256', 'f' * 64)]:
            with self.subTest(scope=key):
                self.scope = copy.deepcopy(original_scope)
                self.scope[key] = value
                self.seal_integrated()
                with self.assertRaises(ValueError):
                    self.submit()
        self.assertEqual(self.posts, [])

    def as_diagnostic_correction(self):
        self.as_integrated_correction()
        self.admission['qualificationMethod'] = control.DIAGNOSTIC_CORRECTION
        self.proof.update(kind='finite-hub-diagnostic-admission-v1', qualificationMethod=control.DIAGNOSTIC_CORRECTION, providerStatus='FAILURE', diagnosticCoverageComplete=True, retainedEvidenceBound=True, independentSourceImageQualificationsBound=True, mandatoryPreEffectGateRequired=True, diagnosticEvidenceReuseRequiresFreshBaseline=True, originalProcessScalerReadinessGateRequired=True, privateBundleSha256='d' * 64)
        for key in ['completeOrderedDriftCaptured', 'freshRelease177BaselineBound', 'zeroUnexplainedDifferences', 'originalProcessScalerReadinessPassed', 'capturedFiniteCorrectionVerified', 'integratedSourceQualificationsBound']:
            self.proof.pop(key)
        known = [175, 199, 200, 215, 227, 228, 229]
        self.capture.update(readGatePassed=False, privateRetentionPassed=True, privateBundleSha256='d' * 64, wrapper={'actualScriptExitCode': 1, 'readOnly': True}, outcome={'state': 'VALID', 'value': {'exitCode': 1, 'stage': 'fresh-full-inventory-proof'}})
        self.capture['proof'].update(completed=False, protectedInventoryUnchanged=False, unadmittedEntryCount=7)
        for i in known:
            self.capture['proof']['rows'][i]['withinExistingFiniteCandidate'] = False
        self.interpretation = {'materialDetails': [{'ordinal': i} for i in known], 'inventoryChangedIdentityCount': 19, 'allInventoryChangesOnlyManagedFieldsTime': True, 'protectedInventoryChanges': [{'ordinal': i, 'kindClass': 'HorizontalPodAutoscaler', 'leafCount': 1, 'paths': [['metadata', 'managedFields', '1', 'time']], 'onlyManagedFieldsTime': True, 'managers': [{'managerClass': 'OTHER', 'managerSha256': '3c29208ad53a0a7725c23227b07e7138c3440cf696de6bbcbd8ffbecea16d237', 'operation': 'Update', 'subresource': 'status', 'apiVersion': 'autoscaling/v2'}]} for i in [207] + list(range(209, 227))], 'rawBeforeAfterSnapshotHashEqual': {key: True for key in ['values', 'manifest', 'hooks', 'history', 'release-metadata']}}
        self.admission['qualification']['diagnosticInterpretation'] = {'path': str(self.repo / 'interpretation.safe.json')}
        self.scope['mandatoryPreEffectGateRequired'] = True
        self.seal_diagnostic()

    def seal_diagnostic(self):
        binding = self.admission['qualification']['diagnosticInterpretation']
        raw = json.dumps(self.interpretation).encode()
        Path(binding['path']).write_bytes(raw)
        binding['sha256'] = self.proof['diagnosticInterpretationSha256'] = control.digest(raw)
        self.seal_capture()
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        capsule = json.loads(capsule_path.read_bytes())
        for key in ['captureReceiptSha256', 'diagnosticInterpretationSha256', 'privateBundleSha256']:
            capsule[key] = self.proof[key]
        capsule_path.write_bytes(json.dumps(capsule).encode())
        self.seal_integrated()

    def as_gate_correction(self):
        self.as_diagnostic_correction()
        self.admission['effectScope'] = self.proof['effectScope'] = self.scope['effectScope'] = control.GATE_SCOPE
        self.proof['controllerImageDeploymentAuthorized'] = True
        self.scope.update(includeOriginalSingletonBridge=False, images={'controller': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:1cd3a905ccfc287d5d0c14056f46c8397e2196eb06b5debd99f519420db9bb8f', 'gateway': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@sha256:c749e5a3310f538a25c348ebf4f5521d73ec6a3b5f2444273d30834939a72f1d', 'alerts': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/alerts-service@sha256:03cd14d268b5b6824e0c4dd780ec619886b95bebb2fc3618e792aab43d148a20', 'analytics': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/analytics-service@sha256:340e30ff652075a209f775f533e0df557c8a90c9c21f23c04ae3feed8b31a9de'}, imageValueKeys={'controller': 'runtime-config-controller', 'gateway': 'api-gateway', 'alerts': 'alerts-service', 'analytics': 'analytics-service'}, optionalHomeTargets={'analytics': {'kind': 'Deployment', 'name': 'analytics-service', 'container': 'analytics-service'}}, optionalHomeImageReceipts={'analytics': {'path': 'source-receipts/analytics.actual.json', 'sha256': 'e' * 64}}, topologyPatchSha256='5bad60a5730e6d400c95a23f2bfe9c29b20f1b69af299bcd37a694eaf2abc0d0', topologyChecksumSourceSha256='f' * 64, existingGatewayHookImageAliasCount=4)
        self.scope.update(dict.fromkeys(control.GATE_UNCHANGED_FLAGS, False))
        self.scope['controllerImageChangeAuthorized'] = True
        policy_path = Path('/workspace/prospective-gate-policy.actual.json')
        raw = policy_path.read_bytes()
        policy_sha = control.digest(raw)
        policy = json.loads(raw)
        for bound in [self.proof, self.admission['correction']]:
            bound.update(controllerImage=control.GATE_IMAGES['controller'], controllerSourceCommit=policy['controllerQualification']['sourceRevision'], controllerImageQualificationReceiptSha256=policy['controllerQualification']['receipt']['sha256'])
        self.admission['prospectiveGatePolicy'] = {'path': str(policy_path), 'sha256': policy_sha}
        self.admission['prospectiveGatePolicySha256'] = self.proof['prospectiveGatePolicySha256'] = policy_sha
        self.scope['prospectiveGatePolicy'] = {'path': 'prospective-gate-policy.actual.json', 'sha256': policy_sha}
        for bound in [self.scope, self.proof, self.admission['correction']]:
            bound.update(correctedConfigMapCount=4, correctedConfigMapOrdinals=[125, 126, 127, 128], fourConfigMapUidSetSha256='5a55a1f3759e3c711e910a616bfd9fe971beafeb9faf5d9b94613b12abe79461')
        for bound in [self.scope, self.proof]:
            bound.update(mandatorySameRun271ApiValidationRequired=True, mandatoryPostproofRequired=True)
        capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
        capsule = json.loads(capsule_path.read_bytes())
        capsule['prospectiveGatePolicySha256'] = policy_sha
        capsule_path.write_bytes(json.dumps(capsule).encode())
        self.admission['correctionLiveSourceProof']['sha256'] = control.digest(capsule_path.read_bytes())
        self.seal_diagnostic()

    def test_gate_admission_authorizes_qualified_controller_repair_without_claiming_deployment(self):
        self.as_gate_correction()
        self.assertTrue(self.proof['controllerImageQualificationPassed'])
        self.assertTrue(self.proof['controllerImageDeploymentAuthorized'])
        self.assertNotIn('controllerImageDeployed', self.proof)
        self.assertFalse(self.proof['combinedTargetQualified'])
        self.assertEqual(self.proof['providerStatus'], 'FAILURE')
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])

    def test_gate_refuses_wrong_controller_digest_mqtt_me_unknown_image_and_alias(self):
        self.as_gate_correction()
        baseline = copy.deepcopy(self.scope)
        for family in ['controller', 'mqtt', 'mobile-experience-service', 'unknown']:
            with self.subTest(family=family):
                self.scope = copy.deepcopy(baseline)
                self.scope['images'][family] = self.scope['images']['gateway']
                self.seal_diagnostic()
                with self.assertRaisesRegex(ValueError, 'GATE_EXACT_IMAGES'):
                    self.submit()
        self.scope = copy.deepcopy(baseline)
        self.scope['imageValueKeys']['gateway'] = 'runtime-config-controller'
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'GATE_EXACT_IMAGES'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_refuses_bridge_me_hpa_mqtt_effect_flags_and_missing_controller_repair(self):
        self.as_gate_correction()
        baseline = copy.deepcopy(self.scope)
        for key in ['includeOriginalSingletonBridge'] + control.GATE_UNCHANGED_FLAGS:
            with self.subTest(key=key):
                self.scope = copy.deepcopy(baseline)
                self.scope[key] = True
                self.seal_diagnostic()
                with self.assertRaisesRegex(ValueError, 'GATE_EXCLUDED_EFFECT'):
                    self.submit()
        self.scope = copy.deepcopy(baseline)
        self.scope['controllerImageChangeAuthorized'] = False
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'GATE_EXCLUDED_EFFECT'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_refuses_controller_deployment_claim_or_wrong_scope_method(self):
        self.as_gate_correction()
        original = copy.deepcopy(self.proof)
        for key, value in [('controllerImageDeploymentAuthorized', False), ('controllerImageDeployed', True)]:
            self.proof = copy.deepcopy(original)
            self.proof[key] = value
            self.seal_diagnostic()
            with self.assertRaisesRegex(ValueError, 'GATE_CONTROLLER_DEPLOYMENT'):
                self.submit()
        self.proof = original
        self.admission['qualificationMethod'] = control.FRESH_CORRECTION
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'GATE_DIAGNOSTIC_METHOD'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_refuses_topology_or_analytics_target_scope_expansion(self):
        self.as_gate_correction()
        baseline = copy.deepcopy(self.scope)
        for key, value in [('optionalHomeTargets', {'analytics': {'kind': 'Deployment', 'name': 'mqtt-bridge', 'container': 'mqtt-bridge'}}), ('topologyPatchSha256', '0' * 64), ('existingGatewayHookImageAliasCount', 5)]:
            with self.subTest(key=key):
                self.scope = copy.deepcopy(baseline)
                self.scope[key] = value
                self.seal_diagnostic()
                with self.assertRaises(ValueError):
                    self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_requires_four_current_uid_bound_configmaps_without_changing_legacy_scope(self):
        self.as_gate_correction()
        original = copy.deepcopy(self.proof)
        for key, value in [('correctedConfigMapCount', 3), ('correctedConfigMapOrdinals', [125, 126, 127]), ('fourConfigMapUidSetSha256', '0' * 64)]:
            with self.subTest(key=key):
                self.proof = copy.deepcopy(original)
                self.proof[key] = value
                self.seal_diagnostic()
                with self.assertRaises(ValueError):
                    self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_requires_reviewed_policy_join_and_same_run_api_postproof(self):
        self.as_gate_correction()
        original_scope, original_proof = copy.deepcopy(self.scope), copy.deepcopy(self.proof)
        for target, key in [('proof', 'mandatorySameRun271ApiValidationRequired'), ('scope', 'mandatoryPostproofRequired')]:
            self.scope, self.proof = copy.deepcopy(original_scope), copy.deepcopy(original_proof)
            getattr(self, target)[key] = False
            self.seal_diagnostic()
            with self.assertRaisesRegex(ValueError, 'SAME_RUN_AND_POSTPROOF'):
                self.submit()
        self.scope, self.proof = original_scope, original_proof
        self.admission['prospectiveGatePolicySha256'] = '0' * 64
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'POLICY_JOIN'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_cannot_replace_reviewed_policy_with_missing_uid_or_historical_pass(self):
        self.as_gate_correction()
        original = json.loads(Path(self.admission['prospectiveGatePolicy']['path']).read_bytes())
        for mutate in [lambda p: p['rows'].pop(), lambda p: p.update(historicalAcceptance=True), lambda p: p.update(qualificationAccepted=True)]:
            policy = copy.deepcopy(original)
            mutate(policy)
            raw = json.dumps(policy).encode()
            local = self.repo / 'unreviewed-policy.json'
            local.write_bytes(raw)
            changed = control.digest(raw)
            self.admission['prospectiveGatePolicy'] = {'path': str(local), 'sha256': changed}
            self.admission['prospectiveGatePolicySha256'] = self.proof['prospectiveGatePolicySha256'] = changed
            self.scope['prospectiveGatePolicy']['sha256'] = changed
            capsule_path = Path(self.admission['correctionLiveSourceProof']['path'])
            capsule = json.loads(capsule_path.read_bytes())
            capsule['prospectiveGatePolicySha256'] = changed
            capsule_path.write_bytes(json.dumps(capsule).encode())
            self.admission['correctionLiveSourceProof']['sha256'] = control.digest(capsule_path.read_bytes())
            self.seal_diagnostic()
            with self.assertRaisesRegex(ValueError, 'REVIEWED_POLICY'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_gate_controller_qualification_cannot_be_replaced_by_generic_historical_join(self):
        self.as_gate_correction()
        expected, proof = copy.deepcopy(self.admission['correction']), copy.deepcopy(self.proof)
        for key, value in [('controllerSourceCommit', '0' * 40), ('controllerImageQualificationReceiptSha256', '0' * 64)]:
            self.admission['correction'], self.proof = copy.deepcopy(expected), copy.deepcopy(proof)
            self.admission['correction'][key] = self.proof[key] = value
            self.seal_diagnostic()
            with self.assertRaisesRegex(ValueError, 'CONTROLLER_QUALIFICATION_JOIN'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_diagnostic_admission_keeps_failed_capture_failed_and_requires_future_gate(self):
        self.as_diagnostic_correction()
        self.assertEqual(self.proof['providerStatus'], 'FAILURE')
        self.assertFalse(self.capture['proof']['completed'])
        self.assertFalse(self.capture['readGatePassed'])
        self.assertFalse(self.proof['combinedTargetQualified'])
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])

    def test_diagnostic_refuses_relabeling_missing_coverage_and_other_failure_causes(self):
        self.as_diagnostic_correction()
        original = copy.deepcopy(self.capture)
        cases = [('readGatePassed', True), ('privateRetentionPassed', False), ('proofState', 'INVALID')]
        for key, value in cases:
            with self.subTest(key=key):
                self.capture = copy.deepcopy(original)
                self.capture[key] = value
                self.seal_diagnostic()
                with self.assertRaises(ValueError):
                    self.submit()
        for key, value in [('completed', True), ('getCount', 539), ('replayErrorCount', 1), ('unadmittedEntryCount', 8)]:
            with self.subTest(key=key):
                self.capture = copy.deepcopy(original)
                self.capture['proof'][key] = value
                self.seal_diagnostic()
                with self.assertRaises(ValueError):
                    self.submit()
        self.capture = copy.deepcopy(original)
        self.capture['outcome']['value']['stage'] = 'source-restoration'
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'FAILURE_CAUSE'):
            self.submit()
        self.capture = original
        self.proof['providerStatus'] = 'SUCCESS'
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'PROVIDER_FAILURE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_diagnostic_refuses_new_clock_owner_membership_or_unclassified_differences(self):
        self.as_diagnostic_correction()
        original = copy.deepcopy(self.interpretation)
        for key, value in [('paths', [['spec', 'minReplicas']]), ('ordinal', 208), ('kindClass', 'Deployment'), ('managers', [])]:
            with self.subTest(key=key):
                self.interpretation = copy.deepcopy(original)
                self.interpretation['protectedInventoryChanges'][0][key] = value
                self.seal_diagnostic()
                with self.assertRaisesRegex(ValueError, 'CLOCK_SCOPE'):
                    self.submit()
        self.interpretation = original
        self.interpretation['materialDetails'].append({'ordinal': 230})
        self.seal_diagnostic()
        with self.assertRaisesRegex(ValueError, 'CLASSIFICATION'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fresh_method_refuses_wrong_method_source_missing_proof_and_expiry(self):
        self.as_fresh_correction()
        original = copy.deepcopy(self.proof)
        for key, value in [('kind', 'unreviewed'), ('captureSourceArchiveSha256', 'f' * 64), ('captureControlSetSha256', 'f' * 64), ('exactFiniteCorrectionVerified', False), ('originalProcessScalerReadinessPassed', False), ('zeroUnexplainedDifferences', False), ('expiresAt', self.now.isoformat().replace('+00:00', 'Z')), ('capturedAt', (self.now + datetime.timedelta(seconds=1)).isoformat().replace('+00:00', 'Z'))]:
            with self.subTest(key=key):
                self.proof = copy.deepcopy(original)
                self.proof[key] = value
                self.seal_proof()
                self.seal()
                with self.assertRaises(ValueError):
                    self.submit()
        self.proof = original
        self.seal_proof()
        self.admission['qualificationMethod'] = 'skip-unrelated-drift'
        self.seal()
        with self.assertRaisesRegex(ValueError, 'QUALIFICATION_METHOD'):
            self.submit()
        self.assertEqual(self.posts, [])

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


    def configure_fcm_phase(self, phase):
        def bind(name, value):
            target = self.repo / name
            raw = json.dumps(value).encode()
            target.write_bytes(raw)
            return {'path': str(target), 'sha256': control.digest(raw)}
        self.fcm_bind = bind
        self.fcm_phase = phase
        kind = next(k for k, value in control.FCM_KINDS.items() if value[0] == phase)
        self.admission.update(kind=kind, effectType=control.FCM_KINDS[kind][1], qualificationMethod=control.FCM_PHASE_METHOD)
        for key in ['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noLegacyWriterRollback', 'noAutomaticRetry']:
            self.admission[key] = True
        for key in ['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']:
            self.admission[key] = False
        predecessor_source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/actual-predecessor.tar.gz', 'generation': '2'}}
        predecessor = {'id': self.proof['buildId'], 'status': 'SUCCESS', 'source': predecessor_source}
        self.fcm_runtime = {'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'providerEffectsAuthorized': False, 'phoneEffectsAuthorized': False, 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noLegacyWriterRollback': True, 'candidateQualificationReviewed': True, 'candidateQualifiedValuesCanonicalSha256': '1' * 64, 'candidateQualifiedRenderCanonicalSha256': '2' * 64, 'restoreBaselineRevision': 177, 'expiresAt': (self.now + datetime.timedelta(minutes=29)).isoformat().replace('+00:00', 'Z')}
        me_docs = {'original-168.json': {'syntheticPinnedInputs': True}, 'current-manifest.json': {'syntheticPinnedManifest': True}, 'original-qualification.json': {'status': 'SUCCESS', 'fullMeJest': {'tests': 262, 'passed': 262, 'testSuites': 15}}, 'current-qualification.json': {'qualification': 'PASS', 'sourceJoin': {'exactPathAndSHA256Match': True, 'fileCount': 868}, 'allFourteenNumericGates': {str(i): 0 for i in range(14)}}, 'current-provider.json': {'id': '21ab273d-a443-4904-84b9-dc964808558c', 'status': 'SUCCESS', 'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service:fixture', 'digest': control.FCM_ME_DIGEST}]}}, 'current-me-jest.json': {'numPassedTests': 136, 'numTotalTests': 136, 'numPassedTestSuites': 5, 'numFailedTests': 0, 'numPendingTests': 0, 'numTodoTests': 0}}
        composition = {n: bind(n, v) for n, v in me_docs.items()}
        self.fcm_pin_patch = patch.object(control, 'FCM_ME_SOURCE_PINS', {n: v['sha256'] for n, v in composition.items()})
        self.fcm_pin_patch.start()
        self.addCleanup(self.fcm_pin_patch.stop)
        if phase == 'first-use':
            gate = {'preEffectGatePassed': True, 'combinedTargetQualified': True, 'serverMinor': '1.35', 'targetManifestSha256': '3' * 64, 'integratedScopeSha256': '4' * 64, 'inputSha256': '5' * 64}
            gate_binding = bind('integrated-combined-gate.safe.json', gate)
            postproof = {'schema': 'finite-hub-integrated-postproof-v1', 'passed': True, 'actualHelmRevision': 178, 'noSend': True, 'MEtemplateUnchanged': True, 'MEprocessUnchanged': True, 'entryCount': 271, 'uniqueIdentityCount': 270, 'serviceEffects': 0, 'unclassifiedChanges': 0, 'hooksExecuted': False, 'combinedGateSha256': gate_binding['sha256'], 'integratedScopeSha256': '4' * 64}
            docs = {'integrated-provider.json': bind('integrated-provider.json', predecessor), 'finite-live-postproof.safe.json': bind('finite-live-postproof.safe.json', postproof), 'integrated-combined-gate.safe.json': gate_binding, 'integrated-render.safe.json': bind('integrated-render.safe.json', {'gateInputSha256': '5' * 64, 'exactFiniteRenderScopePassed': True, 'hookExecutionAuthorized': False})}
            objects = [{'name': n, 'sha256': docs[n]['sha256'], 'generation': '7', 'size': Path(docs[n]['path']).stat().st_size} for n in ['finite-live-postproof.safe.json', 'integrated-combined-gate.safe.json', 'integrated-render.safe.json']]
            docs['finite-live-retention.safe.json'] = bind('finite-live-retention.safe.json', {'schema': 'finite-correction-live-retention-v1', 'postproofPassed': True, 'exactRetainedBytesVerified': True, 'effectState': 'POSTPROOF_PASSED_RETENTION_PENDING', 'objects': objects})
            for n in ['original43-source-proof.json', 'full-csa-proof.json', 'ownership271-proof.json']:
                docs[n] = bind(n, {'fixturePreservedOriginalOracle': True})
            self.fcm_runtime.update(baselineRevision=178, integratedBaselineTerminalSuccess=True, integratedBuildId=predecessor['id'], baselineMeDigest='sha256:457ef68fd7231c678ea41a0c8e53cd6db283f3d6375b74296533b2484ab8637d', meDigest=control.FCM_ME_DIGEST, cipherVersion='v1', keyResource='projects/687844045024/secrets/veyviz-staging-premium-cell-mobile-push-token-encryption-key/versions/1', sourceResource='projects/687844045024/secrets/veyviz-staging-premium-cell-alerts-mongo-uri/versions/7', keyPrivatelyValidated32Bytes=True, keyVersionMetadataVerified=True, temporarySourceAccessGranted=True, keyAccessGranted=True, unchangedMeRuntimeImageJoinProven=True, manifestSha256='3' * 64)
            for n, field in {'integrated-provider.json': 'integratedProviderSha256', 'finite-live-retention.safe.json': 'integratedRetentionSha256', 'finite-live-postproof.safe.json': 'integratedPostproofSha256', 'integrated-combined-gate.safe.json': 'integratedCombinedGateSha256', 'integrated-render.safe.json': 'integratedRenderSha256', 'original43-source-proof.json': 'original43SourceProofSha256', 'full-csa-proof.json': 'fullCsaProofSha256', 'ownership271-proof.json': 'ownership271ProofSha256'}.items():
                self.fcm_runtime[field] = docs[n]['sha256']
        else:
            marker = {'found': True, 'unique': True, 'state': 'target_authoritative', 'currentAuthority': 'mobile-experience', 'previousAuthority': 'alerts', 'sourceRetained': True, 'switchEnabled': True, 'tenantProofPresent': True}
            docs = {n: bind(n, v) for n, v in {'first-use-provider.json': predecessor, 'first-use-outcome.json': {'exitCode': 0, 'mutationStarted': True}, 'first-use-runtime-proof.json': {'status': 'canonical-empty-first-use-marker-proved', 'helmRevision': 179, 'meImage': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + control.FCM_ME_DIGEST, 'noSend': True, 'sourceRetained': True, 'unrelatedRuntimeStrict': True, 'cleanupStillRequired': True, 'providerDeliveryProved': False}, 'first-use-prerequisites.after.json': {'complete': True, 'helmRevisionBefore': 179, 'helmRevisionAfter': 179, 'owners': {'mobile-experience': {'facts': {'authorityMarker': marker}}}}, 'first-use-approved-admission.json': {'meDigest': control.FCM_ME_DIGEST, 'restoreBaselineRevision': 177}, 'first-use-reviewed-render.json': {'fixtureReviewedRender': True}}.items()}
            self.fcm_runtime.update(firstUseRevision=179, firstUseBuildId=predecessor['id'], registrationCapabilityEnableApproved=True, firstUseArtifactSHA256={n: v['sha256'] for n, v in docs.items()})
        names = ['dispatch.sh', 'effect-admission.cjs', phase + '-guard.cjs', phase + '-release.sh', 'successor-binding.cjs', 'control-fixtures.test.cjs', 'gate-fcm.py', 'retain-fcm.py']
        manifest = {'schema': 'fcm-after-integrated-controls-v1', 'files': [{'path': n, 'sha256': control.digest(n.encode()), 'bytes': len(n)} for n in names]}
        manifest_binding = bind('phase-controls.json', manifest)
        fcm = {'phase': phase, 'runtimeAdmission': bind('runtime-admission.json', self.fcm_runtime), 'predecessorArtifacts': docs, 'predecessorSource': predecessor_source, 'meCompositionArtifacts': composition, 'phaseControlManifest': manifest_binding, 'preEffectGate': {'phase': phase, 'stepId': control.FCM_STEPS[3], 'releaseScript': phase + '-release.sh', 'admissionScript': 'effect-admission.cjs', 'candidateArgument': '--candidate', 'fixtureCount': 17, 'requiredBeforeHelm': True, 'controlSha256': {n: control.digest(n.encode()) for n in names}}}
        self.admission['fcm'] = fcm
        self.proof = {'kind': 'mobile-fcm-conditional-phase-admission-v1', 'phase': phase, 'qualificationMethod': control.FCM_PHASE_METHOD, 'providerStatus': 'SUCCESS', 'buildId': predecessor['id'], 'phaseTargetQualified': False, 'mandatoryPreEffectGateRequired': True, 'sourceCompositionGateRequired': True, 'runtimeEffectsAuthorized': False, 'noSend': True, 'original43HookMapBound': True, 'originalFullCsaOracleRequired': True, 'complete271InventoryOracleRequired': True, 'singletonNoOverlapRequired': True, 'allPathRetentionRequired': True, 'runtimeMutations': 0, 'providerRequests': 0, 'sendRequests': 0, 'runtimeAdmissionSha256': fcm['runtimeAdmission']['sha256'], 'candidateQualifiedValuesCanonicalSha256': '1' * 64, 'candidateQualifiedRenderCanonicalSha256': '2' * 64, 'phaseControlSetSha256': manifest_binding['sha256'], 'requiredPhaseOracles': dict(control.FCM_PHASE_ORACLES[phase])}
        self.seal_proof()
        capsule = {'kind': 'mobile-fcm-phase-live-capsule-source-proof-v1', 'phase': phase, 'liveSource': self.admission['source'], 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'runtimeAdmissionSha256': fcm['runtimeAdmission']['sha256'], 'phaseControlSetSha256': manifest_binding['sha256'], 'qualificationProofSha256': self.admission['qualification']['proofSha256'], 'phaseControlsByteEqual': True, 'allOriginalProofBindingsJoined': True, 'mandatoryPhaseGateBeforeHelm': True}
        fcm['liveSourceProof'] = bind('fcm-live-source-proof.json', capsule)
        steps = [{'id': n, 'name': 'fixture-only-never-executed', 'entrypoint': 'python3', 'args': ['fixture']} for n in control.FCM_STEPS]
        for step in steps[3:]:
            step['env'] = ['FCM_PHASE=${_FCM_PHASE}']
        steps[3].update(entrypoint='bash', allowFailure=True, args=['-ceu', 'bash /workspace/dispatch.sh'])
        steps[4]['args'] = ['/workspace/retain-fcm.py']
        steps[5]['args'] = ['/workspace/gate-fcm.py']
        self.request = json.dumps({'source': self.admission['source'], 'serviceAccount': self.admission['buildServiceAccount'], 'timeout': '3600s', 'substitutions': {'_FCM_PHASE': phase}, 'steps': steps}).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest'] = {k: self.inputs[k] for k in ['uri', 'generation', 'sha256']}
        self.seal()

    def reseal_fcm_runtime(self):
        fcm = self.admission['fcm']
        fcm['runtimeAdmission'] = self.fcm_bind('runtime-admission.json', self.fcm_runtime)
        self.proof['runtimeAdmissionSha256'] = fcm['runtimeAdmission']['sha256']
        self.seal_proof()
        capsule = json.loads(Path(fcm['liveSourceProof']['path']).read_bytes())
        capsule.update(runtimeAdmissionSha256=fcm['runtimeAdmission']['sha256'], qualificationProofSha256=self.admission['qualification']['proofSha256'])
        fcm['liveSourceProof'] = self.fcm_bind('fcm-live-source-proof.json', capsule)
        self.seal()

    def configure_fcm_conditional(self, phase):
        self.configure_fcm_phase(phase)
        self.admission['qualificationMethod'] = control.FCM_CONDITIONAL_METHOD
        self.proof['qualificationMethod'] = control.FCM_CONDITIONAL_METHOD
        self.proof['mandatorySameRunGate'] = True
        self.fcm_runtime.update(candidateQualificationMethod='same-run-finite-ordered-csa-v1', mandatorySameRunGate=True, phaseTargetQualified=False, candidateQualificationReviewed=False)
        for key in ['candidateQualifiedValuesCanonicalSha256', 'candidateQualifiedRenderCanonicalSha256']:
            del self.proof[key]
            del self.fcm_runtime[key]
        fcm = self.admission['fcm']
        members = json.loads(Path(fcm['phaseControlManifest']['path']).read_bytes())
        names = control.FCM_SAME_RUN_CONTROLS
        existing = {x['path'] for x in members['files']}
        members['files'].extend({'path': n, 'sha256': control.digest(n.encode()), 'bytes': len(n)} for n in names if n not in existing)
        members['files'].append({'path': 'integrated-source-binding.json', 'sha256': 'b' * 64, 'bytes': 405})
        profile = {'schema': 'finite-fcm-same-run-gate-controls-v1', 'phases': ['first-use', 'cleanup'], 'candidateQualificationMethod': 'same-run-finite-ordered-csa-v1', 'inputSchema': 'finite-fcm-successor-ordered-input-v1', 'orderedReceiptSchema': 'finite-fcm-successor-ordered-dry-run-v1', 'phaseReceiptSchema': 'finite-fcm-phase-qualification-v1', 'entryCount': 271, 'uniqueIdentityCount': 270, 'dryRun': 'All', 'fieldValidation': 'Strict', 'mandatoryBeforeHelm': True, 'effectBoundaryRecheckRequired': True, 'integratedSourceBindingSha256': 'b' * 64, 'controlSha256': {n: control.digest(n.encode()) for n in names}}
        fcm['sameRunGateProfile'] = self.fcm_bind('gate-control-binding.json', profile)
        self.proof['sameRunGateProfileSha256'] = self.fcm_runtime['sameRunGateControlSha256'] = fcm['sameRunGateProfile']['sha256']
        members['files'].append({'path': 'gate-control-binding.json', 'sha256': fcm['sameRunGateProfile']['sha256'], 'bytes': len(Path(fcm['sameRunGateProfile']['path']).read_bytes())})
        fcm['phaseControlManifest'] = self.fcm_bind('fcm-controls.manifest.json', members)
        self.proof['phaseControlSetSha256'] = fcm['phaseControlManifest']['sha256']
        capsule = json.loads(Path(fcm['liveSourceProof']['path']).read_bytes())
        capsule.update(phaseControlSetSha256=fcm['phaseControlManifest']['sha256'], sameRunGateProfileSha256=fcm['sameRunGateProfile']['sha256'], mandatorySameRunGate=True)
        fcm['liveSourceProof'] = self.fcm_bind('fcm-live-source-proof.json', capsule)
        self.reseal_fcm_runtime()

    def configure_fcm_current(self, phase):
        self.configure_fcm_phase(phase)
        fcm = self.admission['fcm']
        method = control.FCM_CURRENT179_METHOD if phase == 'first-use' else control.FCM_CURRENT_CLEANUP_METHOD
        self.admission['qualificationMethod'] = method
        self.proof.update(kind='mobile-fcm-current-deployed-phase-admission-v1', qualificationMethod=method, finiteChangedObjectRenderRequired=True, affectedRuntimeGuardsRequired=True)
        for key in control.candidate_keys_for_finite():
            self.proof.pop(key, None)
        for key in ['candidateQualifiedValuesCanonicalSha256', 'candidateQualifiedRenderCanonicalSha256']:
            self.fcm_runtime.pop(key, None)
        self.fcm_runtime.pop('integratedBaselineTerminalSuccess', None)
        self.fcm_runtime.update(candidateQualificationReviewed=False, candidateQualificationMethod=method, phaseTargetQualified=False, mandatoryPreEffectGateRequired=True, finiteChangedObjectRenderRequired=True, affectedRuntimeGuardsRequired=True, meSourceRevision=control.FCM_NEW_ME_SOURCE, qualifiedMeBuildId='01234567-1234-1234-1234-123456789abc', meDigest='sha256:' + 'a' * 64)
        image = self.fcm_runtime['meDigest']
        provider = {'id': self.fcm_runtime['qualifiedMeBuildId'], 'status': 'SUCCESS', 'steps': [{'status': 'SUCCESS'}], 'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service:fixture', 'digest': image}]}}
        files = [{'path': 'fixture-input-' + str(i), 'sha256': 'b' * 64} for i in range(610)]
        copied = {'schema': 'generic-fcm-qualified-search-composition-v1', 'newImageQualified': False, 'productTestsRun': False, 'copiedFiles': [{'path': x['path'], 'sourceSha256': x['sha256'], 'afterSha256': x['sha256']} for x in files[:8]]}
        composition = {'new-me-provider.json': self.fcm_bind('new-me-provider.json', provider), 'new-me-source-manifest.json': self.fcm_bind('new-me-source-manifest.json', {'files': files}), 'search-composition.actual.json': self.fcm_bind('search-composition.actual.json', copied)}
        qualified = {'kind': 'fcm-generic-full-provider-qualification-v1', 'status': 'SUCCESS', 'buildId': provider['id'], 'requestedSourceRevision': control.FCM_NEW_ME_SOURCE, 'sourceGuardResolvedGitCommit': control.FCM_NEW_ME_SOURCE, 'project': 'veyviz-staging', 'region': 'asia-south1', 'configSha256': '65b4fce9a60e680d64fd8609b107b66059e3847df207bc0d4001310c664c0b5f', 'image': {'digest': image}, 'artifactRegistryDigest': image, 'sourcePinsPassed': 610, 'runtimeEffect': False, 'phoneOrProviderEffect': False, 'fullMeJest': {'sourceRevision': control.FCM_NEW_ME_SOURCE, 'success': True, 'tests': 300, 'passed': 300, 'testSuites': 16, 'passedSuites': 16, 'pending': 0, 'todo': 0}, 'fullHelm': {'sourceRevision': control.FCM_NEW_ME_SOURCE, 'tests': 240, 'passed': 240, 'failed': 0, 'skipped': 0}, 'fullHelmTapSummary': {'tests': 240, 'passed': 240, 'failed': 0, 'cancelled': 0, 'skipped': 0, 'todo': 0}, 'originalHelmFiles': ['tools/deploy/helm-runtime-chart.test.mjs', 'tools/deploy/helm-runtime-bundle-parity.test.mjs', 'tools/deploy/forensics-owner-runtime-helm.test.mjs'], 'helmFailedTestIdentities': [], 'originals': {'provider.json': {'sha256': composition['new-me-provider.json']['sha256']}}}
        for key in ['sourcePinInventoryExact', 'providerCommandsExactlyMatchSubmittedControls', 'contractsBuildPassed', 'sharedBuildPassed', 'meBuildPassed', 'originalMeSuiteInventoryExact', 'allAssertionIdentitiesRetainedFromCloudLogs', 'helmPublishedChecksumPassed', 'helmFullTapRetained']:
            qualified[key] = True
        composition['new-me-qualification.actual.json'] = self.fcm_bind('new-me-qualification.actual.json', qualified)
        search_patch = patch.object(control, 'FCM_SEARCH_COMPOSITION_SHA', composition['search-composition.actual.json']['sha256'])
        search_patch.start()
        self.addCleanup(search_patch.stop)
        fcm['meCompositionArtifacts'] = composition
        self.fcm_runtime['meCompositionArtifactSHA256'] = {n: v['sha256'] for n, v in composition.items()}
        if phase == 'first-use':
            self.fcm_runtime.update(baselineRevision=179, predecessorMethod=method, predecessorBasis=control.FCM_CURRENT179_BASIS, currentReadSourceArchiveSha256=control.FCM_CURRENT179_SOURCE_SHA, currentReadBuildId=control.FCM_CURRENT179_READ, historicalPostproofPassed=False)
            self.proof.update(buildId=control.FCM_CURRENT179_READ, predecessorBasis=control.FCM_CURRENT179_BASIS, historicalPostproofPassed=False, currentReadSourceArchiveSha256=control.FCM_CURRENT179_SOURCE_SHA)
            self.admission['qualification']['buildId'] = control.FCM_CURRENT179_READ
            fcm['predecessorSource']['storageSource']['generation'] = '1792169115964648'
            rows = []
            for name in ['alerts-service', 'analytics-service', 'api-gateway-alerts', 'api-gateway-core', 'runtime-config-controller', 'topology-service', 'mobile-experience-service', 'mqtt-bridge']:
                images = {name: 'fixture-image'}
                if name == 'mobile-experience-service':
                    images[name] = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + self.fcm_runtime['baselineMeDigest']
                rows.append({'name': name, 'generation': 1, 'observedGeneration': 1, 'desired': 1, 'ready': 1, 'available': 1, 'updated': 1, 'images': images, 'pods': [{'ready': True, 'images': images, 'imageIDs': images}]})
            maps = copy.deepcopy(control.METADATA_REPAIR_CONFIGMAPS) + [{'name': 'runtime-config-request', 'uid': 'b07d6b6b-cefc-4d19-a59f-33d3ee769548'}]
            originals = [dict(x, managedFieldsPresent=True, helmDataOwnership=[], originalSha256='c' * 64) for x in maps]
            maps = [dict(x, helmMetadataRepaired=True, managedFieldsPresent=True, helmDataOwnershipUnchanged=True, dataSha256='d' * 64, binaryDataSha256='e' * 64) for x in maps]
            values = {'current-read-provider.json': {'id': control.FCM_CURRENT179_READ, 'status': 'SUCCESS', 'source': fcm['predecessorSource']}, 'current179-verification.safe.json': {'schema': 'hub179-current-read-completion-v1', 'verificationBuildId': control.FCM_CURRENT179_READ, 'passed': True, 'currentReadinessPassed': True, 'runtimeSmokePassed': True, 'historicalPostproofPassed': False, 'runtimeMutations': 0, 'runtimeSmokeSourceBuildId': '38f70996-32bd-4137-981b-2188632760f0'}, 'current178-readiness.actual.json': {'schema': 'hub178-current-readiness-v1', 'passed': True, 'errors': [], 'historicalPostproofPassed': False, 'runtimeMutations': 0, 'release': {'version': '179', 'status': 'deployed', 'owner': 'helm'}, 'workloads': rows, 'mobilePush': {'enabled': 'false', 'providerMode': 'no-send'}, 'topology': {'host': 'analytics-service', 'port': '7001'}, 'transcoderMemory': ['1Gi'], 'configMaps': maps, 'metadataPersistedSince': 'retained-observation', 'completedAt': 'retained-completion'}, 'authentic-r6-ownership-baseline.safe.json': {'objects': originals}, 'runtime-slo.actual.json': {'suite': 'runtime-slo-security', 'results': [{'name': n, 'status': v, 'ok': True} for n, v in {'gateway-health': 200, 'gateway-deep-health': 200, 'login-page': 200, 'bff-browser-block': 403, 'query-token-rejection': 400}.items()]}, 'failed-r6-provider.json': {'id': control.METADATA_REPAIR_PREDECESSOR, 'status': 'FAILURE'}, 'failed-repair-provider.json': {'id': '38f70996-32bd-4137-981b-2188632760f0', 'status': 'FAILURE'}}
            docs = {n: self.fcm_bind(n, v) for n, v in values.items()}
            retained_names = ['current179-verification.safe.json', 'current178-readiness.actual.json', 'authentic-r6-ownership-baseline.safe.json', 'runtime-slo.actual.json']
            docs['current-read-retention.actual.json'] = self.fcm_bind('current-read-retention.actual.json', {'schema': 'hub179-current-read-retention-v1', 'runtimeMutations': 0, 'objects': [{'name': n, 'sha256': docs[n]['sha256'], 'bytes': Path(docs[n]['path']).stat().st_size, 'generation': '1'} for n in retained_names]})
            fcm['predecessorArtifacts'] = docs
            self.fcm_runtime['currentReadArtifactSHA256'] = {n: v['sha256'] for n, v in docs.items()}
        else:
            self.fcm_runtime['firstUseRevision'] = 180
            docs = fcm['predecessorArtifacts']
            first = json.loads(Path(docs['first-use-runtime-proof.json']['path']).read_bytes())
            first.update(helmRevision=180, meImage='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + image, meSourceRevision=control.FCM_NEW_ME_SOURCE)
            docs['first-use-runtime-proof.json'] = self.fcm_bind('first-use-runtime-proof.json', first)
            facts = json.loads(Path(docs['first-use-prerequisites.after.json']['path']).read_bytes())
            facts.update(helmRevisionBefore=180, helmRevisionAfter=180)
            docs['first-use-prerequisites.after.json'] = self.fcm_bind('first-use-prerequisites.after.json', facts)
            approved = {'meDigest': image, 'restoreBaselineRevision': 177, 'meSourceRevision': control.FCM_NEW_ME_SOURCE, 'qualifiedMeBuildId': self.fcm_runtime['qualifiedMeBuildId'], 'meCompositionArtifactSHA256': self.fcm_runtime['meCompositionArtifactSHA256'], 'predecessorMethod': control.FCM_CURRENT179_METHOD}
            docs['first-use-approved-admission.json'] = self.fcm_bind('first-use-approved-admission.json', approved)
            self.fcm_runtime['firstUseArtifactSHA256'] = {n: v['sha256'] for n, v in docs.items()}
        self.reseal_fcm_runtime()

    def test_fcm_current_methods_both_phase_submit_with_future_gate_unawarded(self):
        for phase in ['first-use', 'cleanup']:
            with self.subTest(phase=phase):
                self.configure_fcm_current(phase)
                self.assertFalse(self.proof['phaseTargetQualified'])
                self.assertTrue(self.submit()['submitted'])

    def configure_fcm_recovery(self):
        self.configure_fcm_current('cleanup')
        fcm = self.admission['fcm']
        docs = fcm['predecessorArtifacts']
        method = control.FCM_CURRENT_RECOVERY_METHOD
        self.admission['qualificationMethod'] = self.proof['qualificationMethod'] = method
        self.fcm_runtime.update(candidateQualificationMethod=method, predecessorMethod=method)
        self.admission['qualification']['buildId'] = self.proof['buildId'] = 'abcdef01-1234-1234-1234-123456789abc'
        self.fcm_runtime['firstUseBuildId'] = control.FCM_FAILED_FIRST_USE
        predecessor = json.loads(Path(docs['first-use-provider.json']['path']).read_bytes())
        predecessor.update(id=control.FCM_FAILED_FIRST_USE, status='FAILURE')
        docs['first-use-provider.json'] = self.fcm_bind('first-use-provider.json', predecessor)
        docs['first-use-outcome.json'] = self.fcm_bind('first-use-outcome.json', {'exitCode': 1, 'mutationStarted': True})
        pins = {n: docs[n]['sha256'] for n in control.FCM_FAILED_FIRST_USE_PINS}
        for name, value in [('FCM_FAILED_FIRST_USE_PINS', pins), ('FCM_CURRENT180_READ_SOURCE_SHA', '8' * 64)]:
            pin_patch = patch.object(control, name, value)
            pin_patch.start()
            self.addCleanup(pin_patch.stop)
        source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/recovery-read.tgz', 'generation': '2'}}
        provider = {'id': self.proof['buildId'], 'status': 'SUCCESS', 'source': source, 'steps': [{'id': n, 'status': 'SUCCESS', 'exitCode': 0, 'args': ['verify-sha256', '8' * 64]} for n in control.FCM_CURRENT180_READ_STEPS]}
        self.fcm_runtime.update(recoveryReadBuildId=provider['id'], recoveryReadSource=source, recoveryReadSourceArchiveSha256='8' * 64)
        facts = json.loads(Path(docs['first-use-prerequisites.after.json']['path']).read_bytes())
        facts.update(buildId=provider['id'], project='veyviz-staging', namespace='veyviz-staging', runtimeMutations=0, providerRequests=0)
        for role in ['alerts', 'mobile-experience']:
            owner = facts['owners'].setdefault(role, {})
            owner['runtimeIdentityStable'] = True
            owner.setdefault('facts', {}).update(status='read-complete', databaseWrites=0, appBootstrap=False, registry={'count': 0, 'versionGroupsTruncated': False})
        facts['owners']['mobile-experience']['facts'].update(flags={'enabled': False, 'providerMode': 'no-send', 'registrationAuthority': 'mobile-experience', 'migrationEnabled': True}, expoJobs=dict.fromkeys(['total', 'pending', 'due', 'sending', 'staleLease'], 0))
        docs['first-use-prerequisites.after.json'] = self.fcm_bind('first-use-prerequisites.after.json', facts)
        self.fcm_recovery = json.loads(Path(docs['first-use-runtime-proof.json']['path']).read_bytes())
        self.fcm_recovery.update(status='current180-state-reconciled', historicalWatchProved=False, originalFirstUseAccepted=False, recoveryReadOnly=True, runtimeMutations=0, providerRequests=0, fullCurrentRenderBound=True, currentEightWorkloadsBound=True, protectedImagesAndHpaBound=True, uniqueCurrentMePodBound=True, recoveryProvider=provider, recoveryReadSourceArchiveSha256='8' * 64)
        self.reseal_fcm_recovery()

    def reseal_fcm_recovery(self):
        docs = self.admission['fcm']['predecessorArtifacts']
        docs['first-use-runtime-proof.json'] = self.fcm_bind('first-use-runtime-proof.json', self.fcm_recovery)
        self.fcm_runtime['firstUseArtifactSHA256'] = {n: v['sha256'] for n, v in docs.items()}
        self.fcm_runtime['recoveryProviderSha256'] = control.digest(json.dumps(self.fcm_recovery['recoveryProvider'], sort_keys=True, separators=(',', ':')).encode())
        self.reseal_fcm_runtime()

    def test_fcm_current180_recovery_admits_only_current_cleanup_without_historical_pass(self):
        self.configure_fcm_recovery()
        control.validate_fcm_phase(self.admission, self.admission['qualification'], self.proof, 'cleanup', self.now)
        for step in self.fcm_recovery['recoveryProvider']['steps']:
            del step['exitCode']
        self.reseal_fcm_recovery()
        self.assertTrue(self.submit()['submitted'])
        self.assertFalse(self.fcm_recovery['historicalWatchProved'])
        self.assertFalse(self.fcm_recovery['originalFirstUseAccepted'])
        with self.assertRaisesRegex(ValueError, 'FCM_CURRENT_METHOD_CROSS_PHASE_REFUSED'):
            control.validate_fcm_phase(self.admission, self.admission['qualification'], self.proof, 'first-use', self.now)

    def test_fcm_current180_recovery_requires_complete_current_read_and_no_effects(self):
        self.configure_fcm_recovery()
        original = copy.deepcopy(self.fcm_recovery)
        for key, value in [('status', 'canonical-empty-first-use-marker-proved'), ('helmRevision', 181), ('historicalWatchProved', True), ('originalFirstUseAccepted', True), ('recoveryReadOnly', False), ('runtimeMutations', True), ('providerRequests', 1), ('fullCurrentRenderBound', False), ('currentEightWorkloadsBound', False), ('protectedImagesAndHpaBound', False), ('uniqueCurrentMePodBound', False), ('noSend', False), ('recoveryReadSourceArchiveSha256', '9' * 64)]:
            with self.subTest(field=key):
                self.fcm_recovery = copy.deepcopy(original)
                self.fcm_recovery[key] = value
                self.reseal_fcm_recovery()
                with self.assertRaises(ValueError):
                    self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_current180_recovery_refuses_stale_nonempty_or_send_enabled_facts(self):
        self.configure_fcm_recovery()
        docs = self.admission['fcm']['predecessorArtifacts']
        original = json.loads(Path(docs['first-use-prerequisites.after.json']['path']).read_bytes())
        for failure in ['stale-build', 'registry', 'jobs', 'send', 'migration', 'identity']:
            with self.subTest(failure=failure):
                facts = copy.deepcopy(original)
                me = facts['owners']['mobile-experience']
                if failure == 'stale-build':
                    facts['buildId'] = control.FCM_FAILED_FIRST_USE
                elif failure == 'registry':
                    facts['owners']['alerts']['facts']['registry']['count'] = 1
                elif failure == 'jobs':
                    me['facts']['expoJobs']['pending'] = 1
                elif failure == 'send':
                    me['facts']['flags']['enabled'] = True
                elif failure == 'migration':
                    me['facts']['flags']['migrationEnabled'] = False
                else:
                    me['runtimeIdentityStable'] = False
                docs['first-use-prerequisites.after.json'] = self.fcm_bind('first-use-prerequisites.after.json', facts)
                self.reseal_fcm_recovery()
                with self.assertRaises(ValueError):
                    self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_current180_recovery_requires_actual_complete_provider_and_original_failure(self):
        self.configure_fcm_recovery()
        original = copy.deepcopy(self.fcm_recovery)
        for failure in ['provider-status', 'provider-id', 'provider-source', 'missing-step', 'failed-step', 'exit-code-bool', 'exit-code-null', 'exit-code-nonzero', 'exit-code-string', 'source-pin']:
            with self.subTest(failure=failure):
                self.fcm_recovery = copy.deepcopy(original)
                provider = self.fcm_recovery['recoveryProvider']
                if failure == 'provider-status':
                    provider['status'] = 'FAILURE'
                elif failure == 'provider-id':
                    provider['id'] = control.FCM_FAILED_FIRST_USE
                elif failure == 'provider-source':
                    provider['source']['storageSource']['generation'] = '3'
                elif failure == 'missing-step':
                    provider['steps'].pop()
                elif failure == 'failed-step':
                    provider['steps'][2]['status'] = 'FAILURE'
                elif failure.startswith('exit-code-'):
                    provider['steps'][2]['exitCode'] = {'exit-code-bool': True, 'exit-code-null': None, 'exit-code-nonzero': 1, 'exit-code-string': '0'}[failure]
                else:
                    provider['steps'][0]['args'] = ['wrong-source']
                self.reseal_fcm_recovery()
                with self.assertRaises(ValueError):
                    self.submit()
        self.fcm_recovery = original
        docs = self.admission['fcm']['predecessorArtifacts']
        docs['first-use-outcome.json'] = self.fcm_bind('first-use-outcome.json', {'exitCode': 0, 'mutationStarted': True})
        self.reseal_fcm_recovery()
        with self.assertRaisesRegex(ValueError, 'FCM_RECOVERY_ORIGINAL_FAILURE_BYTES_REQUIRED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_current_methods_missing_gate_future_pass_and_crossphase_refuse(self):
        self.configure_fcm_current('first-use')
        original = copy.deepcopy(self.fcm_runtime)
        for key, value in [('affectedRuntimeGuardsRequired', False), ('finiteChangedObjectRenderRequired', False), ('candidateQualificationReviewed', True), ('phaseTargetQualified', True), ('candidateQualifiedValuesCanonicalSha256', 'e' * 64), ('historicalPostproofPassed', True), ('meDigest', control.FCM_ME_DIGEST)]:
            self.fcm_runtime = copy.deepcopy(original)
            self.fcm_runtime[key] = value
            self.reseal_fcm_runtime()
            with self.assertRaises(ValueError):
                self.submit()
        self.fcm_runtime = original
        self.proof['originalFullCsaOracleRequired'] = True
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.proof.pop('originalFullCsaOracleRequired')
        self.admission['qualificationMethod'] = control.FCM_CURRENT_CLEANUP_METHOD
        self.proof['qualificationMethod'] = control.FCM_CURRENT_CLEANUP_METHOD
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_current_methods_actual_qualification_and_source_failure_refuse(self):
        self.configure_fcm_current('cleanup')
        self.fcm_runtime['meSourceRevision'] = 'f' * 40
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.fcm_runtime['meSourceRevision'] = control.FCM_NEW_ME_SOURCE
        fcm = self.admission['fcm']
        q = json.loads(Path(fcm['meCompositionArtifacts']['new-me-qualification.actual.json']['path']).read_bytes())
        q['fullMeJest']['pending'] = 1
        fcm['meCompositionArtifacts']['new-me-qualification.actual.json'] = self.fcm_bind('new-me-qualification.actual.json', q)
        self.fcm_runtime['meCompositionArtifactSHA256'] = {n: v['sha256'] for n, v in fcm['meCompositionArtifacts'].items()}
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_current_cleanup_preserves_actual_marker_and_first_use_image_source(self):
        self.configure_fcm_current('cleanup')
        fcm = self.admission['fcm']
        first = json.loads(Path(fcm['predecessorArtifacts']['first-use-runtime-proof.json']['path']).read_bytes())
        first['meSourceRevision'] = '0' * 40
        fcm['predecessorArtifacts']['first-use-runtime-proof.json'] = self.fcm_bind('first-use-runtime-proof.json', first)
        self.fcm_runtime['firstUseArtifactSHA256'] = {n: v['sha256'] for n, v in fcm['predecessorArtifacts'].items()}
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_conditional_both_phases_submit_only_required_future_gate(self):
        for phase in ['first-use', 'cleanup']:
            with self.subTest(phase=phase):
                self.configure_fcm_conditional(phase)
                self.assertFalse(self.proof['phaseTargetQualified'])
                self.assertFalse(self.fcm_runtime['candidateQualificationReviewed'])
                self.assertTrue(self.submit()['submitted'])
                self.assertEqual(self.posts[-1], self.request)

    def test_fcm_conditional_missing_gate_or_future_pass_refuses(self):
        self.configure_fcm_conditional('first-use')
        original = copy.deepcopy(self.fcm_runtime)
        for key, value in [('mandatorySameRunGate', False), ('phaseTargetQualified', True), ('candidateQualificationReviewed', True), ('candidateQualifiedValuesCanonicalSha256', 'f' * 64), ('candidateQualifiedRenderCanonicalSha256', 'e' * 64), ('sameRunGateControlSha256', '0' * 64)]:
            self.fcm_runtime = copy.deepcopy(original)
            self.fcm_runtime[key] = value
            self.reseal_fcm_runtime()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_conditional_requires_actual_successful_predecessor(self):
        self.configure_fcm_conditional('first-use')
        self.fcm_runtime['baselineRevision'] = 177
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.fcm_runtime['baselineRevision'] = 178
        fcm = self.admission['fcm']
        provider = json.loads(Path(fcm['predecessorArtifacts']['integrated-provider.json']['path']).read_bytes())
        provider['status'] = 'FAILURE'
        fcm['predecessorArtifacts']['integrated-provider.json'] = self.fcm_bind('integrated-provider.json', provider)
        self.fcm_runtime['integratedProviderSha256'] = fcm['predecessorArtifacts']['integrated-provider.json']['sha256']
        self.reseal_fcm_runtime()
        with self.assertRaisesRegex(ValueError, 'SUCCESSFUL_EXACT_PREDECESSOR'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_conditional_profile_source_crosskind_send_payload_and_lease_refuse(self):
        self.configure_fcm_conditional('cleanup')
        original = copy.deepcopy(self.admission)
        for key, value in [('sendAuthorized', True), ('secretPayload', 'fixture-not-a-secret'), ('effectType', control.FCM_KINDS['mobile-fcm-first-use-cloud-submission-v1'][1]), ('startNotAfter', self.now.isoformat().replace('+00:00', 'Z'))]:
            self.admission = copy.deepcopy(original)
            self.admission[key] = value
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.admission = original
        self.admission['fcm']['sameRunGateProfile']['sha256'] = '0' * 64
        self.seal()
        with self.assertRaises(ValueError):
            self.submit()
        for missing in [False, True]:
            self.configure_fcm_conditional('cleanup')
            fcm = self.admission['fcm']
            manifest = json.loads(Path(fcm['phaseControlManifest']['path']).read_bytes())
            if missing:
                manifest['files'] = [x for x in manifest['files'] if x['path'] != 'integrated-source-binding.json']
            else:
                next(x for x in manifest['files'] if x['path'] == 'integrated-source-binding.json')['sha256'] = '0' * 64
            fcm['phaseControlManifest'] = self.fcm_bind('fcm-controls.manifest.json', manifest)
            self.proof['phaseControlSetSha256'] = fcm['phaseControlManifest']['sha256']
            capsule = json.loads(Path(fcm['liveSourceProof']['path']).read_bytes())
            capsule['phaseControlSetSha256'] = fcm['phaseControlManifest']['sha256']
            fcm['liveSourceProof'] = self.fcm_bind('fcm-live-source-proof.json', capsule)
            self.reseal_fcm_runtime()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_first_use_and_cleanup_preview_remain_control_only(self):
        for phase in ['first-use', 'cleanup']:
            with self.subTest(phase=phase):
                self.configure_fcm_phase(phase)
                self.inputs['execute'] = False
                self.assertTrue(self.submit()['preview'])
                self.assertEqual(self.posts, [])
                self.assertTrue(all(row[0] == 'git' for row in self.calls))

    def test_fcm_two_explicit_kinds_submit_once_without_rewriting_request(self):
        for phase in ['first-use', 'cleanup']:
            with self.subTest(phase=phase):
                self.configure_fcm_phase(phase)
                self.assertTrue(self.submit()['submitted'])
                self.assertEqual(self.posts[-1], self.request)
                with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
                    self.submit()
        self.assertEqual(len(self.posts), 2)

    def test_fcm_future_candidate_missing_gate_crosskind_and_payload_refuse(self):
        self.configure_fcm_phase('first-use')
        original = copy.deepcopy(self.admission)
        for key, value in [('effectType', control.FCM_KINDS['mobile-fcm-bootstrap-cleanup-cloud-submission-v1'][1]), ('qualificationMethod', control.DIAGNOSTIC_CORRECTION), ('sendAuthorized', True), ('providerEffectsAuthorized', True), ('secretPayload', 'fixture-only-never-a-secret')]:
            self.admission = copy.deepcopy(original)
            self.admission[key] = value
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.admission = original
        self.fcm_runtime['candidateQualificationReviewed'] = False
        self.reseal_fcm_runtime()
        with self.assertRaisesRegex(ValueError, 'ACTUAL_CANDIDATE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_stale_predecessor_unqualified_image_numeric_refs_and_lease_refuse(self):
        self.configure_fcm_phase('first-use')
        original = copy.deepcopy(self.fcm_runtime)
        changes = [('baselineRevision', 177), ('meDigest', 'sha256:' + 'f' * 64), ('sourceResource', 'projects/687844045024/secrets/veyviz-staging-premium-cell-alerts-mongo-uri/versions/latest'), ('keyResource', 'projects/687844045024/secrets/veyviz-staging-premium-cell-mobile-push-token-encryption-key/versions/latest'), ('expiresAt', self.now.isoformat().replace('+00:00', 'Z'))]
        for key, value in changes:
            self.fcm_runtime = copy.deepcopy(original)
            self.fcm_runtime[key] = value
            self.reseal_fcm_runtime()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_cleanup_requires_exact_durable_marker_and_original_set(self):
        self.configure_fcm_phase('cleanup')
        self.fcm_runtime['firstUseRevision'] = 178
        self.reseal_fcm_runtime()
        with self.assertRaises(ValueError):
            self.submit()
        self.fcm_runtime['firstUseRevision'] = 179
        self.reseal_fcm_runtime()
        fcm = self.admission['fcm']
        marker_doc = json.loads(Path(fcm['predecessorArtifacts']['first-use-prerequisites.after.json']['path']).read_bytes())
        marker_doc['owners']['mobile-experience']['facts']['authorityMarker']['found'] = False
        fcm['predecessorArtifacts']['first-use-prerequisites.after.json'] = self.fcm_bind('first-use-prerequisites.after.json', marker_doc)
        self.fcm_runtime['firstUseArtifactSHA256'] = {n: v['sha256'] for n, v in fcm['predecessorArtifacts'].items()}
        self.reseal_fcm_runtime()
        with self.assertRaisesRegex(ValueError, 'DURABLE_MARKER'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_request_secret_payload_phase_or_retention_bypass_refuse(self):
        self.configure_fcm_phase('first-use')
        original = json.loads(self.request)
        for change in ['payload', 'phase', 'retention', 'extra-step']:
            request = copy.deepcopy(original)
            if change == 'payload':
                request['availableSecrets'] = {'fixture': 'not-authorized'}
            elif change == 'phase':
                request['substitutions']['_FCM_PHASE'] = 'cleanup'
            elif change == 'retention':
                request['steps'][3]['allowFailure'] = False
            else:
                request['steps'].append({'id': 'unreviewed', 'name': 'fixture-never-executed'})
            self.request = json.dumps(request).encode()
            self.inputs['sha256'] = control.digest(self.request)
            self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_fcm_uncertain_post_keeps_phase_intent_and_never_retries(self):
        self.configure_fcm_phase('first-use')
        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
            with self.assertRaises(RuntimeError):
                control.submit(self.inputs, self.repo, run=self.run_command, send=lambda *_: (_ for _ in ()).throw(RuntimeError('fixture-network-refusal')), now=lambda: self.now)
        self.assertTrue((self.repo / 'canonical-fcm-first-use-submission.intent.actual.json').is_file())
        self.assertFalse((self.repo / 'canonical-fcm-first-use-submission.operation.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(self.posts, [])


    def current_metadata_repair_file(self, name, value):
        raw = json.dumps(value).encode()
        path = self.repo / name
        path.write_bytes(raw)
        return {'path': str(path), 'sha256': control.digest(raw)}

    def as_current_metadata_repair(self):
        flags = dict.fromkeys(control.METADATA_REPAIR_FLAGS, True)
        source_member = {'path': 'repair.py', 'sha256': control.digest(b'fixture-only'), 'bytes': len(b'fixture-only')}
        policy = {'kind': 'current-hub-three-configmap-metadata-policy-v1', 'currentRevision': 178, 'targetRevision': 179, 'controllerImage': control.GATE_IMAGES['controller'], 'configMaps': copy.deepcopy(control.METADATA_REPAIR_CONFIGMAPS), 'manifestSha256': '8' * 64, 'sourceBindings': [source_member], **flags}
        policy_binding = self.current_metadata_repair_file('metadata-repair-policy.json', policy)
        policy_member = {'path': 'metadata-repair-policy.json', 'sha256': policy_binding['sha256'], 'bytes': len(Path(policy_binding['path']).read_bytes())}
        source = {'kind': 'current-hub-metadata-repair-source-proof-v1', 'liveSource': self.admission['source'], 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'metadataRepairPolicySha256': policy_binding['sha256'], 'controlFiles': [source_member, policy_member]}
        source_binding = self.current_metadata_repair_file('metadata-repair-source-proof.json', source)
        provider = self.current_metadata_repair_file('r6-provider.json', {'id': control.METADATA_REPAIR_PREDECESSOR, 'status': 'FAILURE'})
        outcome = self.current_metadata_repair_file('r6-outcome.json', {'schema': 'finite-correction-runner-outcome-v1', 'stage': 'finite-postproof', 'exitCode': 2, 'helmDispatched': 1, 'postproofPassed': 0, 'state': 'EFFECT_OUTCOME_UNCERTAIN', 'automaticRetry': False})
        combined = self.current_metadata_repair_file('r6-combined.json', {'schema': 'finite-hub-combined-ordered-gate-v1', 'preEffectGatePassed': True, 'combinedTargetQualified': True, 'targetManifestSha256': policy['manifestSha256']})
        self.admission.update(kind=control.METADATA_REPAIR_KIND, effectType=control.METADATA_REPAIR_EFFECT, qualificationMethod=control.METADATA_REPAIR_METHOD, currentRevision=178, targetRevision=179, controllerImage=control.GATE_IMAGES['controller'], configMaps=copy.deepcopy(control.METADATA_REPAIR_CONFIGMAPS), metadataRepairPolicy=policy_binding, metadataRepairSourceProof=source_binding, **flags)
        self.admission['qualification']['buildId'] = control.METADATA_REPAIR_PREDECESSOR
        self.proof = {'kind': 'current-hub-metadata-repair-admission-proof-v1', 'buildId': control.METADATA_REPAIR_PREDECESSOR, 'providerStatus': 'FAILURE', 'historicalPostproofPassed': False, 'helmWaitCompleted': True, 'effectStage': 'finite-postproof', 'currentRevision': 178, 'targetRevision': 179, 'predecessorProvider': provider, 'predecessorOutcome': outcome, 'predecessorCombinedGate': combined, 'mandatoryCurrentGuardRequired': True, 'mandatoryPostRepairProofRequired': True, 'futureGuardPassed': False, 'metadataRepairPolicySha256': policy_binding['sha256'], 'metadataRepairSourceProofSha256': source_binding['sha256']}
        self.seal_proof()
        self.seal()

    def test_current_hub_metadata_repair_exact_contract_and_one_shot(self):
        self.as_current_metadata_repair()
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-current-hub-metadata-repair-submission.intent.actual.json').is_file())
        self.assertTrue((self.repo / 'canonical-current-hub-metadata-repair-submission.operation.actual.json').is_file())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(len(self.posts), 1)

    def test_current_hub_metadata_repair_closed_scope_and_protection_refusals(self):
        self.as_current_metadata_repair()
        for key, value in [('currentRevision', 177), ('targetRevision', 180), ('currentRevision', True), ('controllerImage', 'wrong'), ('configMaps', control.METADATA_REPAIR_CONFIGMAPS + [{'name': 'fourth', 'uid': 'wrong'}]), ('configMaps', [{'name': 'runtime-config-mqtt-acl', 'uid': 'wrong'}]), ('effectScope', 'gate-functional-v1'), ('sendAuthorized', True)] + [(key, False) for key in control.METADATA_REPAIR_FLAGS]:
            with self.subTest(key=key):
                changed = copy.deepcopy(self.admission)
                changed[key] = value
                with self.assertRaises(ValueError):
                    control.validate(self.inputs, changed, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_current_hub_metadata_repair_original_failure_and_source_joins(self):
        self.as_current_metadata_repair()
        original = copy.deepcopy(self.proof)
        for key, value in [('providerStatus', 'SUCCESS'), ('buildId', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'), ('historicalPostproofPassed', True), ('helmWaitCompleted', False), ('futureGuardPassed', True), ('mandatoryCurrentGuardRequired', False), ('mandatoryPostRepairProofRequired', False), ('metadataRepairPolicySha256', '1' * 64), ('metadataRepairSourceProofSha256', '1' * 64)]:
            with self.subTest(key=key):
                self.proof = copy.deepcopy(original)
                self.proof[key] = value
                self.seal_proof()
                self.seal()
                with self.assertRaises(ValueError):
                    self.submit()
        self.proof = original
        self.seal_proof()
        combined = control.fcm_bound(self.proof['predecessorCombinedGate'])
        combined['targetManifestSha256'] = '9' * 64
        self.proof['predecessorCombinedGate'] = self.current_metadata_repair_file('r6-combined.json', combined)
        self.seal_proof()
        self.seal()
        with self.assertRaisesRegex(ValueError, 'ACTUAL_TARGET_MANIFEST'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_current_hub_metadata_repair_no_build_secret_or_automatic_retry(self):
        self.as_current_metadata_repair()
        original = self.request
        for key, value in [('images', ['unapproved']), ('availableSecrets', {'secretManager': ['unapproved']})]:
            changed = json.loads(original)
            changed[key] = value
            self.request = json.dumps(changed).encode()
            self.inputs['sha256'] = control.digest(self.request)
            self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
            self.seal()
            with self.assertRaisesRegex(ValueError, 'BUILD_OR_SECRET'):
                self.submit()
        self.request = original
        self.inputs['sha256'] = control.digest(original)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.seal()
        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
            with self.assertRaises(TimeoutError):
                control.submit(self.inputs, self.repo, run=self.run_command, send=lambda *_: (_ for _ in ()).throw(TimeoutError('fixture-only')), now=lambda: self.now)
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(self.posts, [])


    def fresh_fixture(self, phase='enable', completed_cleanup=False, readonly_postproof=False):
        if not hasattr(self, 'fresh_base_admission'):
            self.fresh_base_admission = copy.deepcopy(self.admission)
        self.admission = copy.deepcopy(self.fresh_base_admission)
        stamp = lambda seconds: (self.now + datetime.timedelta(seconds=seconds)).isoformat().replace('+00:00', 'Z')
        self.fresh_docs = {}
        self.fresh_raw = {}
        policy = dict(tenantId='tenant-fixture', registrationId='sha256:' + 'b' * 64, eventId='event-fixture', cameraId='camera-fixture', principalId='principal-fixture', sessionIdHash='sha256:' + 'c' * 64, expiresAt=stamp(1800))
        provider = {'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'steps': [{'status': 'SUCCESS'}]}
        self.fresh_docs.update({
            'cleanup-provider.json': dict(provider, id='cleanup-fixture'),
            'cleanup-outcome.json': {'exitCode': 0, 'mutationStarted': True},
            'cleanup-runtime-proof.json': {'status': 'cleanup-and-no-send-registration-capability-proved', 'helmRevision': 181, 'providerMode': 'no-send', 'pushEnabled': True, 'markerRetained': True, 'sourceFileAndCsiRemoved': True, 'keyFileVersionAndAllImagesRetained': True},
            'actor-evidence.json': {'fixture': 'operator-reviewed actor original'},
            'handset-evidence.json': {'fixture': 'operator-reviewed controlled handset original'},
            'fresh-event-policy.json': policy,
            'values.before.json': {'mobileApi': {'pushEnabled': True, 'pushRegistrationAuthority': 'mobile-experience', 'pushRegistrationMigrationEnabled': False, 'pushRegistrationMigrationEmptyOnly': False, 'pushProviderMode': 'no-send' if phase == 'enable' else 'expo', 'pushDispatchScope': '' if phase == 'enable' else 'restricted-trial'}},
            'release-metadata.before.json': {'revision': 181 if phase == 'enable' else 182, 'status': 'deployed', 'applyMethod': 'csa'},
        })
        self.fresh_raw.update({'manifest.before.yaml': b'fixture manifest\n', 'hooks.before.yaml': b'fixture hooks\n', 'chart.before.tar': b'fixture archive independently raw-pinned'})
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w:gz') as archive:
            for name in ['read-samsung-metadata.cjs', 'metadata-read.sdk.py', 'sdk-exec-once.py']:
                info = tarfile.TarInfo(name); info.size = len(name.encode())
                archive.addfile(info, io.BytesIO(name.encode()))
        self.fresh_raw['registration-source.tar.gz'] = stream.getvalue()
        storage = {'bucket': 'veyviz-staging-release-evidence', 'object': 'private/metadata.tar.gz', 'generation': '42'}
        self.fresh_docs['registration-provider.json'] = dict(provider, id='metadata-fixture', source={'storageSource': copy.deepcopy(storage)}, sourceProvenance={'resolvedStorageSource': copy.deepcopy(storage)})
        self.fresh_docs['registration-metadata.json'] = {'schema': 'samsung-fcm-canonical-metadata-v1', 'status': 'CANDIDATES_ONLY', 'readyToSend': False, 'databaseWrites': 0, 'runtimeMutations': 0, 'providerRequests': 0, 'sendRequests': 0, 'metadataOnly': True, 'registrationMatchCountBounded': 1, 'authorityMarkerValid': True, 'uniqueDeliveryIndexPresent': True, 'completedAt': stamp(0), 'registration': {**{k: policy[k] for k in ['tenantId', 'registrationId', 'principalId', 'sessionIdHash']}, 'platform': 'android', 'appVersion': '0.1.0', 'expiresAt': stamp(1800)}}
        self.fresh_docs['registration-selector.json'] = {**{k: policy[k] for k in ['tenantId', 'principalId', 'sessionIdHash']}, 'schema': 'samsung-fcm-metadata-selector-v1', 'appVersion': '0.1.0'}
        self.fresh_docs['registration-executor.json'] = {'schema': 'samsung-fcm-metadata-executor-v1', 'exitCode': 0, 'project': 'veyviz-staging', 'cloudBuildId': 'metadata-fixture', 'image': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + control.FRESH_TRIAL_IMAGE, 'imageID': 'docker-pullable://fixture@' + control.FRESH_TRIAL_IMAGE, 'container': 'mobile-experience-service', 'podBefore': {'uid': 'pod-fixture'}, 'podAfter': {'uid': 'pod-fixture'}, 'storageSource': storage, 'readerSHA256': control.digest(b'read-samsung-metadata.cjs')}
        executor = self.fresh_docs['registration-executor.json']
        executor.update(podUID='pod-fixture', databaseWrites=0, runtimeMutations=0, providerRequests=0, sendRequests=0)
        executor['podBefore'] = {'podUIDSHA256': control.digest(b'pod-fixture'), 'imageID': executor['imageID'], 'containerSpecSHA256': 'e' * 64, 'restartCount': 0}
        executor['podAfter'] = copy.deepcopy(executor['podBefore'])
        metadata_step = {'name': 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae', 'entrypoint': 'python3', 'args': ['metadata-read.sdk.py'], 'env': ['BUILD_ID=$BUILD_ID', 'METADATA_ADMISSION_URI=gs://veyviz-staging-release-evidence/private/admission.json', 'METADATA_ADMISSION_GENERATION=1', 'METADATA_ADMISSION_SHA256=' + 'a' * 64]}
        self.fresh_docs['registration-request.json'] = {'source': {'storageSource': storage}, 'serviceAccount': 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com', 'timeout': '300s', 'options': {'logging': 'CLOUD_LOGGING_ONLY'}, 'steps': [metadata_step]}
        actual_step = copy.deepcopy(metadata_step); actual_step['env'][0] = 'BUILD_ID=metadata-fixture'; actual_step['status'] = 'SUCCESS'
        self.fresh_docs['registration-provider.json']['steps'] = [actual_step]
        runtime = {'kind': 'fcm-fresh-event-trial-runtime-v1', 'phase': phase, 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'soleHelmEffectOwner': True, 'noParallelBootstrapOrManualWriter': True, 'noAutomaticRetry': True, 'automaticProviderDispatchAuthorized': phase == 'enable', 'directProviderRequestsAuthorized': False, 'phoneEffectsAuthorized': False, 'meDigest': control.FRESH_TRIAL_IMAGE, 'meSourceRevision': control.FCM_NEW_ME_SOURCE, 'cleanupBuildId': 'cleanup-fixture', 'cleanupRevision': 181, 'baseRevision': 181 if phase == 'enable' else 182, 'policy': policy, 'policySecretResource': 'projects/veyviz-staging/secrets/fixture-policy/versions/1', 'chartSha256': 'd' * 64}
        render = {'kind': 'fcm-fresh-event-trial-render-policy-v1', 'phase': phase, 'allowedChanges': copy.deepcopy(control.FRESH_TRIAL_CHANGES), 'candidateQualified': False, 'helmTimeoutSeconds': 600, 'postproofReserveSeconds': 120, 'eventConfirmationReserveSeconds': 180 if phase == 'enable' else 0}
        render.update(dict.fromkeys(['mandatoryPreEffectGateRequired', 'fixturesBeforeHelmRequired', 'preserveAllOtherDocuments', 'preserveAllHooks', 'preserveNonPolicySecretReferences', 'clientSideApply', 'noHooks', 'noForce', 'allPathRetentionRequired'], True))
        trial = {'phase': phase, 'runtimeAdmission': {}, 'artifacts': {}, 'meCompositionArtifacts': {}, 'controlManifest': {}, 'liveSourceProof': {}, 'renderPolicy': {}}
        runtime.update(noLegacyWriterRollback=True, noHooks=True, clientSideApply=True, noForce=True, providerEffectsAuthorized=phase == 'enable', sendAuthorized=phase == 'enable', candidateQualificationReviewed=False, phaseTargetQualified=False, expiresAt=stamp(1800), helmTimeoutSeconds=600, postproofReserveSeconds=120, eventConfirmationReserveSeconds=180 if phase == 'enable' else 0, eventWindow={'notBefore': stamp(0), 'notAfter': stamp(1800)}, qualifiedMeBuildId='qualified-me-fixture', meCompositionArtifactSHA256={})
        self.admission.update(kind=control.FRESH_TRIAL_KIND, effectType=control.FRESH_TRIAL_EFFECT, qualificationMethod=control.FRESH_TRIAL_METHOD, soleHelmEffectOwner=True, noParallelBootstrapOrManualWriter=True, noAutomaticRetry=True, providerEffectsAuthorized=phase == 'enable', sendAuthorized=phase == 'enable', phoneEffectsAuthorized=False, freshTrial=trial, issuedAt=stamp(0), startNotAfter=stamp(1200), completeNotAfter=stamp(1800))
        self.fresh_runtime, self.fresh_render = runtime, render
        sdk = 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
        shell = 'mcr.microsoft.com/powershell@sha256:042240d57ec9e47e511033b92625a8d95875ee5860af3015992c248b58a8be81'
        steps = [{'id': name, 'name': shell if i == 3 else sdk, 'entrypoint': 'bash' if i in [1, 3] else 'python3', 'args': ['fixture-never-executed'], 'env': ['FCM_PHASE=${_FCM_PHASE}'] if i >= 3 else []} for i, name in enumerate(control.FCM_STEPS)]
        steps[3].update(args=['/workspace/dispatch.sh'], allowFailure=True)
        steps[4]['args'] = ['/workspace/retain-fcm.py']; steps[5]['args'] = ['/workspace/gate-fcm.py']
        self.fresh_request = {'source': self.admission['source'], 'serviceAccount': self.admission['buildServiceAccount'], 'timeout': '1800s', 'substitutions': {'_FCM_PHASE': 'trial-' + phase}, 'steps': steps}
        if completed_cleanup:
            original = control.FRESH_TRIAL_INCOMPLETE_CLEANUP
            runtime['cleanupBuildId'] = original
            self.fresh_docs['cleanup-provider.json'].update(id=original, status='FAILURE')
            self.fresh_docs['cleanup-outcome.json']['exitCode'] = 2
            post_source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/postproof-fixture.tar.gz', 'generation': '1'}}
            post = {'id': '12345678-1234-1234-1234-123456789abc', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': post_source, 'steps': [{'id': n, 'status': 'SUCCESS', 'args': ['8' * 64]} for n in control.FRESH_TRIAL_POSTPROOF_STEPS]}
            self.fresh_docs['cleanup-runtime-proof.json'].update(independentPostproof=True, originalCleanupBuildId=original, originalCleanupAccepted=False, postproofProvider=post, postproofSource=copy.deepcopy(post_source), postproofSourceArchiveSha256='8' * 64, historicalJobsContinuityProved=False, runtimeMutations=0, providerRequests=0, sendRequests=0, **dict.fromkeys(['fullCurrentRenderBound', 'currentEightWorkloadsBound', 'protectedImagesAndHpaBound', 'oldTargetPodUidsAbsent', 'actualRestoreBaselineStrategyAndHpaRestored', 'gatewayChangesNonceOnly', 'currentJobsInspected', 'noActiveBootstrapJobs'], True))
            pins = {n: control.digest(json.dumps(self.fresh_docs[n]).encode()) for n in control.FRESH_TRIAL_CLEANUP_FAILURE_PINS}
            for name, value in [('FRESH_TRIAL_CLEANUP_FAILURE_PINS', pins), ('FRESH_TRIAL_POSTPROOF_SOURCE_SHA', '8' * 64)]:
                pin_patch = patch.object(control, name, value)
                pin_patch.start()
                self.addCleanup(pin_patch.stop)
        if readonly_postproof:
            runtime.update(cleanupRevision=182, baseRevision=182 if phase == 'enable' else 183)
            self.fresh_docs['release-metadata.before.json']['revision'] = runtime['baseRevision']
            post_source = {'storageSource': {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/mobile-current182-read-' + '7' * 64 + '.tar.gz', 'generation': '1'}}
            post_id = '12345678-1234-1234-1234-123456789abc'
            runtime['cleanupBuildId'] = post_id
            self.fresh_docs['cleanup-provider.json'].update(id=post_id, source=post_source, steps=[{'id': n, 'status': 'SUCCESS', 'args': ['7' * 64]} for n in control.FRESH_TRIAL_IMAGE_POSTPROOF_STEPS])
            self.fresh_docs['cleanup-provider.json']['steps'][0]['args'] = ['/workspace/verify-current182-source.py', '8' * 64]
            self.fresh_docs['cleanup-outcome.json'].update(exitCode=0, mutationStarted=False)
            proof = self.fresh_docs['cleanup-runtime-proof.json']
            proof.update(helmRevision=182, readOnlyPostproof=True, mutationStarted=False, postproofBuildId=post_id, postproofSource=copy.deepcopy(post_source), postproofSourceArchiveSha256='7' * 64, originalImageUpdateBuildId='7f6ea8b8-34c0-4117-91f2-4144d615266f', originalImageUpdateAccepted=False, historicalPostproofPassed=False, originalImageUpdateSourceArchiveSha256='97a77d4d56057cbec3726c693173f79462f819471a46ce06d66915a33651049c', meImage='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mobile-experience-service@' + control.FRESH_TRIAL_IMAGE, meSourceRevision=control.FCM_NEW_ME_SOURCE, runtimeMutations=0, providerRequests=0, sendRequests=0, **dict.fromkeys(['fullCurrentRenderBound', 'currentEightWorkloadsBound', 'protectedImagesAndHpaBound', 'chartContentExactIgnoringModtime', 'chartModtimeOnlyDifference'], True))
            pins = {}
            originals = {'originalImageUpdateProvider': {'id': proof['originalImageUpdateBuildId'], 'status': 'FAILURE', 'projectId': 'veyviz-staging'}, 'originalImageUpdateOutcome': {'exitCode': 2, 'mutationStarted': True, 'stage': 'ACTUAL_POSTPROOF'}}
            for key, value in originals.items():
                raw = json.dumps(value).encode(); pins[key] = control.digest(raw)
                proof[key] = {'rawBase64': base64.b64encode(raw).decode(), 'sha256': pins[key]}
            for name, value in [('FRESH_TRIAL_IMAGE_FAILURE_PINS', pins), ('FRESH_TRIAL_IMAGE_POSTPROOF_SOURCE_SHA', '7' * 64)]:
                pin_patch = patch.object(control, name, value); pin_patch.start(); self.addCleanup(pin_patch.stop)
        self.fresh_seal()

    def fresh_seal(self, restore_change=None):
        def bind(name, value):
            raw = value if isinstance(value, bytes) else json.dumps(value).encode()
            path = self.repo / name; path.write_bytes(raw)
            return {'path': str(path), 'sha256': control.digest(raw)}
        trial = self.admission['freshTrial']; artifacts = trial['artifacts']
        for name in ['actor-evidence.json', 'handset-evidence.json']:
            artifacts[name] = bind(name, self.fresh_docs[name])
        for key, name in [('actorEvidenceSha256', 'actor-evidence.json'), ('handsetEvidenceSha256', 'handset-evidence.json')]:
            self.fresh_docs['registration-metadata.json'][key] = artifacts[name]['sha256']
            self.fresh_docs['registration-selector.json'][key] = artifacts[name]['sha256']
            self.fresh_docs['registration-executor.json'][key.replace('Sha256', 'SHA256')] = artifacts[name]['sha256']
        for name, value in {**self.fresh_raw, **self.fresh_docs}.items():
            if name != 'registration-executor.json': artifacts[name] = bind(name, value)
        self.fresh_docs['registration-metadata.json']['selectorSha256'] = artifacts['registration-selector.json']['sha256']
        artifacts['registration-metadata.json'] = bind('registration-metadata.json', self.fresh_docs['registration-metadata.json'])
        executor = self.fresh_docs['registration-executor.json']
        executor.update(resultSHA256=artifacts['registration-metadata.json']['sha256'], sourceArchiveSHA256=artifacts['registration-source.tar.gz']['sha256'], selectorSHA256=artifacts['registration-selector.json']['sha256'])
        artifacts['registration-executor.json'] = bind('registration-executor.json', executor)
        runtime = self.fresh_runtime
        runtime.update(privateInputSHA256={k: v['sha256'] for k, v in artifacts.items()}, policySha256=artifacts['fresh-event-policy.json']['sha256'], manifestSha256=artifacts['manifest.before.yaml']['sha256'], hooksSha256=artifacts['hooks.before.yaml']['sha256'], valuesCanonicalSha256=control.digest(json.dumps(self.fresh_docs['values.before.json'], sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()))
        if trial['phase'] == 'restore':
            previous = {'enable-provider.json': {'projectId': 'veyviz-staging', 'id': 'enable-fixture', 'status': 'SUCCESS', 'steps': [{'status': 'SUCCESS'}]}, 'enable-outcome.json': {'exitCode': 0, 'mutationStarted': True}, 'enable-runtime-proof.json': {'kind': 'fcm-fresh-event-trial-runtime-proof-v1', 'phase': 'enable', 'status': 'restricted-trial-enabled', 'helmRevision': runtime['baseRevision'], 'policySha256': runtime['policySha256'], 'meDigest': control.FRESH_TRIAL_IMAGE, 'meSourceRevision': control.FCM_NEW_ME_SOURCE}}
            original = copy.deepcopy(self.fresh_docs['values.before.json'])
            original['mobileApi'].update(pushProviderMode='no-send', pushDispatchScope='', pushTrialPolicySecretEnabled=False, pushTrialPolicySecretResource='')
            previous['pretrial-values.json'] = original
            previous['enable-runtime-proof.json'].update(baselineRevision=runtime['cleanupRevision'], baselineChartSha256='f' * 64, baselineValuesCanonicalSha256=control.digest(json.dumps(original, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()))
            if restore_change: restore_change(previous)
            trial['restoreProof'] = {k: bind(k, v) for k, v in previous.items()}
            runtime.update(enableBuildId='enable-fixture', enableArtifactSHA256={k: v['sha256'] for k, v in trial['restoreProof'].items()}, restoreBaselineRevision=runtime['cleanupRevision'], restoreChartSha256='f' * 64)
            trial['samsungProof'] = bind('samsung.json', {'kind': 'samsung-fcm-fresh-event-observation-v1', 'rootReviewed': True, 'eventId': runtime['policy']['eventId'], 'registrationId': runtime['policy']['registrationId'], 'outcome': 'HOLD'})
            runtime['actualSamsungProofSHA256'] = trial['samsungProof']['sha256']
        trial['renderPolicy'] = bind('render.json', self.fresh_render)
        runtime['renderPolicySha256'] = trial['renderPolicy']['sha256']
        trial['runtimeAdmission'] = bind('runtime.json', runtime)
        trial['controlManifest'] = bind('controls.json', {'files': [{'path': name, 'sha256': '1' * 64} for name in 'dispatch.sh trial-release.sh trial-guard.cjs trial-guard.test.cjs prepare-trial-values.py restore-current-chart.py stage-predecessor.sh retain-fcm.py retention_files.py gate-fcm.py'.split()]})
        self.request = json.dumps(self.fresh_request).encode(); self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        trial['liveSourceProof'] = bind('source-proof.json', {'kind': 'fcm-fresh-event-trial-live-source-proof-v1', 'phase': trial['phase'], 'liveSource': self.admission['source'], 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'runtimeAdmissionSha256': trial['runtimeAdmission']['sha256'], 'controlManifestSha256': trial['controlManifest']['sha256'], 'renderPolicySha256': trial['renderPolicy']['sha256'], 'mandatoryPreEffectGate': True, 'candidateQualified': False, 'requestStepSha256': [control.digest(json.dumps(s, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()) for s in self.fresh_request['steps']]})
        predecessor = bind('fresh-predecessor.json', {'kind': 'fcm-fresh-event-trial-admission-proof-v1', 'buildId': runtime['cleanupBuildId'], 'providerStatus': self.fresh_docs['cleanup-provider.json']['status'], 'runtimeAdmissionSha256': trial['runtimeAdmission']['sha256'], 'sourceProofSha256': trial['liveSourceProof']['sha256'], 'candidateQualified': False, 'runtimeEffectsAuthorized': False})
        self.admission['qualification'] = {'buildId': runtime['cleanupBuildId'], 'proofPath': predecessor['path'], 'proofSha256': predecessor['sha256']}
        self.seal()

    def test_fresh_trial_enable_posts_once_without_local_runtime(self):
        self.fresh_fixture()
        del self.fresh_docs['registration-selector.json']['sessionIdHash']
        self.fresh_seal()
        # Existing new-ME receipt validator has independent full receipt fixtures; this suite exercises the new admission path.
        with patch.object(control, 'validate_fcm_new_me') as me:
            self.assertTrue(self.submit()['submitted'])
            self.assertTrue(me.called)
            with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'): self.submit()
        self.assertEqual(self.posts, [self.request])

    def test_fresh_trial_restore_accepts_actual_hold_observation_without_send_authority(self):
        self.fresh_fixture('restore')
        with patch.object(control, 'validate_fcm_new_me'):
            self.assertTrue(self.submit()['submitted'])
        self.assertFalse(self.admission['sendAuthorized'])
        for change in [lambda p: p['enable-runtime-proof.json'].update(baselineRevision=999), lambda p: p['enable-runtime-proof.json'].update(baselineValuesCanonicalSha256='0' * 64), lambda p: p['pretrial-values.json']['mobileApi'].update(pushProviderMode='expo')]:
            self.fresh_fixture('restore'); self.fresh_seal(restore_change=change)
            with patch.object(control, 'validate_fcm_new_me'), self.assertRaises(ValueError):
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.assertEqual(len(self.posts), 1)

    def test_fresh_trial_preview_never_fetches_or_sends(self):
        self.fresh_fixture(); self.inputs['execute'] = False
        with patch.object(control, 'validate_fcm_new_me'):
            self.assertTrue(self.submit()['preview'])
            self.fresh_fixture(completed_cleanup=True)
            self.assertTrue(self.submit()['preview'])
            self.fresh_docs['release-metadata.before.json']['revision'] = '181'; self.fresh_seal()
            self.assertTrue(self.submit()['preview'])
            self.fresh_fixture(readonly_postproof=True)
            self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.assertTrue(all(row[0] == 'git' for row in self.calls))

    def test_fresh_trial_policy_tuple_provider_and_scope_refusals(self):
        mutations = [
            lambda: self.fresh_runtime.update(automaticProviderDispatchAuthorized=False),
            lambda: self.fresh_runtime.update(directProviderRequestsAuthorized=True),
            lambda: self.fresh_runtime.update(meDigest=control.FCM_ME_DIGEST),
            lambda: self.fresh_docs['fresh-event-policy.json'].update(notificationId='forbidden'),
            lambda: self.fresh_docs['fresh-event-policy.json'].update(eventId='*'),
            lambda: self.fresh_docs['fresh-event-policy.json'].update(expiresAt='2026-10-15T00:00:00Z'),
            lambda: self.fresh_docs['registration-metadata.json']['registration'].update(principalId='other'),
            lambda: self.fresh_docs['registration-metadata.json'].update(registrationMatchCountBounded=2),
            lambda: self.fresh_docs['registration-provider.json'].update(status='FAILURE'),
            lambda: self.fresh_docs['registration-provider.json']['sourceProvenance']['resolvedStorageSource'].update(generation='999'),
            lambda: self.fresh_docs['registration-executor.json'].update(podAfter={'uid': 'other'}),
            lambda: self.fresh_docs['registration-executor.json'].update(readerSHA256='0' * 64),
            lambda: self.fresh_docs['registration-selector.json'].update(principalId='other'),
            lambda: self.fresh_docs['registration-selector.json'].update(sessionIdHash=None),
            lambda: self.fresh_docs['registration-selector.json'].update(sessionIdHash=''),
            lambda: self.fresh_docs['registration-selector.json'].update(sessionIdHash='sha256:' + 'f' * 64),
            lambda: self.fresh_docs['cleanup-provider.json'].update(id='unrelated'),
            lambda: self.fresh_docs['release-metadata.before.json'].update(applyMethod='ssa'),
            lambda: self.fresh_docs['release-metadata.before.json'].update(revision=True),
            lambda: self.fresh_docs['release-metadata.before.json'].update(revision='0181'),
            lambda: self.fresh_render['allowedChanges'][0]['fields'].append('data.UNRELATED'),
            lambda: self.fresh_render.update(candidateQualified=True),
            lambda: self.fresh_render.update(helmTimeoutSeconds=1800),
        ]
        for mutation in mutations:
            with self.subTest(mutation=mutations.index(mutation)):
                self.fresh_fixture(); mutation(); self.fresh_seal()
                with patch.object(control, 'validate_fcm_new_me'), self.assertRaises(ValueError):
                    control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_fresh_trial_source_lease_closed_fields_and_request_refusals(self):
        for failure in ['fictional-mutation', 'original-success', 'original-source', 'original-accepted', 'historical-pass', 'weak-chart-proof', 'read-source', 'read-source-object', 'read-failure', 'missing-step', 'step-null']:
            self.fresh_fixture(readonly_postproof=True)
            proof = self.fresh_docs['cleanup-runtime-proof.json']
            if failure == 'fictional-mutation': self.fresh_docs['cleanup-outcome.json']['mutationStarted'] = True
            elif failure == 'original-success': proof['originalImageUpdateProvider']['rawBase64'] = base64.b64encode(b'{"status":"SUCCESS"}').decode()
            elif failure == 'original-source': proof['originalImageUpdateSourceArchiveSha256'] = '0' * 64
            elif failure == 'original-accepted': proof['originalImageUpdateAccepted'] = True
            elif failure == 'historical-pass': proof['historicalPostproofPassed'] = True
            elif failure == 'weak-chart-proof': proof['chartContentExactIgnoringModtime'] = False
            elif failure == 'read-source': proof['postproofSourceArchiveSha256'] = '0' * 64
            elif failure == 'read-source-object':
                self.fresh_docs['cleanup-provider.json']['source']['storageSource']['object'] = 'source/wrong.tar.gz'
                proof['postproofSource'] = copy.deepcopy(self.fresh_docs['cleanup-provider.json']['source'])
            elif failure == 'read-failure': self.fresh_docs['cleanup-provider.json']['status'] = 'FAILURE'
            elif failure == 'missing-step': self.fresh_docs['cleanup-provider.json']['steps'].pop()
            else: self.fresh_docs['cleanup-provider.json']['steps'][2]['exitCode'] = None
            self.fresh_seal()
            with patch.object(control, 'validate_fcm_new_me'), self.assertRaises(ValueError):
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        for failure in ['provider', 'outcome', 'historical-pass', 'historical-jobs', 'postcondition', 'source', 'read-provider', 'missing-step', 'step-exit-code']:
            self.fresh_fixture(completed_cleanup=True)
            proof = self.fresh_docs['cleanup-runtime-proof.json']
            if failure == 'provider':
                self.fresh_docs['cleanup-provider.json']['status'] = 'SUCCESS'
            elif failure == 'outcome':
                self.fresh_docs['cleanup-outcome.json']['exitCode'] = 0
            elif failure == 'historical-pass':
                proof['originalCleanupAccepted'] = True
            elif failure == 'historical-jobs':
                proof['historicalJobsContinuityProved'] = True
            elif failure == 'postcondition':
                proof['oldTargetPodUidsAbsent'] = False
            elif failure == 'source':
                proof['postproofSourceArchiveSha256'] = '9' * 64
            elif failure == 'read-provider':
                proof['postproofProvider']['status'] = 'FAILURE'
            elif failure == 'missing-step':
                proof['postproofProvider']['steps'].pop()
            else:
                proof['postproofProvider']['steps'][2]['exitCode'] = None
            self.fresh_seal()
            with patch.object(control, 'validate_fcm_new_me'), self.assertRaises(ValueError):
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        for mutate in [lambda a: a.update(extraAuthority=True), lambda a: a.update(providerEffectsAuthorized=False), lambda a: a.update(completeNotAfter='2026-10-16T00:31:00Z'), lambda a: a['freshTrial'].update(manualChild={}), lambda a: a['source']['storageSource'].update(bucket='wrong')]:
            self.fresh_fixture(); mutate(self.admission)
            with patch.object(control, 'validate_fcm_new_me'), self.assertRaises(ValueError):
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        for change in [lambda r: r['substitutions'].update(_FCM_PHASE='cleanup'), lambda r: r['steps'][3].update(name='unpinned'), lambda r: r['steps'][3].update(secretEnv=['SECRET']), lambda r: r['steps'][0].update(env=['EXTRA=1']), lambda r: r['steps'][3].update(args=['arbitrary'])]:
            self.fresh_fixture(); changed = copy.deepcopy(self.fresh_request); change(changed)
            with self.assertRaises(ValueError): control.validate_fresh_trial_request(changed, self.admission)

    def test_fresh_trial_selection_age_and_dispatch_reserve_boundaries(self):
        self.fresh_fixture()
        with patch.object(control, 'validate_fcm_new_me'):
            control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(seconds=600), self.run_command)
            with self.assertRaisesRegex(ValueError, 'RECENCY'):
                control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(seconds=601), self.run_command)
            with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
                control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(seconds=901), self.run_command)

    def test_fresh_trial_duplicate_policy_keys_refused(self):
        with self.assertRaisesRegex(ValueError, 'DUPLICATE_JSON_KEY'):
            control.fresh_json(b'{"tenantId":"one","tenantId":"two"}')


class OperatorImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit

    def setUp(self):
        BridgeControlTests.setUp(self)
        self.directory = self.repo / 'capsule'
        self.members = []
        for name, raw in control.i5_fixture_members(Path(os.environ.get('I5_LEDGER_FIXTURES', '/workspace/i5-ledger-fixtures'))).items():
            self.member(name, raw)
        self.admission.update(kind=control.OPERATOR_IMAGE_KIND, effectType=control.OPERATOR_IMAGE_EFFECT, qualificationMethod=None)
        self.admission.update(dict.fromkeys(['soleHelmEffectOwner', 'noParallelBootstrapOrManualWriter', 'noAutomaticRetry'], True))
        self.admission.update(dict.fromkeys(['providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized'], False))
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=175)).isoformat().replace('+00:00', 'Z')
        self.native = {'id': '12345678-1234-1234-1234-123456789abc', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': 'b' * 40}}, 'substitutions': {'_SOURCE_REVISION': 'b' * 40}, 'steps': [{'id': s, 'status': 'SUCCESS'} for s in control.OPERATOR_IMAGE_BUILD_STEPS], 'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + s + ':fixture', 'digest': 'sha256:' + str(i + 1) * 64} for i, s in enumerate(control.OPERATOR_IMAGE_SERVICES)]}}
        provider = self.member('qualified-build.original.json', self.native)
        self.proof = copy.deepcopy(self.native)
        self.proof['id'] = self.admission['qualification']['buildId']
        self.proof['steps'] = [{'id': step, 'status': 'SUCCESS', **({'allowFailure': True} if step in control.OPERATOR_PRODUCT_CHECKS else {})} for step in control.OPERATOR_CHECK_STEPS]
        self.proof['steps'][0].update(copy.deepcopy(control.OPERATOR_FIXTURE_STAGE))
        self.proof['steps'][1]['waitFor'] = ['stage-guard-fixtures']
        self.proof['steps'][-1].update(entrypoint='node', args=control.OPERATOR_CHECK_GATE_ARGS.copy(), waitFor=control.OPERATOR_PRODUCT_CHECKS + ['release-guards'])
        self.proof.pop('results')
        self.seal_proof()
        self.member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        images = {s: {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': 'sha256:' + str(i + 1) * 64, 'imageSourceRevision': 'b' * 40, 'qualifiedBuildId': self.native['id'], 'qualifiedBuildSha256': provider['sha256'], 'qualifiedStepIds': control.OPERATOR_IMAGE_BUILD_STEPS, 'qualifiedImageServices': control.OPERATOR_IMAGE_SERVICES, 'providerNative': copy.deepcopy(provider)} for i, s in enumerate(control.OPERATOR_IMAGE_SERVICES)}
        self.runtime = {'kind': 'operator-label-image-update-v1', 'baselineRevision': 183, 'images': {s: {k: v for k, v in image.items() if k != 'providerNative'} for s, image in images.items()}, 'slots': [{'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'}], 'controllerUids': {}, 'baseline': {}, 'expiresAt': self.admission['completeNotAfter'], 'lease': {'owner': 'Root', 'exclusive': True, 'issuedAt': self.admission['issuedAt'], 'expiresAt': self.admission['completeNotAfter']}, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
        runtime_binding = self.member('operator-label-image-update.REQUIRED.json', self.runtime)
        guard = self.member('guard-operator-label-image-only.py', b'# Cloud-only fixture, never executed\n')
        for relative, original in [(control.CONTROL, control.CONTROL), ('tools/deploy/mobile-csa-bridge-control.test.py', 'tools/deploy/mobile-csa-bridge-control.test.py'), ('reports-image-update-runtime/reports-image-update.cjs', 'tools/deploy/reports-image-update.cjs'), ('reports-image-update-runtime/reports-image-update.test.cjs', 'tools/deploy/reports-image-update.test.cjs'), ('reports-image-update-runtime/drawing-capability.cjs', 'tools/deploy/operator-label-image-update/drawing-capability.cjs')]:
            local = self.repo / original
            local.parent.mkdir(parents=True, exist_ok=True)
            if not local.exists():
                local.write_bytes(original.encode())
            self.member(relative, local.read_bytes())
        request = json.loads(self.request)
        request.update(timeout='9000s', steps=[{'id': 'guard-and-update-operator-label-images-only', 'name': 'fixture-never-executed', 'entrypoint': 'python3', 'args': ['/workspace/guard-operator-label-image-only.py']}])
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.manifest = {'kind': 'qualified-operator-label-image-only-live-source-v1', 'liveSource': copy.deepcopy(self.admission['source']), 'liveSourceArchiveSha256': self.admission['sourceArchiveSha256'], 'imageUpdate': {'baselineRevision': 183, 'images': self.runtime['images']}, 'runtimeGuard': {'path': 'guard-operator-label-image-only.py', 'sha256': guard['sha256']}, 'controlFiles': self.members, 'requestStepSha256': [control.digest(json.dumps(s, sort_keys=True, separators=(',', ':')).encode()) for s in request['steps']], 'mandatoryImageOnlyFullRenderGuard': True, 'providerEffectsAuthorized': False, 'sendAuthorized': False}
        manifest_binding = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.admission['imageUpdate'] = {'baselineRevision': 183, 'images': images, 'checksStepIds': control.OPERATOR_CHECK_STEPS.copy(), 'runtimeInput': runtime_binding, 'runtimeGuard': guard, 'sourceManifest': manifest_binding}
        self.seal()

    def bind(self, target, value):
        raw = value if isinstance(value, bytes) else json.dumps(value).encode()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        return {'path': str(target), 'sha256': control.digest(raw)}

    def member(self, relative, value):
        binding = self.bind(self.directory / relative, value)
        self.members.append({'path': relative, 'sha256': binding['sha256'], 'bytes': (self.directory / relative).stat().st_size})
        return binding

    def test_operator_preview_exact_post_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-operator-label-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_operator_closed_scope_native_receipt_and_reserve(self):
        original = copy.deepcopy(self.admission)
        for field in control.OPERATOR_IMAGE_SERVICES:
            self.admission = copy.deepcopy(original)
            del self.admission['imageUpdate']['images'][field]
            self.seal()
            with self.assertRaisesRegex(ValueError, 'CLOSED_SERVICES'):
                self.submit()
        self.admission = original
        self.now += datetime.timedelta(minutes=16)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_operator_capability_helper_is_mandatory_hash_bound_control(self):
        self.members[:] = [m for m in self.members if m['path'] != 'reports-image-update-runtime/drawing-capability.cjs']
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'MANDATORY_CONTROL_MEMBER'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_operator_resealed_failed_native_is_refused(self):
        self.native['steps'][2]['status'] = 'FAILURE'
        binding = self.bind(self.directory / 'qualified-build.original.json', self.native)
        for image in self.admission['imageUpdate']['images'].values():
            image['qualifiedBuildSha256'] = binding['sha256']
            image['providerNative'] = binding
        self.seal()
        with self.assertRaisesRegex(ValueError, 'NATIVE_STEPS_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_operator_changed_source_member_and_runtime_lease_refused(self):
        target = self.directory / 'reports-image-update-runtime/reports-image-update.cjs'
        target.write_bytes(target.read_bytes() + b' altered')
        with self.assertRaisesRegex(ValueError, 'LOCAL_SOURCE_MEMBER_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_operator_exact_request_guard_and_cloud_budget_refused(self):
        request = json.loads(self.request)
        request['timeout'] = '3600s'
        self.request = json.dumps(request).encode()
        self.inputs['sha256'] = control.digest(self.request)
        self.admission['cloudRequest']['sha256'] = self.inputs['sha256']
        self.seal()
        with self.assertRaisesRegex(ValueError, 'FIXED_CLOUD_REQUEST_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_operator_product_allowances_require_all_actual_success_and_exit_gate(self):
        control.validate_operator_checks(self.proof)
        for step in self.proof['steps']:
            if step['id'] in control.OPERATOR_PRODUCT_CHECKS:
                step.pop('allowFailure')
        control.validate_operator_checks(self.proof)
        for index in range(len(control.OPERATOR_CHECK_STEPS)):
            changed = copy.deepcopy(self.proof)
            changed['steps'][index]['status'] = 'FAILURE'
            with self.assertRaisesRegex(ValueError, 'ACTUAL_SUCCESS'):
                control.validate_operator_checks(changed)
        for index in [i for i, step in enumerate(self.proof['steps']) if step['id'] not in control.OPERATOR_PRODUCT_CHECKS]:
            changed = copy.deepcopy(self.proof)
            changed['steps'][index]['allowFailure'] = True
            with self.assertRaisesRegex(ValueError, 'ACTUAL_SUCCESS'):
                control.validate_operator_checks(changed)

    def test_operator_missing_or_bypassed_gate_and_exit_allowances_refused(self):
        for change in [lambda n: n['steps'].pop(), lambda n: n['steps'][-1].update(args=['-e', 'process.exit(0)']), lambda n: n['steps'][-1].update(waitFor=['release-guards']), lambda n: n['steps'][1].update(allowExitCodes=[0]), lambda n: n['steps'][1].update(exitCode=1), lambda n: n['steps'][1].update(allowFailure='true')]:
            changed = copy.deepcopy(self.proof)
            change(changed)
            with self.assertRaises(ValueError):
                control.validate_operator_checks(changed)

    def test_operator_fixture_staging_cannot_be_missing_ignored_or_bypassed(self):
        for change in [lambda n: n['steps'].pop(0), lambda n: n['steps'][0].update(status='FAILURE'), lambda n: n['steps'][0].update(allowFailure=True), lambda n: n['steps'][0].update(args=['-ceu', 'true']), lambda n: n['steps'][0].update(name='unqualified-sdk:latest'), lambda n: n['steps'][1].update(waitFor=['-']), lambda n: n['steps'][1].pop('waitFor')]:
            changed = copy.deepcopy(self.proof)
            change(changed)
            with self.assertRaises(ValueError):
                control.validate_operator_checks(changed)

    def test_operator_requires_topology_group_and_seven_exit_gate(self):
        changed = copy.deepcopy(self.proof)
        changed['steps'] = [s for s in changed['steps'] if s['id'] != 'topology']
        with self.assertRaisesRegex(ValueError, 'EXACT_ELEVEN'):
            control.validate_operator_checks(changed)
        changed = copy.deepcopy(self.proof)
        changed['steps'][-1]['args'][1] = changed['steps'][-1]['args'][1].replace('"topology",', '')
        with self.assertRaisesRegex(ValueError, 'SEVEN_EXIT_FILE_GATE'):
            control.validate_operator_checks(changed)
        self.runtime['slots'] = []
        self.admission['imageUpdate']['runtimeInput'] = self.bind(self.directory / 'operator-label-image-update.REQUIRED.json', self.runtime)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'TOPOLOGY_SINGLE_SLOT'):
            self.submit()


class GatewayImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member

    def reseal_member(self, name, value):
        binding = self.bind(self.directory / name, value)
        row = next(m for m in self.members if m['path'] == name)
        row.update(sha256=binding['sha256'], bytes=(self.directory / name).stat().st_size)
        return binding

    def setUp(self):
        OperatorImageBridgeTests.setUp(self)
        self.admission.update(kind=control.GATEWAY_IMAGE_KIND, effectType=control.GATEWAY_IMAGE_EFFECT)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=80)).isoformat().replace('+00:00', 'Z')
        self.runtime['expiresAt'] = self.runtime['lease']['expiresAt'] = self.admission['completeNotAfter']
        request = json.loads(self.request)
        request['timeout'] = '4800s'
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = self.admission['cloudRequest']['sha256'] = control.digest(self.request)
        self.manifest['requestStepSha256'] = [control.digest(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']]

        self.native['steps'] = [{'id': n, 'status': 'SUCCESS'} for n in ['verify-release-provenance', 'buildx', 'api-gateway']]
        self.native['results']['images'] = [i for i in self.native['results']['images'] if '/api-gateway:' in i['name']]
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.proof['steps'] = [{'id': n, 'status': 'SUCCESS'} for n in ['dependencies', 'gateway']]
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['api-gateway']
        image.update(qualifiedStepIds=['verify-release-provenance', 'buildx', 'api-gateway'], qualifiedImageServices=['api-gateway'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.runtime.update(kind='gateway-image-update-v1', images={'api-gateway': {k: v for k, v in image.items() if k != 'providerNative'}}, slots=[{'part': 'manifest', 'kind': 'Deployment', 'name': n, 'container': n, 'service': 'api-gateway'} for n in ['api-gateway-core', 'api-gateway-alerts']] + [{'part': 'hooks', 'kind': 'Job', 'name': n, 'container': 'keycloak-prod-bootstrap', 'service': 'api-gateway'} for n in ['keycloak-prod-bootstrap', 'keycloak-prod-bootstrap-bhive-workspace', 'keycloak-prod-bootstrap-pukalakkatt-builders', 'keycloak-prod-bootstrap-sparemate']])
        runtime_binding = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest.update(kind='qualified-gateway-image-only-live-source-v1', imageUpdate={'baselineRevision': 183, 'images': self.runtime['images']})
        manifest_binding = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.admission['imageUpdate'].update(images={'api-gateway': image}, checksStepIds=['dependencies', 'gateway'], runtimeInput=runtime_binding, sourceManifest=manifest_binding)
        self.seal()

    def test_gateway_exact_preview_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-gateway-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_gateway_forbids_qualification_failure_allowance(self):
        self.proof['steps'][1]['allowFailure'] = True
        self.seal_proof()
        self.seal()
        with self.assertRaisesRegex(ValueError, 'NATIVE_STEPS_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_gateway_rejects_any_other_image_scope(self):
        self.admission['imageUpdate']['images']['web'] = copy.deepcopy(self.admission['imageUpdate']['images']['api-gateway'])
        self.seal()
        with self.assertRaisesRegex(ValueError, 'CLOSED_SERVICES'):
            self.submit()
        self.assertEqual(self.posts, [])


class WebImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        OperatorImageBridgeTests.setUp(self)
        self.admission.update(kind=control.WEB_IMAGE_KIND, effectType=control.WEB_IMAGE_EFFECT)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=80)).isoformat().replace('+00:00', 'Z')
        self.runtime['expiresAt'] = self.runtime['lease']['expiresAt'] = self.admission['completeNotAfter']
        request = json.loads(self.request)
        request['timeout'] = '4800s'
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = self.admission['cloudRequest']['sha256'] = control.digest(self.request)
        self.manifest['requestStepSha256'] = [control.digest(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']]

        self.native['steps'] = [{'id': n, 'status': 'SUCCESS'} for n in ['verify-release-provenance', 'buildx', 'web']]
        self.native['results']['images'] = [i for i in self.native['results']['images'] if '/web:' in i['name']]
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.proof.pop('substitutions')
        retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/web-scoped-live-20261020/checks/' + self.proof['id'] + '/ --project=veyviz-staging --quiet'
        self.proof['steps'] = [{'id': 'focused-web-checks', 'status': 'SUCCESS', 'allowFailure': True, 'entrypoint': 'bash', 'args': control.WEB_CHECK_ARGS.copy()}, {'id': 'retain-focused-proof', 'status': 'SUCCESS', 'entrypoint': 'bash', 'args': ['-ceu', retention]}, {'id': 'require-focused-proof', 'status': 'SUCCESS', 'entrypoint': 'bash', 'args': control.WEB_CHECK_GATE_ARGS.copy()}]
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['web']
        image.update(qualifiedStepIds=['verify-release-provenance', 'buildx', 'web'], qualifiedImageServices=['web'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.runtime.update(kind='web-image-update-v1', images={'web': {k: v for k, v in image.items() if k != 'providerNative'}}, slots=[{'part': 'manifest', 'kind': 'Deployment', 'name': 'web', 'container': 'web', 'service': 'web'}])
        runtime_binding = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest.update(kind='qualified-web-image-only-live-source-v1', imageUpdate={'baselineRevision': 183, 'images': self.runtime['images']})
        manifest_binding = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.admission['imageUpdate'].update(images={'web': image}, checksStepIds=control.WEB_CHECK_STEPS.copy(), runtimeInput=runtime_binding, sourceManifest=manifest_binding)
        self.seal()

    def test_analytics_web_short_window_is_source_scoped(self):
        images = self.admission['imageUpdate']['images']
        with patch.object(control, 'ANALYTICS_WEB_SOURCE', images['web']['imageSourceRevision']):
            self.proof['steps'][0]['args'] = copy.deepcopy(control.ANALYTICS_WEB_CHECK_ARGS)
            self.seal_proof()
            self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
            self.assertTrue(control.analytics_web_images(images))
            self.assertFalse(control.analytics_web_images({'web': None}))
            self.assertFalse(control.analytics_web_images({**images, 'api-gateway': copy.deepcopy(images['web'])}))
            complete = self.now + datetime.timedelta(minutes=30)
            self.admission['completeNotAfter'] = complete.isoformat().replace('+00:00', 'Z')
            self.runtime['expiresAt'] = self.runtime['lease']['expiresAt'] = self.admission['completeNotAfter']
            self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
            self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
            self.seal()
            self.inputs['execute'] = False
            self.assertTrue(self.submit()['preview'])
            self.inputs['execute'] = True
            with self.assertRaisesRegex(ValueError, 'BRIDGE_FIXED_CLOUD_REQUEST_CHANGED'):
                self.submit()
            request = json.loads(self.request)
            request['timeout'] = '1080s'
            self.request = json.dumps(request, separators=(',', ':')).encode()
            self.inputs['sha256'] = self.admission['cloudRequest']['sha256'] = control.digest(self.request)
            self.seal()
            self.assertTrue(self.submit()['submitted'])
            with patch.object(control, 'ANALYTICS_WEB_SOURCE', 'f' * 40):
                with self.assertRaisesRegex(ValueError, 'BRIDGE_FINITE_LEASE_REFUSED'):
                    self.submit()
            with patch.object(control, 'ANALYTICS_WEB_COMPLETE_NOT_AFTER', complete - datetime.timedelta(seconds=1)):
                with self.assertRaisesRegex(ValueError, 'BRIDGE_FINITE_LEASE_REFUSED'):
                    self.submit()

    def test_web_exact_preview_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-web-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_web_rejects_other_images_and_wrong_focused_source_substitution(self):
        self.proof['substitutions'] = {'_SOURCE_REVISION': 'c' * 40}
        self.seal_proof()
        self.seal()
        with self.assertRaisesRegex(ValueError, 'ACTUAL_NATIVE_SOURCE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_web_refuses_gateway_image_scope(self):
        self.admission['imageUpdate']['images']['api-gateway'] = copy.deepcopy(self.admission['imageUpdate']['images']['web'])
        self.seal()
        with self.assertRaisesRegex(ValueError, 'CLOSED_SERVICES'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_web_focused_checks_do_not_waive_actual_failure_or_final_gate(self):
        control.validate_web_checks(self.proof)
        for change in [lambda n: n['steps'][0].update(status='FAILURE'), lambda n: n['steps'][0].update(allowExitCodes=[0]), lambda n: n['steps'][1].update(allowFailure=True), lambda n: n['steps'][2].update(allowFailure=True), lambda n: n['steps'][2].update(args=['-ceu', 'true']), lambda n: n['steps'][0].update(args=['-cu', 'true']), lambda n: n['steps'][1].update(args=['-ceu', 'true']), lambda n: n['steps'][2].update(waitFor=['-']), lambda n: n['steps'].pop()]:
            changed = copy.deepcopy(self.proof)
            change(changed)
            with self.assertRaises(ValueError):
                control.validate_web_checks(changed)

    def test_analytics_web_requires_expanded_checks_only_for_exact_source(self):
        expanded = copy.deepcopy(self.proof)
        expanded['steps'][0]['args'] = copy.deepcopy(control.ANALYTICS_WEB_CHECK_ARGS)
        with patch.object(control, 'ANALYTICS_WEB_SOURCE', expanded['source']['connectedRepository']['revision']):
            control.validate_web_checks(expanded)
            changed = copy.deepcopy(expanded)
            changed['steps'][0]['args'][1] = changed['steps'][0]['args'][1].replace('tsc --noEmit', 'tsc --noEmit --moduleDetection force')
            with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
                control.validate_web_checks(changed)
            with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
                control.validate_web_checks(self.proof)
            for spec in control.ANALYTICS_WEB_CHECK_SPECS:
                missing = copy.deepcopy(expanded)
                missing['steps'][0]['args'][1] = missing['steps'][0]['args'][1].replace("'" + spec + "'", '')
                with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
                    control.validate_web_checks(missing)
        with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
            control.validate_web_checks(expanded)

    def test_web_accepts_only_exact_strengthened_source_guard_and_unchanged_checks(self):
        guarded = copy.deepcopy(self.proof)
        guarded['source']['connectedRepository']['revision'] = control.ANALYTICS_WEB_SOURCE
        guarded['steps'][0]['args'] = [control.ANALYTICS_WEB_CHECK_ARGS[0], control.ANALYTICS_WEB_STRENGTHENED_SOURCE_GUARD + control.ANALYTICS_WEB_CHECK_ARGS[1]]
        control.validate_web_checks(guarded)
        for old, new in [('set -euo pipefail', 'set -eu'), (control.ANALYTICS_WEB_SOURCE, 'f' * 40), ('704841d71b7282f218b26ef230c8dd84d58edf8b', 'e' * 40), (') || exit 2', ') || true'), ('pnpm --filter @veyviz/contracts build', 'true')]:
            changed = copy.deepcopy(guarded)
            changed['steps'][0]['args'][1] = changed['steps'][0]['args'][1].replace(old, new)
            with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
                control.validate_web_checks(changed)
        changed = copy.deepcopy(guarded)
        changed['source']['connectedRepository']['revision'] = 'b' * 40
        with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
            control.validate_web_checks(changed)

    def test_web_exact_task_retention_preserves_bucket_project_and_order(self):
        native = copy.deepcopy(self.proof)
        native['source']['connectedRepository']['revision'] = control.ANALYTICS_WEB_SOURCE
        native['steps'][0]['args'] = [control.ANALYTICS_WEB_CHECK_ARGS[0], control.ANALYTICS_WEB_STRENGTHENED_SOURCE_GUARD + control.ANALYTICS_WEB_CHECK_ARGS[1]]
        retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/analytics-last-reading-repair-20261031/web/checks/' + native['id'] + '/ --project=veyviz-staging --quiet'
        native['steps'][1]['args'] = ['-ceu', retention]
        control.validate_web_checks(native)
        for old, new in [('veyviz-staging-release-evidence', 'other-bucket'), ('web/checks/', 'web/other/'), (native['id'], 'wrong-build'), ('--project=veyviz-staging', '--project=other')]:
            changed = copy.deepcopy(native)
            changed['steps'][1]['args'][1] = retention.replace(old, new)
            with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_PROOF_RETENTION_OR_ORDER_CHANGED'):
                control.validate_web_checks(changed)
        changed = copy.deepcopy(native)
        changed['steps'][1]['waitFor'] = ['-']
        with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_PROOF_RETENTION_OR_ORDER_CHANGED'):
            control.validate_web_checks(changed)

    def test_web_focused_checks_require_dependency_builds(self):
        for package in ['@veyviz/internal-rpc', '@veyviz/data-authority']:
            changed = copy.deepcopy(self.proof)
            changed['steps'][0]['args'] = [
                arg.replace('pnpm --filter ' + package + ' build\n', '')
                for arg in control.WEB_CHECK_ARGS
            ]
            with self.assertRaisesRegex(ValueError, 'WEB_FOCUSED_CHECKS_OR_FINAL_GATE_CHANGED'):
                control.validate_web_checks(changed)


class AlertsImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        OperatorImageBridgeTests.setUp(self)
        self.admission.update(kind=control.ALERTS_IMAGE_KIND, effectType=control.ALERTS_IMAGE_EFFECT)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=80)).isoformat().replace('+00:00', 'Z')
        self.runtime['expiresAt'] = self.runtime['lease']['expiresAt'] = self.admission['completeNotAfter']
        request = json.loads(self.request)
        request['timeout'] = '4800s'
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = self.admission['cloudRequest']['sha256'] = control.digest(self.request)
        self.manifest['requestStepSha256'] = [control.digest(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']]
        self.native['steps'] = [{'id': name, 'status': 'SUCCESS'} for name in ['verify-release-provenance', 'buildx', 'alerts-service']]
        self.native['results']['images'] = [image for image in self.native['results']['images'] if '/alerts-service:' in image['name']]
        provider = self.reseal_member('qualified-build.original.json', self.native)
        retention = 'gcloud storage cp --recursive /workspace/results gs://veyviz-staging-release-evidence/operator-label-fixes-20261020/resume-20261022/final980/alerts-checks/' + self.proof['id'] + '/ --project=veyviz-staging --quiet'
        node = 'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
        sdk = 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
        args = [control.ALERTS_CHECK_ARGS[0], control.ALERTS_CHECK_ARGS[1].replace('__SOURCE_REVISION__', 'b' * 40)]
        self.proof['steps'] = [
            {'id': 'focused-alerts-checks', 'name': node, 'status': 'SUCCESS', 'allowFailure': True, 'entrypoint': 'bash', 'args': args},
            {'id': 'retain-focused-proof', 'name': sdk, 'status': 'SUCCESS', 'entrypoint': 'bash', 'args': ['-ceu', retention]},
            {'id': 'require-focused-proof', 'name': node, 'status': 'SUCCESS', 'entrypoint': 'bash', 'args': control.ALERTS_CHECK_GATE_ARGS.copy()},
        ]
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['alerts-service']
        image.update(qualifiedStepIds=['verify-release-provenance', 'buildx', 'alerts-service'], qualifiedImageServices=['alerts-service'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.runtime.update(kind='alerts-image-update-v1', images={'alerts-service': {key: value for key, value in image.items() if key != 'providerNative'}}, slots=[{'part': 'manifest', 'kind': 'Deployment', 'name': 'alerts-service', 'container': 'alerts-service', 'service': 'alerts-service'}])
        runtime_binding = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest.update(kind='qualified-alerts-image-only-live-source-v1', imageUpdate={'baselineRevision': 183, 'images': self.runtime['images']})
        manifest_binding = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.admission['imageUpdate'].update(images={'alerts-service': image}, checksStepIds=control.ALERTS_CHECK_STEPS.copy(), runtimeInput=runtime_binding, sourceManifest=manifest_binding)
        self.seal()

    def test_alerts_exact_preview_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-alerts-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_alerts_exact_focused_checks_never_accept_actual_failure_or_weaker_gate(self):
        control.validate_alerts_checks(self.proof)
        changes = [
            lambda proof: proof['steps'][0].update(status='FAILURE'),
            lambda proof: proof['steps'][1].update(status='FAILURE'),
            lambda proof: proof['steps'][2].update(status='FAILURE'),
            lambda proof: proof['steps'][0].update(exitCode=1),
            lambda proof: proof['steps'][0].update(allowExitCodes=[0]),
            lambda proof: proof['steps'][0].update(allowFailure='true'),
            lambda proof: proof['steps'][1].update(allowFailure=True),
            lambda proof: proof['steps'][2].update(allowFailure=True),
            lambda proof: proof['steps'][2].update(args=['-ceu', 'true']),
            lambda proof: proof['steps'][0].update(args=['-cu', 'true']),
            lambda proof: proof['steps'][1].update(args=['-ceu', 'true']),
            lambda proof: proof['steps'][2].update(waitFor=['-']),
            lambda proof: proof['steps'][0].update(name='node:latest'),
            lambda proof: proof['steps'].pop(),
        ]
        for change in changes:
            proof = copy.deepcopy(self.proof)
            change(proof)
            with self.subTest(change=change):
                with self.assertRaises(ValueError):
                    control.validate_alerts_checks(proof)

    def test_alerts_never_accept_image_build_failure_allowances(self):
        self.native['steps'][2]['allowFailure'] = True
        binding = self.reseal_member('qualified-build.original.json', self.native)
        image = self.admission['imageUpdate']['images']['alerts-service']
        image.update(qualifiedBuildSha256=binding['sha256'], providerNative=binding)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'NATIVE_STEPS_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_alerts_reject_extra_images_or_extra_purpose(self):
        original = copy.deepcopy(self.admission)
        for mutate in [lambda value: value['imageUpdate']['images'].update(web=copy.deepcopy(value['imageUpdate']['images']['alerts-service'])), lambda value: value.update(purpose='other')]:
            self.admission = copy.deepcopy(original)
            mutate(self.admission)
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_alerts_bind_the_actual_source_and_immutable_request_generation(self):
        self.proof['substitutions']['_SOURCE_REVISION'] = 'c' * 40
        self.seal_proof()
        self.seal()
        with self.assertRaisesRegex(ValueError, 'ACTUAL_NATIVE_SOURCE'):
            self.submit()
        self.inputs['generation'] = self.admission['cloudRequest']['generation'] = 'latest'
        self.seal()
        with self.assertRaisesRegex(ValueError, 'IMMUTABLE_REQUEST'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_alerts_reject_wrong_or_extra_runtime_slot(self):
        original = copy.deepcopy(self.runtime)
        for mutate in [lambda value: value['slots'][0].update(container='alerts'), lambda value: value['slots'].append(copy.deepcopy(value['slots'][0]))]:
            self.runtime = copy.deepcopy(original)
            mutate(self.runtime)
            binding = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
            self.admission['imageUpdate']['runtimeInput'] = binding
            self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'ALERTS_EXACT_SINGLE_SLOT'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_alerts_require_65_minutes_and_no_sends(self):
        control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15, seconds=1), self.run_command)
        self.admission['sendAuthorized'] = True
        self.seal()
        with self.assertRaisesRegex(ValueError, 'EFFECT_SCOPE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_alerts_do_not_narrow_the_original_six_mode(self):
        self.assertEqual(control.OPERATOR_IMAGE_SERVICES, ['web', 'api-gateway', 'alerts-service', 'mobile-experience-service', 'reports-service', 'topology-service'])
        self.assertEqual(control.OPERATOR_IMAGE_BUILD_STEPS, ['verify-release-provenance', 'buildx'] + control.OPERATOR_IMAGE_SERVICES)
        with self.assertRaisesRegex(ValueError, 'OPERATOR_CHECKS_EXACT'):
            control.validate_operator_checks(self.proof)

    def test_preparer_refuses_mixed_or_nonboolean_alerts_mode_before_effects(self):
        path = Path(__file__).parent / 'operator-label-image-update/prepare.py'
        spec = importlib.util.spec_from_file_location('alerts_prepare', path)
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        self.assertEqual(prepare.SERVICES, control.OPERATOR_IMAGE_SERVICES)
        self.assertEqual(prepare.STEPS, control.OPERATOR_IMAGE_BUILD_STEPS)
        for config in [{'alertsOnly': True, 'webOnly': True}, {'alertsOnly': True, 'gatewayOnly': True}, {'alertsOnly': 'true'}, {'alertsOnly': True, 'sendAuthorized': True}, {'alertsOnly': True, 'providerEffectsAuthorized': True}, {'alertsOnly': True, 'phoneEffectsAuthorized': True}]:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('No commands permitted for invalid mode')) as command:
                prepare.main(config, self.repo / 'not-created')
            command.assert_not_called()



class TopologyImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        OperatorImageBridgeTests.setUp(self)
        self.admission.update(kind=control.TOPOLOGY_IMAGE_KIND, effectType=control.TOPOLOGY_IMAGE_EFFECT)
        self.admission['completeNotAfter'] = (self.now + datetime.timedelta(minutes=80)).isoformat().replace('+00:00', 'Z')
        self.runtime['expiresAt'] = self.runtime['lease']['expiresAt'] = self.admission['completeNotAfter']
        request = json.loads(self.request)
        request['timeout'] = '4800s'
        self.request = json.dumps(request, separators=(',', ':')).encode()
        self.inputs['sha256'] = self.admission['cloudRequest']['sha256'] = control.digest(self.request)
        self.manifest['requestStepSha256'] = [control.digest(json.dumps(step, sort_keys=True, separators=(',', ':')).encode()) for step in request['steps']]
        self.native['steps'] = [{'id': name, 'status': 'SUCCESS'} for name in ['verify-release-provenance', 'buildx', 'topology-service']]
        self.native['results']['images'] = [image for image in self.native['results']['images'] if '/topology-service:' in image['name']]
        self.native['source']['connectedRepository']['revision'] = control.TOPOLOGY_IMAGE_SOURCE
        self.native['substitutions']['_SOURCE_REVISION'] = control.TOPOLOGY_IMAGE_SOURCE
        self.native['id'] = control.TOPOLOGY_IMAGE_BUILD_ID
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.proof['source']['connectedRepository']['revision'] = control.TOPOLOGY_CHECK_SOURCE
        self.proof['substitutions']['_SOURCE_REVISION'] = control.TOPOLOGY_CHECK_SOURCE
        self.proof['steps'] = [
            {'id': name, 'status': 'SUCCESS', 'name': control.TOPOLOGY_CHECK_BUILDERS[index],
             'entrypoint': 'bash', 'env': control.TOPOLOGY_CHECK_ENV[index].copy(),
             'args': [arg.replace('__SOURCE_REVISION__', control.TOPOLOGY_CHECK_SOURCE).replace('__BUILD_ID__', self.proof['id']) for arg in control.TOPOLOGY_CHECK_ARGS[index]],
             **({'allowFailure': True} if index == 0 else {})}
            for index, name in enumerate(control.TOPOLOGY_CHECK_STEPS)
        ]
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['topology-service']
        image.update(imageSourceRevision=control.TOPOLOGY_IMAGE_SOURCE, qualifiedBuildId=control.TOPOLOGY_IMAGE_BUILD_ID, qualifiedStepIds=['verify-release-provenance', 'buildx', 'topology-service'], qualifiedImageServices=['topology-service'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.runtime.update(kind='topology-image-update-v1', images={'topology-service': {key: value for key, value in image.items() if key != 'providerNative'}}, slots=[{'part': 'manifest', 'kind': 'Deployment', 'name': 'topology-service', 'container': 'topology-service', 'service': 'topology-service'}])
        runtime_binding = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest.update(kind='qualified-topology-image-only-live-source-v1', imageUpdate={'baselineRevision': 183, 'images': self.runtime['images']})
        manifest_binding = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.admission['imageUpdate'].update(images={'topology-service': image}, checksStepIds=control.TOPOLOGY_CHECK_STEPS.copy(), runtimeInput=runtime_binding, sourceManifest=manifest_binding)
        self.seal()

    def test_topology_exact_recipe_preview_submission_and_no_retry(self):
        control.validate_topology_checks(self.proof)
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-topology-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_topology_exact_recipe_preserves_all_discovered_cases_and_five_suites(self):
        changes = [
            lambda p: p['steps'][0]['args'].__setitem__(1, p['steps'][0]['args'][1].replace('src/services/sites.service.spec.ts ', '')),
            lambda p: p['steps'][0]['args'].__setitem__(1, p['steps'][0]['args'][1].replace('r.numPendingTests ||', '')),
            lambda p: p['steps'][0]['args'].__setitem__(1, p['steps'][0]['args'][1].replace('r.numPassedTests!==r.numTotalTests', 'false')),
            lambda p: p['steps'][0].update(args=['-cu', 'true']),
            lambda p: p['steps'][0].update(env=['CI=1']),
            lambda p: p['steps'][0].update(name='node:latest'),
            lambda p: p['steps'][0].update(allowFailure=False),
            lambda p: p['steps'][1].update(args=['-ceu', 'true']),
            lambda p: p['steps'][1]['args'].__setitem__(1, p['steps'][1]['args'][1].replace(p['id'], 'other-build')),
            lambda p: p['steps'][2].update(args=['-ceu', 'true']),
            lambda p: p['steps'][2].update(waitFor=['-']),
            lambda p: p['steps'][0].update(dir='other-source'),
            lambda p: p['source']['connectedRepository'].update(revision='c' * 40),
        ]
        for mutate in changes:
            proof = copy.deepcopy(self.proof)
            mutate(proof)
            with self.assertRaises(ValueError):
                control.validate_topology_checks(proof)

    def test_topology_check_child_is_bound_to_the_reviewed_fixture_and_whole_image_tree(self):
        script = self.proof['steps'][0]['args'][1]
        self.assertNotEqual(control.TOPOLOGY_CHECK_SOURCE, control.TOPOLOGY_IMAGE_SOURCE)
        for value in [control.TOPOLOGY_CHECK_SOURCE, control.TOPOLOGY_IMAGE_SOURCE, control.TOPOLOGY_IMAGE_TREE, control.TOPOLOGY_IMAGE_BUILD_ID, control.TOPOLOGY_CHECK_FIXTURE, control.TOPOLOGY_CHECK_OLD_BLOB, control.TOPOLOGY_CHECK_REVIEWED_BLOB]:
            self.assertIn(value, script)
        for required in ['command -v git', 'parents.length!==1', "['cat-file','-p','HEAD']", 'GIT_INDEX_FILE', "['read-tree','HEAD']", "'100644 '+reviewedBlob", "['update-index','--cacheinfo'", "['write-tree','--missing-ok']", 'source-equivalence.actual.json']:
            self.assertIn(required, script)
        self.assertLess(script.index('write-tree'), script.index('corepack enable pnpm'))
        self.assertIn('Whole-source equivalence missing', self.proof['steps'][2]['args'][1])
        for old, new in [(control.TOPOLOGY_CHECK_SOURCE, control.TOPOLOGY_IMAGE_SOURCE), (control.TOPOLOGY_IMAGE_TREE, '0' * 40), (control.TOPOLOGY_IMAGE_BUILD_ID, '0' * 36), (control.TOPOLOGY_CHECK_REVIEWED_BLOB, '0' * 40), (control.TOPOLOGY_CHECK_FIXTURE, 'services/topology/src/domains/topology/topology.service.ts'), ('parents.length!==1', 'false'), ("'100644 '+reviewedBlob", "'100755 '+reviewedBlob")]:
            proof = copy.deepcopy(self.proof)
            proof['steps'][0]['args'][1] = script.replace(old, new)
            with self.assertRaisesRegex(ValueError, 'RECIPE_OR_FINAL_GATE_CHANGED'):
                control.validate_topology_checks(proof)
        for field in ['source', 'substitutions']:
            proof = copy.deepcopy(self.proof)
            if field == 'source':
                proof[field]['connectedRepository']['revision'] = control.TOPOLOGY_IMAGE_SOURCE
            else:
                proof[field]['_SOURCE_REVISION'] = control.TOPOLOGY_IMAGE_SOURCE
            with self.assertRaisesRegex(ValueError, 'FOCUSED_SOURCE_CHANGED'):
                control.validate_topology_checks(proof)

    def test_topology_check_child_cannot_replace_the_fixed_runtime_image_build(self):
        for field, value in [('imageSourceRevision', control.TOPOLOGY_CHECK_SOURCE), ('qualifiedBuildId', '12345678-1234-1234-1234-123456789abc')]:
            admission = copy.deepcopy(self.admission)
            admission['imageUpdate']['images']['topology-service'][field] = value
            with self.assertRaisesRegex(ValueError, 'TOPOLOGY_FIXED_NATIVE_IMAGE_REQUIRED'):
                control.validate(self.inputs, admission, self.repo, self.now, self.run_command)

    def test_topology_closed_focused_step_envelope(self):
        original = copy.deepcopy(self.proof)
        for mutate in [lambda p: p['steps'][0].update(status='FAILURE'), lambda p: p['steps'][1].update(status='FAILURE'), lambda p: p['steps'][2].update(status='FAILURE'), lambda p: p['steps'][1].update(allowFailure=True), lambda p: p['steps'][2].update(allowFailure=True), lambda p: p['steps'][0].update(allowExitCodes=[0]), lambda p: p['steps'][0].update(exitCode=1), lambda p: p['steps'].pop()]:
            self.proof = copy.deepcopy(original)
            mutate(self.proof)
            self.seal_proof()
            self.seal()
            with self.assertRaisesRegex(ValueError, 'NATIVE_STEPS_CHANGED'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_topology_source_and_closed_scope_refusals(self):
        original = copy.deepcopy(self.admission)
        for mutate in [lambda a: a['imageUpdate']['images'].update(web=copy.deepcopy(a['imageUpdate']['images']['topology-service'])), lambda a: a.update(purpose='other'), lambda a: a.update(sendAuthorized=True), lambda a: a.update(providerEffectsAuthorized=True), lambda a: a.update(phoneEffectsAuthorized=True)]:
            self.admission = copy.deepcopy(original)
            mutate(self.admission)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'CLOSED_|EFFECT_SCOPE'):
                self.submit()
        self.admission = original
        self.proof['substitutions']['_SOURCE_REVISION'] = 'c' * 40
        self.seal_proof()
        self.seal()
        with self.assertRaisesRegex(ValueError, 'ACTUAL_NATIVE_SOURCE'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_topology_65_minute_reserve_and_generation_are_required(self):
        control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15, seconds=1), self.run_command)
        self.inputs['generation'] = self.admission['cloudRequest']['generation'] = 'latest'
        self.seal()
        with self.assertRaisesRegex(ValueError, 'IMMUTABLE_REQUEST'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_topology_rejects_native_image_failure_allowance_and_extra_result(self):
        original = copy.deepcopy(self.native)
        for mutate in [lambda n: n['steps'][2].update(allowFailure=True), lambda n: n['results']['images'].append(copy.deepcopy(n['results']['images'][0]))]:
            self.native = copy.deepcopy(original)
            mutate(self.native)
            provider = self.reseal_member('qualified-build.original.json', self.native)
            image = self.admission['imageUpdate']['images']['topology-service']
            image.update(qualifiedBuildSha256=provider['sha256'], providerNative=provider)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'NATIVE_STEPS_CHANGED|NATIVE_RESULTS_INVENTORY'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_topology_exact_slot_and_read_only_capability_helper_are_required(self):
        original = copy.deepcopy(self.runtime)
        for mutate in [lambda r: r['slots'][0].update(container='other'), lambda r: r['slots'].append(copy.deepcopy(r['slots'][0]))]:
            self.runtime = copy.deepcopy(original)
            mutate(self.runtime)
            self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
            self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'TOPOLOGY_EXACT_SINGLE_SLOT'):
                self.submit()
        self.runtime = original
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['controlFiles'][:] = [m for m in self.manifest['controlFiles'] if m['path'] != 'reports-image-update-runtime/drawing-capability.cjs']
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'MANDATORY_CONTROL_MEMBER'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_preparer_refuses_mixed_nonboolean_and_send_topology_modes_before_commands(self):
        path = Path(__file__).parent / 'operator-label-image-update/prepare.py'
        spec = importlib.util.spec_from_file_location('topology_prepare', path)
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        self.assertEqual(prepare.SERVICES, control.OPERATOR_IMAGE_SERVICES)
        self.assertEqual(prepare.STEPS, control.OPERATOR_IMAGE_BUILD_STEPS)
        configs = [{'topologyOnly': True, other: True} for other in ['alertsOnly', 'webOnly', 'gatewayOnly']]
        configs += [{'topologyOnly': 'true'}] + [{'topologyOnly': True, key: True} for key in ['sendAuthorized', 'providerEffectsAuthorized', 'phoneEffectsAuthorized']]
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('Invalid mode cannot run commands')) as command:
                prepare.main(config, self.repo / 'not-created')
            command.assert_not_called()



class PriorityRecipeTests(unittest.TestCase):
    def proof(self, name):
        recipe = control.PRIORITY_CHECK_RECIPES[name]
        build_id = '12345678-1234-1234-1234-123456789abc'
        steps = copy.deepcopy(recipe['steps'])
        for step in steps:
            step.update(status='SUCCESS', exitCode=0)
            step['args'] = [a.replace('__BUILD_ID__', build_id) for a in step['args']]
        return {'id': build_id, 'source': {'connectedRepository': {'revision': recipe['source']}}, 'substitutions': {'_SOURCE_REVISION': recipe['source']}, 'steps': steps}

    def test_all_three_exact_native_recipes_and_dispatch(self):
        for name in control.PRIORITY_CHECK_RECIPES:
            proof = self.proof(name)
            control.validate_priority_checks(proof, name)
            self.assertTrue(control.priority_checks_selected(proof))
        control.validate_topology_checks(self.proof('topology'))
        control.validate_web_checks(self.proof('web-inventory-consumer'))
        joint = self.proof('gateway-iam')
        self.assertEqual(control.operator_check_steps(gateway=True, checks=joint), control.operator_check_steps(iam=True, checks=joint))
        self.assertEqual(control.operator_check_steps(gateway=True, checks={'steps': []}), ['dependencies', 'gateway'])
        self.assertEqual(control.operator_check_steps(web=True, checks={'steps': []}), control.WEB_CHECK_STEPS)

    def test_recipe_source_builder_environment_payload_gate_and_retention_are_bound(self):
        for name in control.PRIORITY_CHECK_RECIPES:
            original = self.proof(name)
            for mutate in [lambda p: p['source']['connectedRepository'].update(revision='b'*40), lambda p: p['substitutions'].update(_SOURCE_REVISION='b'*40), lambda p: p['steps'][0].update(name='node:latest'), lambda p: p['steps'][0].update(env=[]), lambda p: p['steps'][0].update(args=['-cu','true']), lambda p: p['steps'][1].update(args=['-ceu','true']), lambda p: p['steps'][2].update(args=['-ceu','true']), lambda p: p['steps'][1].update(waitFor=['-']), lambda p: p['steps'][0].update(dir='elsewhere'), lambda p: p['steps'][0].update(secretEnv=['TOKEN']), lambda p: p['steps'].reverse()]:
                proof = copy.deepcopy(original)
                mutate(proof)
                with self.assertRaises(ValueError, msg=name):
                    control.validate_priority_checks(proof, name)

    def test_native_success_does_not_admit_nonzero_exit_or_allowexitcodes(self):
        for name in control.PRIORITY_CHECK_RECIPES:
            original = self.proof(name)
            for index in range(3):
                for field, value in [('status','FAILURE'), ('exitCode',1), ('allowExitCodes',[0]), ('allowFailure', index != 0)]:
                    proof = copy.deepcopy(original)
                    proof['steps'][index][field] = value
                    with self.assertRaises(ValueError, msg=(name,index,field)):
                        control.validate_priority_checks(proof, name)

    def test_gateway_split_cannot_be_rejoined_or_truncated(self):
        proof = self.proof('gateway-iam')
        args = proof['steps'][0]['args']
        self.assertEqual(len(args), 5)
        self.assertTrue(all(len(a.encode('utf-8')) <= 10000 for a in args))
        args[3:] = [''.join(args[3:])]
        with self.assertRaises(ValueError):
            control.validate_priority_checks(proof, 'gateway-iam')


class IamImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        GatewayImageBridgeTests.setUp(self)
        revision = control.PRIORITY_CHECK_RECIPES['gateway-iam']['source']
        self.admission.update(kind=control.IAM_IMAGE_KIND, effectType=control.IAM_IMAGE_EFFECT)
        image = copy.deepcopy(self.admission['imageUpdate']['images']['api-gateway'])
        self.native['source']['connectedRepository']['revision'] = revision
        self.native['substitutions']['_SOURCE_REVISION'] = revision
        self.native['steps'][-1]['id'] = 'iam-service'
        self.native['results']['images'][0]['name'] = self.native['results']['images'][0]['name'].replace('/api-gateway', '/iam-service')
        provider = self.reseal_member('qualified-build.original.json', self.native)
        image.update(imageSourceRevision=revision, qualifiedStepIds=['verify-release-provenance','buildx','iam-service'], qualifiedImageServices=['iam-service'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.proof.update(PriorityRecipeTests.proof(self, 'gateway-iam'))
        self.admission['qualification']['buildId'] = self.proof['id']
        self.proof.update(projectId='veyviz-staging', status='SUCCESS')
        self.proof['source']['connectedRepository']['repository'] = self.native['source']['connectedRepository']['repository']
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        self.runtime.update(kind='iam-image-update-v1', images={'iam-service': {k:v for k,v in image.items() if k != 'providerNative'}}, slots=[
            {'part':'manifest','kind':'Deployment','name':'iam-service','container':'iam-service','service':'iam-service'},
            {'part':'hooks','kind':'Job','name':'tenant-client-reconcile','container':'reconcile','service':'iam-service'},
        ])
        runtime = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest.update(kind='qualified-iam-image-only-live-source-v1', imageUpdate={'baselineRevision':183,'images':self.runtime['images']})
        manifest = self.bind(self.repo/'source-manifest.json', self.manifest)
        self.admission['imageUpdate'].update(images={'iam-service':image}, checksStepIds=control.priority_check_steps('gateway-iam'), runtimeInput=runtime, sourceManifest=manifest)
        self.seal()

    def test_iam_single_image_exact_joint_checks_preview_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo/'canonical-iam-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_iam_rejects_joint_image_effect_or_wrong_slot(self):
        original = copy.deepcopy(self.runtime)
        for mutate in [
            lambda r: r['slots'][0].update(container='api-gateway'),
            lambda r: r['slots'].append(copy.deepcopy(r['slots'][0])),
            lambda r: r['slots'].pop(0),
            lambda r: r['slots'].pop(),
            lambda r: r['slots'][1].update(name='other-hook'),
            lambda r: r['slots'][1].update(container='iam-service'),
            lambda r: r['slots'][1].update(part='manifest'),
            lambda r: r['slots'].append({**r['slots'][1], 'name':'extra-hook'}),
        ]:
            self.runtime = copy.deepcopy(original)
            mutate(self.runtime)
            self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
            self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo/'source-manifest.json', self.manifest)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'IAM_EXACT_TWO_SLOTS'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_iam_retains_65minute_reserve(self):
        control.validate(self.inputs,self.admission,self.repo,self.now+datetime.timedelta(minutes=15),self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs,self.admission,self.repo,self.now+datetime.timedelta(minutes=15,seconds=1),self.run_command)

    def test_iam_preparer_rejects_mixed_flags_and_effects_before_commands(self):
        spec = importlib.util.spec_from_file_location('iam_prepare',Path(__file__).parent/'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        configs = [{'iamOnly':True,k:True} for k in ['gatewayOnly','webOnly','alertsOnly','topologyOnly','providerEffectsAuthorized','phoneEffectsAuthorized','sendAuthorized']]+[{'iamOnly':'true'}]
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess,'check_output',side_effect=AssertionError('No commands')) as command:
                prepare.main(config,self.repo/'not-created')
            command.assert_not_called()


class SetupBundleImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        GatewayImageBridgeTests.setUp(self)
        self.admission.update(kind=control.SETUP_BUNDLE_KIND, effectType=control.SETUP_BUNDLE_EFFECT)
        images, check_bindings = {}, {}
        self.bundle_builds, self.bundle_checks = {}, {}
        for service, fixed in control.SETUP_BUNDLE_IMAGES.items():
            build = copy.deepcopy(self.native)
            build.update(id=fixed['buildId'])
            build['source']['connectedRepository']['revision'] = fixed['source']
            build['substitutions']['_SOURCE_REVISION'] = fixed['source']
            build['steps'] = [{'id': step, 'status': 'SUCCESS'} for step in ['verify-release-provenance', 'buildx', service]]
            build['results']['images'] = [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture', 'digest': fixed['digest']}]
            provider = self.member('qualified-build.' + service + '.original.json', build)
            self.bundle_builds[service] = build
            check = PriorityRecipeTests.proof(self, fixed['recipe'])
            previous_id = check['id']
            check.update(id=fixed['checkId'], projectId='veyviz-staging', status='SUCCESS')
            check['source']['connectedRepository']['repository'] = build['source']['connectedRepository']['repository']
            for step in check['steps']:
                step['args'] = [arg.replace(previous_id, fixed['checkId']) for arg in step['args']]
            self.bundle_checks[service] = check
            check_bindings[service] = self.member('checks.' + service + '.original.json', check)
            images[service] = {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': fixed['digest'], 'imageSourceRevision': fixed['source'], 'qualifiedBuildId': fixed['buildId'], 'qualifiedBuildSha256': provider['sha256'], 'qualifiedStepIds': ['verify-release-provenance', 'buildx', service], 'qualifiedImageServices': [service], 'providerNative': provider}
        self.proof = copy.deepcopy(self.bundle_checks['topology-service'])
        self.admission['qualification']['buildId'] = self.proof['id']
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        self.runtime.update(kind='setup-bundle-image-update-v1', baselineRevision=196, slots=copy.deepcopy(control.SETUP_BUNDLE_SLOTS), controllerUids={'Deployment/controller-' + str(i): 'uid-' + str(i) for i in range(35)})
        self.admission['imageUpdate'].update(baselineRevision=196, images=images, checksStepIds=control.priority_check_steps('topology'), checksNative=check_bindings)
        self.manifest['kind'] = 'qualified-setup-bundle-image-only-live-source-v1'
        self.reseal_bundle()

    def reseal_bundle(self):
        self.runtime['images'] = {service: {k: v for k, v in image.items() if k != 'providerNative'} for service, image in self.admission['imageUpdate']['images'].items()}
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': 196, 'images': self.runtime['images']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    def test_setup_bundle_three_originals_one_exact_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertEqual(json.loads(self.posts[0])['timeout'], '4800s')
        self.assertTrue((self.repo / 'canonical-setup-bundle-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_setup_bundle_missing_extra_or_mixed_check_originals_refused(self):
        for change in [lambda u: u['checksNative'].pop('web'), lambda u: u['checksNative'].update(other=u['checksNative']['web']), lambda u: u['checksNative'].update(web=u['checksNative']['api-gateway']), lambda u: u.pop('checksNative')]:
            self.setUp()
            change(self.admission['imageUpdate'])
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_setup_bundle_resealed_native_check_failures_or_weaker_recipe_refused(self):
        for service in control.SETUP_BUNDLE_SERVICES:
            for change in [lambda c: c.update(syntheticMerged=True), lambda c: c['steps'][0].update(status='FAILURE'), lambda c: c['steps'][-1].update(args=['-ceu', 'true']), lambda c: c['steps'][1].update(allowExitCodes=[0]), lambda c: c['source']['connectedRepository'].update(revision='b'*40), lambda c: c.update(id='12345678-1234-1234-1234-123456789abc')]:
                self.setUp()
                check = copy.deepcopy(self.bundle_checks[service])
                change(check)
                self.admission['imageUpdate']['checksNative'][service] = self.reseal_member('checks.' + service + '.original.json', check)
                self.reseal_bundle()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_setup_bundle_resealed_image_failures_and_synthetic_receipts_refused(self):
        for service in control.SETUP_BUNDLE_SERVICES:
            for change in [lambda b: b.update(synthetic=True), lambda b: b['steps'][2].update(status='FAILURE'), lambda b: b['results']['images'][0].update(digest='sha256:'+'0'*64), lambda b: b['results']['images'].append(copy.deepcopy(b['results']['images'][0])), lambda b: b['source']['connectedRepository'].update(revision='b'*40)]:
                self.setUp()
                build = copy.deepcopy(self.bundle_builds[service])
                change(build)
                provider = self.reseal_member('qualified-build.' + service + '.original.json', build)
                self.admission['imageUpdate']['images'][service].update(providerNative=provider, qualifiedBuildSha256=provider['sha256'])
                self.reseal_bundle()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_setup_bundle_closed_image_scope_cannot_borrow_common_source(self):
        for change in [lambda u: u['images'].pop('web'), lambda u: u['images'].update({'iam-service': copy.deepcopy(u['images']['web'])}), lambda u: u['images']['topology-service'].update(imageSourceRevision=control.SETUP_BUNDLE_IMAGES['web']['source']), lambda u: u['images']['web'].update(qualifiedImageServices=['web', 'api-gateway']), lambda u: u['images']['web'].update(toDigest='sha256:'+'9'*64), lambda u: u.update(phase='topology')]:
            self.setUp()
            change(self.admission['imageUpdate'])
            self.reseal_bundle()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_setup_bundle_exact_eight_slots_and_all35_controller_uids_required(self):
        for change in [lambda r: r['slots'].pop(), lambda r: r['slots'].append(copy.deepcopy(r['slots'][0])), lambda r: r['slots'][3].update(name='other-hook'), lambda r: r['slots'][3].update(container='other'), lambda r: r['controllerUids'].pop('Deployment/controller-0')]:
            self.setUp()
            change(self.runtime)
            self.reseal_bundle()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_setup_bundle_retains_65minute_reserve_and_readonly_capability_control(self):
        control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15,seconds=1), self.run_command)
        self.manifest['controlFiles'] = [m for m in self.members if m['path'] != 'reports-image-update-runtime/drawing-capability.cjs']
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo/'source-manifest.json', self.manifest)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'MANDATORY_CONTROL'):
            self.submit()

    def test_setup_bundle_preparer_refuses_mixed_modes_missing_inputs_and_sends_before_commands(self):
        spec = importlib.util.spec_from_file_location('setup_bundle_prepare', Path(__file__).parent/'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        configs = [{'bundleOnly':True, k:True} for k in ['iamOnly', 'gatewayOnly', 'webOnly', 'alertsOnly', 'topologyOnly', 'providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']] + [{'bundleOnly':'true'}, {'bundleOnly':True}, {'bundleOnly':True,'imageInputs':{'web':{}}}]
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess,'check_output',side_effect=AssertionError('No commands')) as command:
                prepare.main(config, self.repo/'not-created')
            command.assert_not_called()


class JpegPreviewBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        GatewayImageBridgeTests.setUp(self)
        self.admission.update(kind=control.JPEG_PREVIEW_KIND, effectType=control.JPEG_PREVIEW_EFFECT)
        self.proof['steps'] = [{**step, 'status': 'SUCCESS'} for step in control.jpeg_check_recipe('b' * 40, self.proof['id'])]
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        images = {}
        for index, service in enumerate(control.JPEG_PREVIEW_SERVICES):
            build = copy.deepcopy(self.native)
            build['id'] = '12345678-1234-1234-1234-123456789ab' + str(index)
            build['source']['connectedRepository']['revision'] = control.JPEG_IMAGE_SOURCE
            build['substitutions']['_SOURCE_REVISION'] = control.JPEG_IMAGE_SOURCE
            build['steps'] = [{'id': s, 'status': 'SUCCESS'} for s in ['verify-release-provenance', 'buildx', service]]
            build['results']['images'] = [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture', 'digest': 'sha256:' + str(index + 1) * 64}]
            binding = self.member('qualified-build.' + service + '.original.json', build)
            images[service] = {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': build['results']['images'][0]['digest'], 'imageSourceRevision': control.JPEG_IMAGE_SOURCE, 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': binding['sha256'], 'qualifiedStepIds': [s['id'] for s in build['steps']], 'qualifiedImageServices': [service], 'providerNative': binding}
        self.runtime.update(kind='jpeg-preview-repair-v1', baselineRevision=201, slots=copy.deepcopy(control.JPEG_PREVIEW_SLOTS), controllerUids={'Deployment/protected-' + str(i): 'uid-' + str(i) for i in range(35)}, repair={'enabled': True, 'egressCidr': '203.0.113.10/32', 'egressCidrBefore': None, 'checkSourceRevision': 'b' * 40, 'chart': {}, 'parts': {'manifest': [], 'hooks': []}, 'aclBefore': 'before', 'aclAfter': 'after', 'processorMessageBefore': 'optional absent', 'processorMessageAfter': 'processor ready'})
        self.admission['imageUpdate'].update(baselineRevision=201, images=images, checksStepIds=[s['id'] for s in self.proof['steps']], repair=copy.deepcopy(self.runtime['repair']))
        self.manifest['kind'] = 'qualified-jpeg-preview-repair-live-source-v1'
        self.reseal_jpeg()

    def reseal_jpeg(self):
        self.runtime['images'] = {s: {k: v for k, v in i.items() if k != 'providerNative'} for s, i in self.admission['imageUpdate']['images'].items()}
        self.admission['imageUpdate']['repair'] = copy.deepcopy(self.runtime['repair'])
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': 201, 'images': self.runtime['images'], 'repair': self.runtime['repair']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    def test_jpeg_exact_original_submission_and_no_unchanged_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-jpeg-preview-repair-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_jpeg_exact_recipe_and_zero_skip_gate_cannot_be_resealed_away(self):
        original = copy.deepcopy(self.proof)
        for change in [lambda p: p['steps'].pop(), lambda p: p['steps'][1].update(args=['-ceu', 'true']), lambda p: p['steps'][1].update(name='node:latest'), lambda p: p['steps'][2].update(allowFailure=False), lambda p: p['steps'][3].update(waitFor=['-']), lambda p: p['steps'][-1].update(args=['-e', 'true'])]:
            self.proof = copy.deepcopy(original)
            change(self.proof)
            self.seal_proof()
            self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
            self.seal()
            with self.assertRaises(ValueError):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_jpeg_recipe_closes_paths_permissions_logs_and_the_one_explicit_omission(self):
        recipe = control.jpeg_check_recipe('b' * 40, self.proof['id'])
        script = recipe[1]['args'][1]
        selected = next(line for line in script.splitlines() if line.startswith('node --test ')).split()
        directory = Path(__file__).parents[2] / 'services/runtime-config-controller/test'
        for file in directory.glob('*.test.mjs'):
            path = 'services/runtime-config-controller/test/' + file.name
            self.assertEqual(path in selected, file.name != 'ai-sync.mock-e2e.test.mjs')
        self.assertIn('libs/runtime-config/test/*.test.mjs', selected)
        self.assertIn('services/runtime-config-refresher/src/renderers.test.mjs', selected)
        self.assertNotIn('pnpm --filter @veyviz/topology build', script)
        self.assertIn('omissions.actual.json', script)
        self.assertIn('passed:false', script)
        self.assertLess(script.index('chmod 1777 /workspace/jpeg-checks'), script.index('corepack enable pnpm'))
        self.assertIn('node.log', script)
        self.assertIn('node.exit', script)
        self.assertLess(script.index('node --check tools/deploy/reports-image-update.cjs'), script.index('corepack enable pnpm'))
        self.assertLess(script.index('node --check tools/deploy/reports-image-update.test.cjs'), script.index('corepack enable pnpm'))
        self.assertEqual(len(control.JPEG_FIXTURE_PATHS), 23)
        self.assertEqual(len(set(control.JPEG_FIXTURE_PATHS)), 23)
        self.assertTrue(all(p == 'prospective-gate-policy.actual.json' or p.startswith(('prospective-policy-evidence/', 'prospective-source/')) for p in control.JPEG_FIXTURE_PATHS))
        self.assertIn('os.chown(file,65532,-1)', recipe[0]['args'][1])
        self.assertIn('os.chmod(file,0o400)', recipe[0]['args'][1])
        self.assertIn('os.chmod(parent,0o500)', recipe[0]['args'][1])
        self.assertIn('os.getuid()==65532', recipe[2]['args'][1])
        self.assertLess(recipe[2]['args'][1].index('fixture-readability.actual.json'), recipe[2]['args'][1].index('subprocess.run'))
        self.assertIn('TemporaryDirectory', recipe[2]['args'][1])
        self.assertNotIn('/workspace/jpeg-python-deps', recipe[2]['args'][1])
        self.assertIn('PYTHONDONTWRITEBYTECODE=1', recipe[2]['env'])
        self.assertIn('python.log', recipe[2]['args'][1])
        self.assertIn('python.exit', recipe[2]['args'][1])
        self.assertEqual(recipe[3]['id'], 'retain-jpeg-checks')
        self.assertEqual(recipe[4]['id'], 'require-jpeg-checks')
        self.assertIn("+'.exit'", recipe[4]['args'][1])

    def test_jpeg_whole_source_equivalence_pins_parent_tree_modes_and_exact_five_controls(self):
        recipe = control.jpeg_check_recipe('b' * 40, self.proof['id'])
        script = recipe[1]['args'][1]
        self.assertEqual(control.JPEG_IMAGE_SOURCE, '4585582394485b2ec0800df0f26c89cb20f26fd6')
        self.assertEqual(control.JPEG_IMAGE_TREE, '77eca196f68c719bcfe7af1f78fdc8cbbc396539')
        self.assertEqual(len(control.JPEG_CONTROL_BASE_BLOBS), 5)
        for name, blob in control.JPEG_CONTROL_BASE_BLOBS.items():
            self.assertIn(name, script)
            self.assertIn(blob, script)
        for required in ['parents.length!==1', "['cat-file','-p','HEAD']", 'GIT_INDEX_FILE', "['read-tree','HEAD']", "'100644 '+blob", "['update-index','--cacheinfo'", "['write-tree','--missing-ok']", 'source-equivalence.actual.json']:
            self.assertIn(required, script)
        self.assertNotIn('git fetch', script)
        self.assertIn('Whole-source equivalence missing', recipe[-1]['args'][1])
        original = copy.deepcopy(self.proof)
        for change in [lambda p: p['steps'][1]['args'].__setitem__(1, p['steps'][1]['args'][1].replace(control.JPEG_IMAGE_TREE, '0' * 40)), lambda p: p['steps'][1]['args'].__setitem__(1, p['steps'][1]['args'][1].replace('parents.length!==1', 'false')), lambda p: p['steps'][1]['args'].__setitem__(1, p['steps'][1]['args'][1].replace("'100644 '+blob", "'100755 '+blob"))]:
            self.proof = copy.deepcopy(original)
            change(self.proof)
            self.seal_proof()
            self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
            self.seal()
            with self.assertRaisesRegex(ValueError, 'CHECK_RECIPE_CHANGED'):
                self.submit()
        self.assertEqual(self.posts, [])

    def test_jpeg_closed_image_scope_and_all_baseline_uids_required(self):
        original = copy.deepcopy(self.admission)
        for service in control.JPEG_PREVIEW_SERVICES:
            self.admission = copy.deepcopy(original)
            self.admission['imageUpdate']['images'].pop(service)
            self.seal()
            with self.assertRaisesRegex(ValueError, 'CLOSED_SERVICES'):
                self.submit()
        self.admission = original
        self.runtime['controllerUids'].pop('Deployment/protected-0')
        self.reseal_jpeg()
        with self.assertRaisesRegex(ValueError, 'ALL_CONTROLLER_UIDS'):
            self.submit()

    def test_jpeg_full_configuration_and_source_manifest_must_bind_same_bytes(self):
        self.runtime['repair']['parts']['manifest'].append({'kind': 'unexpected'})
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()
        with self.assertRaisesRegex(ValueError, 'REPAIR_BINDING'):
            self.submit()

    def test_jpeg_reserved_rollback_time_is_not_spent_by_preparation(self):
        control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now + datetime.timedelta(minutes=15, seconds=1), self.run_command)

    def test_jpeg_forward_images_cannot_borrow_checks_from_another_source(self):
        for image in self.admission['imageUpdate']['images'].values():
            image['imageSourceRevision'] = 'c' * 40
        self.reseal_jpeg()
        with self.assertRaisesRegex(ValueError, 'FIXED_IMAGE_SOURCE_REQUIRED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_jpeg_manual_rollback_is_not_an_arbitrary_source_qualification_escape(self):
        self.runtime['repair']['enabled'] = False
        self.reseal_jpeg()
        with self.assertRaisesRegex(ValueError, 'REPAIR_BINDING'):
            self.submit()
        self.assertEqual(self.posts, [])


class ReportsOwnerSummaryImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        GatewayImageBridgeTests.setUp(self)
        self.admission.update(kind=control.REPORT_OWNER_SUMMARY_KIND, effectType=control.REPORT_OWNER_SUMMARY_EFFECT)
        images, checks, hashes = {}, {}, {}
        self.owner_builds, self.owner_checks = {}, {}
        for i, service in enumerate(control.REPORT_OWNER_SUMMARY_SERVICES):
            revision = str(i + 1) * 40
            build = copy.deepcopy(self.native)
            build['id'] = '0000000' + str(i) + '-1234-1234-1234-123456789abc'
            build['source']['connectedRepository']['revision'] = revision
            build['substitutions']['_SOURCE_REVISION'] = revision
            build['steps'] = [{'id': step, 'status': 'SUCCESS'} for step in control.REPORT_OWNER_SUMMARY_BUILD_STEPS[service]]
            build['results']['images'] = [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture', 'digest': 'sha256:' + str(i + 1) * 64}]
            provider = self.member('qualified-build.' + service + '.original.json', build)
            self.owner_builds[service] = build
            check = copy.deepcopy(build)
            check['id'] = '1000000' + str(i) + '-1234-1234-1234-123456789abc'
            check.pop('results')
            check['options'] = {'logging': 'CLOUD_LOGGING_ONLY', 'pool': {}, 'workerRelease': 'legacy'}
            recipe = [{'id': 'owner-checks', 'name': 'pinned-node', 'entrypoint': 'bash', 'args': ['-ceu', 'source=${_SOURCE_REVISION}; build=$BUILD_ID; status=$$?'], 'allowFailure': True}, {'id': 'enforce-owner-checks', 'name': 'pinned-node', 'entrypoint': 'bash', 'args': ['-ceu', 'test complete = complete']}]
            hashes[service] = control.report_owner_summary_check_steps_sha256(recipe, revision)
            check['steps'] = copy.deepcopy(recipe)
            check['steps'][0]['args'][1] = 'source=' + revision + '; build=' + check['id'] + '; status=$?'
            for step in check['steps']:
                step.update(status='SUCCESS', exitCode=0, timing={'startTime': 'retained'})
            self.owner_checks[service] = check
            checks[service] = self.member('owner-checks.' + service + '.original.json', check)
            images[service] = {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': build['results']['images'][0]['digest'], 'imageSourceRevision': revision, 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': provider['sha256'], 'qualifiedStepIds': control.REPORT_OWNER_SUMMARY_BUILD_STEPS[service].copy(), 'qualifiedImageServices': [service], 'providerNative': provider}
        patcher = patch.object(control, 'REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256', hashes)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.proof = copy.deepcopy(self.owner_checks['web'])
        self.admission['qualification']['buildId'] = self.proof['id']
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        self.runtime.update(kind='reports-owner-summary-image-update-v1', baselineRevision=207, slots=copy.deepcopy(control.REPORT_OWNER_SUMMARY_SLOTS), controllerUids={'Deployment/controller-' + str(i): 'uid-' + str(i) for i in range(36)})
        self.admission['imageUpdate'].update(baselineRevision=207, images=images, checksStepIds=[step['id'] for step in self.proof['steps']], checksNative=checks)
        self.manifest['kind'] = 'qualified-reports-owner-summary-image-only-live-source-v1'
        self.reseal_owner_summary()

    def reseal_owner_summary(self):
        self.runtime['images'] = {service: {k: v for k, v in image.items() if k != 'providerNative'} for service, image in self.admission['imageUpdate']['images'].items()}
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': 207, 'images': self.runtime['images']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    def test_five_independent_sources_preview_exact_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-reports-owner-summary-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_five_recipe_normalization_uses_actual_source_and_only_cloud_escapes(self):
        for service, check in self.owner_checks.items():
            actual = control.report_owner_summary_check_steps_sha256(check['steps'], check['substitutions']['_SOURCE_REVISION'], check['id'])
            self.assertEqual(actual, control.REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256[service])
        with self.assertRaises(ValueError), patch.object(control, 'REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256', dict.fromkeys(control.REPORT_OWNER_SUMMARY_SERVICES, 'ROOT_REQUIRED')):
            self.submit()

    def test_five_identical_steps_cannot_change_build_execution_options_or_substitutions(self):
        for service, original in self.owner_checks.items():
            revision = original['substitutions']['_SOURCE_REVISION']
            for change in [lambda c: c['options'].update(env=['NODE_OPTIONS=--require=/unreviewed']), lambda c: c['options'].update(secretEnv=['TOKEN']), lambda c: c['options'].update(volumes=[{'name': 'extra', 'path': '/extra'}]), lambda c: c['options'].update(automapSubstitutions=True), lambda c: c['options'].update(dynamicSubstitutions=True), lambda c: c['substitutions'].update(_EXTRA='unreviewed'), lambda c: c.update(availableSecrets={'secretManager': []})]:
                changed = copy.deepcopy(original)
                change(changed)
                self.assertEqual(changed['steps'], original['steps'])
                with self.assertRaises(ValueError):
                    control.validate_report_owner_summary_checks(changed, service, revision)

    def test_five_request_envelope_and_native_substitution_produce_same_recipe_pin(self):
        for service, native in self.owner_checks.items():
            revision = native['substitutions']['_SOURCE_REVISION']
            steps = [{k: copy.deepcopy(v) for k, v in step.items() if k not in ['status', 'exitCode', 'timing']} for step in native['steps']]
            steps[0]['args'][1] = 'source=${_SOURCE_REVISION}; build=$BUILD_ID; status=$$?'
            request = {'steps': steps, 'options': {'logging': 'CLOUD_LOGGING_ONLY'}, 'substitutions': {'_SOURCE_REVISION': revision}, 'source': copy.deepcopy(native['source'])}
            self.assertEqual(control.report_owner_summary_check_request_sha256(request, revision), control.REPORT_OWNER_SUMMARY_CHECK_STEP_SHA256[service])
            request['options']['env'] = ['NODE_OPTIONS=unreviewed']
            with self.assertRaisesRegex(ValueError, 'BUILD_OPTIONS'):
                control.report_owner_summary_check_request_sha256(request, revision)

    def test_five_checks_reject_source_or_recipe_or_success_changes_even_if_resealed(self):
        for service in control.REPORT_OWNER_SUMMARY_SERVICES:
            for change in [lambda c: c.update(synthetic=True), lambda c: c['source']['connectedRepository'].update(revision='f' * 40), lambda c: c['steps'][0].update(status='FAILURE'), lambda c: c['steps'][-1].update(args=['-ceu', 'true']), lambda c: c['steps'][0].update(allowExitCodes=[0]), lambda c: c['steps'][0].update(secretEnv=['UNREVIEWED'])]:
                self.setUp()
                check = copy.deepcopy(self.owner_checks[service])
                change(check)
                self.admission['imageUpdate']['checksNative'][service] = self.reseal_member('owner-checks.' + service + '.original.json', check)
                self.reseal_owner_summary()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_five_missing_extra_or_swapped_checks_are_rejected(self):
        for change in [lambda u: u['checksNative'].pop('watchlist-service'), lambda u: u['checksNative'].update(other=u['checksNative']['web']), lambda u: u['checksNative'].update(web=u['checksNative']['recordings-service']), lambda u: u['images'].pop('lpr-service'), lambda u: u['images'].update({'api-gateway': copy.deepcopy(u['images']['web'])})]:
            self.setUp()
            change(self.admission['imageUpdate'])
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_five_native_images_cannot_borrow_sources_or_results(self):
        for service in control.REPORT_OWNER_SUMMARY_SERVICES:
            for change in [lambda b: b.update(syntheticMerged=True), lambda b: b['source']['connectedRepository'].update(revision='f' * 40), lambda b: b['steps'][1].update(allowFailure=True), lambda b: b['results']['images'].append(copy.deepcopy(b['results']['images'][0]))]:
                self.setUp()
                build = copy.deepcopy(self.owner_builds[service])
                change(build)
                binding = self.reseal_member('qualified-build.' + service + '.original.json', build)
                self.admission['imageUpdate']['images'][service].update(providerNative=binding, qualifiedBuildSha256=binding['sha256'])
                self.reseal_owner_summary()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_five_exact_six_slots_and_36_uid_inventory_are_mandatory(self):
        for change in [lambda r: r['slots'].pop(), lambda r: r['slots'].append(copy.deepcopy(r['slots'][0])), lambda r: r['slots'][0].update(part='hooks'), lambda r: r['slots'][2].update(container='other'), lambda r: r['controllerUids'].pop('Deployment/controller-0')]:
            self.setUp()
            change(self.runtime)
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_five_preparer_rejects_mixed_modes_and_sends_before_commands(self):
        spec = importlib.util.spec_from_file_location('five_owner_prepare', Path(__file__).parent/'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        configs = [{'reportsOwnerSummaryOnly': True, key: True} for key in ['bundleOnly', 'jpegPreviewRepair', 'iamOnly', 'gatewayOnly', 'webOnly', 'alertsOnly', 'topologyOnly', 'providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']] + [{'reportsOwnerSummaryOnly': 'true'}, {'reportsOwnerSummaryOnly': True}, {'reportsOwnerSummaryOnly': True, 'imageInputs': {'web': {}}}]
        self.assertEqual(prepare.REPORT_OWNER_SUMMARY_PRIOR_MANIFEST_SHA, '250ad53f4de2f61a6bdbb74fc93a25db1dab5662ab4ab5e9597258c3917bf158')
        self.assertEqual(prepare.REPORT_OWNER_SUMMARY_PRIOR_REQUEST_SHA, '56785ebfc7215c84f0da31ef71e837c23252d5bdf7dbcdaf114f6f973b3cc44e')
        self.assertEqual(prepare.PRIOR_MANIFEST_SHA, '2ad81770e96f9550e920d68fb0012a981fcf1ce5cd492cc92722265bf53ee209')
        self.assertEqual(prepare.PRIOR_REQUEST_SHA, '8d18b1ded2b0bf8b9004b815b78c068da083a9d404eda577d5c72b32f05de078')
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('No commands')) as command:
                prepare.main(config, self.repo/'not-created')
            command.assert_not_called()

    def test_five_65_minute_reserve_remains_mandatory(self):
        control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15, seconds=1), self.run_command)


class ArchiveOwnerClosureBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        ReportsOwnerSummaryImageBridgeTests.setUp(self)
        self.owner_builds['runtime-config-controller'] = self.owner_builds.pop('web')
        self.owner_checks['runtime-config-controller'] = self.owner_checks.pop('web')
        images, checks, pins = {}, {}, {}
        for service in control.ARCHIVE_OWNER_SERVICES:
            revision = control.ARCHIVE_OWNER_SOURCES[service]
            build, check = self.owner_builds[service], self.owner_checks[service]
            for native in [build, check]:
                native['source']['connectedRepository']['revision'] = revision
                native['substitutions']['_SOURCE_REVISION'] = revision
            build['steps'] = [{'id': step, 'status': 'SUCCESS'} for step in control.ARCHIVE_OWNER_BUILD_STEPS[service]]
            build['results']['images'][0]['name'] = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture'
            check['steps'][0]['args'][1] = 'source=' + revision + '; build=' + check['id'] + '; status=$?'
            pins[service] = control.report_owner_summary_check_steps_sha256(check['steps'], revision, check['id'])
            provider = self.member('archive-build.' + service + '.original.json', build)
            checks[service] = self.member('archive-checks.' + service + '.original.json', check)
            images[service] = {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': build['results']['images'][0]['digest'], 'imageSourceRevision': revision, 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': provider['sha256'], 'qualifiedStepIds': control.ARCHIVE_OWNER_BUILD_STEPS[service].copy(), 'qualifiedImageServices': [service], 'providerNative': provider}
        patcher = patch.object(control, 'ARCHIVE_OWNER_CHECK_STEP_SHA256', pins)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.proof = copy.deepcopy(self.owner_checks['reports-service'])
        self.admission['qualification']['buildId'] = self.proof['id']
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        self.runtime.update(archiveOwnerClosure=True, slots=copy.deepcopy(control.ARCHIVE_OWNER_SLOTS))
        self.admission['imageUpdate'].update(archiveOwnerClosure=True, images=images, checksStepIds=[s['id'] for s in self.proof['steps']], checksNative=checks)
        self.reseal_owner_summary()

    def reseal_owner_summary(self):
        ReportsOwnerSummaryImageBridgeTests.reseal_owner_summary(self)
        if self.admission['imageUpdate'].get('archiveOwnerClosure') is True:
            self.manifest['imageUpdate']['archiveOwnerClosure'] = True
            self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
            self.seal()

    def test_archive_exact_five_sources_six_slots_and_shared_native_are_accepted(self):
        shared = self.admission['imageUpdate']['checksNative']['reports-service']
        for service in ['recordings-service', 'watchlist-service']:
            self.admission['imageUpdate']['checksNative'][service] = shared
        self.reseal_owner_summary()
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])

    def test_archive_all_five_must_change_and_sources_are_fixed(self):
        for service in control.ARCHIVE_OWNER_SERVICES:
            for key, value in [('toDigest', 'sha256:' + '0' * 64), ('imageSourceRevision', 'f' * 40)]:
                self.setUp()
                self.admission['imageUpdate']['images'][service][key] = value
                self.reseal_owner_summary()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_archive_rejects_services_slots_markers_and_config_exceptions(self):
        changes = [lambda u: u['images'].pop('lpr-service'), lambda u: u['images'].update(web=copy.deepcopy(u['images']['reports-service'])), lambda u: u['images'].update({'api-gateway': copy.deepcopy(u['images']['reports-service'])}), lambda u: u['images'].update({'alerts-service': copy.deepcopy(u['images']['reports-service'])}), lambda u: u.update(archiveOwnerClosure=False), lambda u: u.update(archiveOwnerClosure='true'), lambda u: u.update(networkPolicy={}), lambda u: u.update(recordingsRepair={}), lambda u: u['checksNative'].pop('watchlist-service'), lambda u: u['checksNative'].update({'runtime-config-controller': u['checksNative']['reports-service']})]
        for change in changes:
            self.setUp()
            change(self.admission['imageUpdate'])
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])
        for change in [lambda r: r.update(archiveOwnerClosure=False), lambda r: r['slots'].pop(), lambda r: r['slots'].append(copy.deepcopy(r['slots'][0])), lambda r: r['slots'][0].update(container='other'), lambda r: r['controllerUids'].pop('Deployment/controller-0')]:
            self.setUp()
            change(self.runtime)
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()

    def test_archive_rejects_resealed_native_recipe_or_proof_changes(self):
        for service in control.ARCHIVE_OWNER_SERVICES:
            for change in [lambda c: c.update(syntheticMerged=True), lambda c: c['steps'][0].update(status='FAILURE'), lambda c: c['steps'][-1].update(args=['-ceu', 'true']), lambda c: c['steps'][0].update(allowExitCodes=[0]), lambda c: c['substitutions'].update(_EXTRA='changed')]:
                changed = copy.deepcopy(self.owner_checks[service])
                change(changed)
                with self.assertRaises(ValueError):
                    control.validate_report_owner_summary_checks(changed, service, control.ARCHIVE_OWNER_SOURCES[service], archive_owner=True)
        with self.assertRaises(ValueError):
            control.validate_report_owner_summary_checks(self.proof, 'reports-service', control.ARCHIVE_OWNER_SOURCES['reports-service'], True, True)

    def test_archive_marker_cannot_mix_with_another_admission_kind(self):
        for kind in [control.HELD_FIVE_KIND, control.TOPOLOGY_IMAGE_KIND, control.WEB_IMAGE_KIND]:
            self.setUp()
            self.admission['kind'] = kind
            with self.assertRaises(ValueError):
                control.validate_operator_image_only(self.admission, self.admission['qualification'], self.proof, self.repo)

    def test_archive_preparer_rejects_mixed_modes_and_wrong_image_inventory_before_commands(self):
        spec = importlib.util.spec_from_file_location('archive_owner_prepare', Path(__file__).parent/'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        configs = [{'archiveOwnerClosure': True}, {'archiveOwnerClosure': 'true', 'reportsOwnerSummaryOnly': True}, {'archiveOwnerClosure': True, 'heldFiveOnly': True}, {'archiveOwnerClosure': True, 'reportsOwnerSummaryOnly': True, 'imageInputs': {}}] + [{'archiveOwnerClosure': True, 'reportsOwnerSummaryOnly': True, key: True} for key in ['webOnly', 'topologyOnly', 'bundleOnly', 'jpegPreviewRepair']]
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('No commands')) as command:
                prepare.main(config, self.repo/'not-created')
            command.assert_not_called()


class HeldFiveImageBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        GatewayImageBridgeTests.setUp(self)
        self.admission.update(kind=control.HELD_FIVE_KIND, effectType=control.HELD_FIVE_EFFECT)
        images, checks, hashes = {}, {}, {}
        self.owner_builds, self.owner_checks = {}, {}
        for i, service in enumerate(control.HELD_FIVE_SERVICES):
            revision = str(i + 1) * 40
            build = copy.deepcopy(self.native)
            build['id'] = '0000000' + str(i) + '-1234-1234-1234-123456789abc'
            build['source']['connectedRepository']['revision'] = revision
            build['substitutions']['_SOURCE_REVISION'] = revision
            build['steps'] = [{'id': step, 'status': 'SUCCESS'} for step in control.HELD_FIVE_BUILD_STEPS[service]]
            build['results']['images'] = [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture', 'digest': 'sha256:' + str(i + 1) * 64}]
            provider = self.member('qualified-build.' + service + '.original.json', build)
            self.owner_builds[service] = build
            check = copy.deepcopy(build)
            check['id'] = '1000000' + str(i) + '-1234-1234-1234-123456789abc'
            check.pop('results')
            check['options'] = {'logging': 'CLOUD_LOGGING_ONLY', 'pool': {}, 'workerRelease': 'legacy'}
            recipe = [{'id': 'owner-checks', 'name': 'pinned-node', 'entrypoint': 'bash', 'args': ['-ceu', 'source=${_SOURCE_REVISION}; build=$BUILD_ID; status=$$?'], 'allowFailure': True}, {'id': 'enforce-owner-checks', 'name': 'pinned-node', 'entrypoint': 'bash', 'args': ['-ceu', 'test complete = complete']}]
            hashes[service] = control.report_owner_summary_check_steps_sha256(recipe, revision)
            check['steps'] = copy.deepcopy(recipe)
            check['steps'][0]['args'][1] = 'source=' + revision + '; build=' + check['id'] + '; status=$?'
            for step in check['steps']:
                step.update(status='SUCCESS', exitCode=0, timing={'startTime': 'retained'})
            self.owner_checks[service] = check
            checks[service] = self.member('owner-checks.' + service + '.original.json', check)
            images[service] = {'fromDigest': 'sha256:' + '0' * 64, 'toDigest': build['results']['images'][0]['digest'], 'imageSourceRevision': revision, 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': provider['sha256'], 'qualifiedStepIds': control.HELD_FIVE_BUILD_STEPS[service].copy(), 'qualifiedImageServices': [service], 'providerNative': provider}
        patcher = patch.object(control, 'HELD_FIVE_CHECK_STEP_SHA256', hashes)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.proof = copy.deepcopy(self.owner_checks['web'])
        self.admission['qualification']['buildId'] = self.proof['id']
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        policy = {'kind': 'held-five-recordings-topology-ingress-v1', 'policyName': 'recordings-ingress-boundary', 'beforeSha256': 'a' * 64, 'afterSha256': 'b' * 64, 'templates': [{'name': name, 'beforeSha256': 'c' * 64, 'afterSha256': 'd' * 64} for name in ['templates/runtime-bundle.yaml', 'templates/runtime-bundle-cost-cell.yaml']]}
        self.runtime['networkPolicy'] = copy.deepcopy(policy)
        self.admission['imageUpdate']['networkPolicy'] = copy.deepcopy(policy)
        self.runtime.update(kind='held-five-image-update-v1', baselineRevision=208, slots=copy.deepcopy(control.HELD_FIVE_SLOTS), controllerUids={'Deployment/controller-' + str(i): 'uid-' + str(i) for i in range(36)})
        self.admission['imageUpdate'].update(baselineRevision=208, images=images, checksStepIds=[step['id'] for step in self.proof['steps']], checksNative=checks)
        self.manifest['kind'] = 'qualified-held-five-image-only-live-source-v1'
        self.reseal_owner_summary()

    def reseal_owner_summary(self):
        self.runtime['images'] = {service: {k: v for k, v in image.items() if k != 'providerNative'} for service, image in self.admission['imageUpdate']['images'].items()}
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': 208, 'images': self.runtime['images'], 'networkPolicy': self.admission['imageUpdate']['networkPolicy']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    def test_held_five_independent_sources_preview_exact_submission_and_no_retry(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        self.assertTrue((self.repo / 'canonical-held-five-image-only-submission.intent.actual.json').exists())
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_five_recipe_normalization_uses_actual_source_and_only_cloud_escapes(self):
        for service, check in self.owner_checks.items():
            actual = control.report_owner_summary_check_steps_sha256(check['steps'], check['substitutions']['_SOURCE_REVISION'], check['id'])
            self.assertEqual(actual, control.HELD_FIVE_CHECK_STEP_SHA256[service])
        with self.assertRaises(ValueError), patch.object(control, 'HELD_FIVE_CHECK_STEP_SHA256', dict.fromkeys(control.HELD_FIVE_SERVICES, 'ROOT_REQUIRED')):
            self.submit()

    def test_five_identical_steps_cannot_change_build_execution_options_or_substitutions(self):
        for service, original in self.owner_checks.items():
            revision = original['substitutions']['_SOURCE_REVISION']
            for change in [lambda c: c['options'].update(env=['NODE_OPTIONS=--require=/unreviewed']), lambda c: c['options'].update(secretEnv=['TOKEN']), lambda c: c['options'].update(volumes=[{'name': 'extra', 'path': '/extra'}]), lambda c: c['options'].update(automapSubstitutions=True), lambda c: c['options'].update(dynamicSubstitutions=True), lambda c: c['substitutions'].update(_EXTRA='unreviewed'), lambda c: c.update(availableSecrets={'secretManager': []})]:
                changed = copy.deepcopy(original)
                change(changed)
                self.assertEqual(changed['steps'], original['steps'])
                with self.assertRaises(ValueError):
                    control.validate_report_owner_summary_checks(changed, service, revision, True)

    def test_five_request_envelope_and_native_substitution_produce_same_recipe_pin(self):
        for service, native in self.owner_checks.items():
            revision = native['substitutions']['_SOURCE_REVISION']
            steps = [{k: copy.deepcopy(v) for k, v in step.items() if k not in ['status', 'exitCode', 'timing']} for step in native['steps']]
            steps[0]['args'][1] = 'source=${_SOURCE_REVISION}; build=$BUILD_ID; status=$$?'
            request = {'steps': steps, 'options': {'logging': 'CLOUD_LOGGING_ONLY'}, 'substitutions': {'_SOURCE_REVISION': revision}, 'source': copy.deepcopy(native['source'])}
            self.assertEqual(control.report_owner_summary_check_request_sha256(request, revision), control.HELD_FIVE_CHECK_STEP_SHA256[service])
            request['options']['env'] = ['NODE_OPTIONS=unreviewed']
            with self.assertRaisesRegex(ValueError, 'BUILD_OPTIONS'):
                control.report_owner_summary_check_request_sha256(request, revision)

    def test_five_checks_reject_source_or_recipe_or_success_changes_even_if_resealed(self):
        for service in control.HELD_FIVE_SERVICES:
            for change in [lambda c: c.update(synthetic=True), lambda c: c['source']['connectedRepository'].update(revision='f' * 40), lambda c: c['steps'][0].update(status='FAILURE'), lambda c: c['steps'][-1].update(args=['-ceu', 'true']), lambda c: c['steps'][0].update(allowExitCodes=[0]), lambda c: c['steps'][0].update(secretEnv=['UNREVIEWED'])]:
                self.setUp()
                check = copy.deepcopy(self.owner_checks[service])
                change(check)
                self.admission['imageUpdate']['checksNative'][service] = self.reseal_member('owner-checks.' + service + '.original.json', check)
                self.reseal_owner_summary()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_five_missing_extra_or_swapped_checks_are_rejected(self):
        for change in [lambda u: u['checksNative'].pop('watchlist-service'), lambda u: u['checksNative'].update(other=u['checksNative']['web']), lambda u: u['checksNative'].update(web=u['checksNative']['recordings-service']), lambda u: u['images'].pop('api-gateway'), lambda u: u['images'].update({'lpr-service': copy.deepcopy(u['images']['web'])})]:
            self.setUp()
            change(self.admission['imageUpdate'])
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_five_native_images_cannot_borrow_sources_or_results(self):
        for service in control.HELD_FIVE_SERVICES:
            for change in [lambda b: b.update(syntheticMerged=True), lambda b: b['source']['connectedRepository'].update(revision='f' * 40), lambda b: b['steps'][1].update(allowFailure=True), lambda b: b['results']['images'].append(copy.deepcopy(b['results']['images'][0]))]:
                self.setUp()
                build = copy.deepcopy(self.owner_builds[service])
                change(build)
                binding = self.reseal_member('qualified-build.' + service + '.original.json', build)
                self.admission['imageUpdate']['images'][service].update(providerNative=binding, qualifiedBuildSha256=binding['sha256'])
                self.reseal_owner_summary()
                with self.assertRaises(ValueError):
                    self.submit()
                self.assertEqual(self.posts, [])

    def test_six_images_exact_twelve_slots_and_36_uid_inventory_are_mandatory(self):
        for change in [lambda r: r['slots'].pop(), lambda r: r['slots'].append(copy.deepcopy(r['slots'][0])), lambda r: r['slots'][0].update(part='hooks'), lambda r: r['slots'][2].update(container='other'), lambda r: r['controllerUids'].pop('Deployment/controller-0')]:
            self.setUp()
            change(self.runtime)
            self.reseal_owner_summary()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])

    def test_five_preparer_rejects_mixed_modes_and_sends_before_commands(self):
        spec = importlib.util.spec_from_file_location('five_owner_prepare', Path(__file__).parent/'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        configs = [{'heldFiveOnly': True, key: True} for key in ['reportsOwnerSummaryOnly', 'bundleOnly', 'jpegPreviewRepair', 'iamOnly', 'gatewayOnly', 'webOnly', 'alertsOnly', 'topologyOnly', 'providerEffectsAuthorized', 'phoneEffectsAuthorized', 'sendAuthorized']] + [{'heldFiveOnly': 'true'}, {'heldFiveOnly': True}, {'heldFiveOnly': True, 'imageInputs': {'web': {}}}]
        self.assertEqual(prepare.HELD_FIVE_PRIOR_MANIFEST_SHA, '68ea484c2c3fdfbbe1b3bef7a2b6ef02c512d0d8db88605842f8c42cb211d165')
        self.assertEqual(prepare.HELD_FIVE_PRIOR_REQUEST_SHA, '579779fe926460c611a40a5c205ffdca6962e34556933556ade8f3ffbba9fe45')
        self.assertEqual(prepare.PRIOR_MANIFEST_SHA, '2ad81770e96f9550e920d68fb0012a981fcf1ce5cd492cc92722265bf53ee209')
        self.assertEqual(prepare.PRIOR_REQUEST_SHA, '8d18b1ded2b0bf8b9004b815b78c068da083a9d404eda577d5c72b32f05de078')
        for config in configs:
            with self.assertRaises(AssertionError), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('No commands')) as command:
                prepare.main(config, self.repo/'not-created')
            command.assert_not_called()

    def test_five_65_minute_reserve_remains_mandatory(self):
        control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15), self.run_command)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            control.validate(self.inputs, self.admission, self.repo, self.now+datetime.timedelta(minutes=15, seconds=1), self.run_command)


    def test_held_policy_descriptor_is_closed_and_cannot_borrow_another_policy(self):
        for change in [lambda p: p.update(policyName='other'), lambda p: p.update(ignoreOtherPolicies=True), lambda p: p['templates'].pop(), lambda p: p['templates'][1].update(name=p['templates'][0]['name']), lambda p: p.update(afterSha256=p['beforeSha256']), lambda p: p['templates'][0].update(beforeSha256='ROOT_REQUIRED')]:
            policy = copy.deepcopy(self.admission['imageUpdate']['networkPolicy'])
            change(policy)
            with self.assertRaises(ValueError):
                control.validate_held_five_network_policy(policy)

    def test_held_policy_runtime_and_manifest_bindings_cannot_be_resealed_apart(self):
        for target in ['runtime', 'manifest']:
            self.setUp()
            if target == 'runtime':
                self.runtime['networkPolicy']['afterSha256'] = 'f' * 64
                self.reseal_owner_summary()
            else:
                self.manifest['imageUpdate']['networkPolicy'] = copy.deepcopy(self.admission['imageUpdate']['networkPolicy'])
                self.manifest['imageUpdate']['networkPolicy']['afterSha256'] = 'f' * 64
                self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
                self.seal()
            with self.assertRaises(ValueError):
                self.submit()
            self.assertEqual(self.posts, [])


class TopologyRecordingsRepairBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member

    def setUp(self):
        TopologyImageBridgeTests.setUp(self)
        self.repair = {'kind': 'topology-recordings-dependency-repair-v1', 'configMapName': 'topology-service-config', 'tlsEnabled': 'true', 'dataBeforeSha256': 'a' * 64, 'dataAfterSha256': 'b' * 64, 'checksumAfter': 'sha256:' + control.digest(json.dumps({'RECORDINGS_SERVICE_HOST': 'recordings-service', 'RECORDINGS_SERVICE_PORT': '7001', 'RECORDINGS_SERVICE_TLS_ENABLED': 'true'}, sort_keys=True, separators=(',', ':')).encode()), 'templates': [{'name': name, 'beforeSha256': 'c' * 64, 'afterSha256': 'd' * 64} for name in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']]}
        source = control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE
        self.native['source']['connectedRepository']['revision'] = self.native['substitutions']['_SOURCE_REVISION'] = source
        self.native['id'] = '12345678-1234-1234-1234-123456789abc'
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.proof['source']['connectedRepository'] = {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': source}
        self.proof['substitutions'] = {'_SOURCE_REVISION': source}
        self.proof['options'] = {'logging': 'CLOUD_LOGGING_ONLY'}
        self.proof['steps'] = [{'id': 'owned-step-' + str(i), 'name': 'node@sha256:' + '1' * 64, 'entrypoint': 'bash', 'args': ['-ceu', 'exact fixture ' + str(i)], 'allowFailure': i < 4, 'status': 'SUCCESS', 'exitCode': 0} for i in range(6)]
        pin = control.report_owner_summary_check_steps_sha256(self.proof['steps'], source, self.proof['id'])
        patcher = patch.object(control, 'TOPOLOGY_RECORDINGS_CHECK_STEP_SHA256', pin)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['topology-service']
        image.update(imageSourceRevision=source, qualifiedBuildId=self.native['id'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.runtime.update(recordingsRepair=copy.deepcopy(self.repair), images={'topology-service': {k: v for k, v in image.items() if k != 'providerNative'}}, controllerUids={'Deployment/controller-' + str(i): 'uid-' + str(i) for i in range(36)})
        self.admission['imageUpdate'].update(recordingsRepair=copy.deepcopy(self.repair), checksStepIds=[s['id'] for s in self.proof['steps']])
        self.reseal_repair()

    def reseal_repair(self):
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': self.runtime['baselineRevision'], 'images': self.runtime['images'], 'recordingsRepair': self.admission['imageUpdate']['recordingsRepair']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    # Historical Topology tests retain their own fixture; this class covers only the opt-in.
    def test_repair_exact_native_source_recipe_preview_submit_and_no_retry(self):
        control.validate_topology_recordings_checks(self.proof, control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE)
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_repair_descriptor_refuses_extra_keys_foreign_scope_and_non_derived_checksum(self):
        changes = [lambda r: r.update(ignoreOtherConfig=True), lambda r: r.update(configMapName='other'), lambda r: r.update(tlsEnabled=True), lambda r: r.update(checksumAfter='sha256:' + '0' * 64), lambda r: r.update(dataAfterSha256=r['dataBeforeSha256']), lambda r: r['templates'].pop(), lambda r: r['templates'].__setitem__(1, copy.deepcopy(r['templates'][0]))]
        for change in changes:
            with self.subTest(change=change):
                repair = copy.deepcopy(self.repair)
                change(repair)
                with self.assertRaises(ValueError):
                    control.validate_topology_recordings_repair(repair)

    def test_repair_native_proof_rejects_source_step_gate_cleanup_or_allowance_drift(self):
        changes = [lambda n: n.update(status='FAILURE'), lambda n: n['source']['connectedRepository'].update(revision=control.TOPOLOGY_CHECK_SOURCE), lambda n: n['source']['connectedRepository'].update(repository='other'), lambda n: n['substitutions'].update(_EXTRA='1'), lambda n: n['steps'][1].update(status='FAILURE'), lambda n: n['steps'][1].update(exitCode=1), lambda n: n['steps'][1].update(allowExitCodes=[0]), lambda n: n['steps'][2].update(args=['-c', 'skip cleanup']), lambda n: n['steps'][-1].update(args=['-c', 'skip final gate']), lambda n: n['steps'][0].update(allowFailure=False), lambda n: n['steps'].pop(), lambda n: n.update(syntheticMerged=True)]
        for change in changes:
            native = copy.deepcopy(self.proof)
            change(native)
            with self.subTest(change=change), self.assertRaises(ValueError):
                control.validate_topology_recordings_checks(native, control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE)
        with patch.object(control, 'TOPOLOGY_RECORDINGS_CHECK_STEP_SHA256', 'ROOT_REQUIRED'), self.assertRaises(ValueError):
            control.validate_topology_recordings_checks(self.proof, control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE)

    def test_repair_does_not_admit_old_image_or_mismatched_runtime_descriptor(self):
        for target in ['old-source', 'runtime', 'controllers', 'manifest']:
            admission = copy.deepcopy(self.admission)
            if target == 'old-source':
                admission['imageUpdate']['images']['topology-service']['imageSourceRevision'] = control.TOPOLOGY_IMAGE_SOURCE
            elif target == 'runtime':
                runtime = copy.deepcopy(self.runtime)
                runtime['recordingsRepair']['tlsEnabled'] = 'false'
                admission['imageUpdate']['runtimeInput'] = self.bind(self.repo / 'foreign-runtime.json', runtime)
            elif target == 'controllers':
                runtime = copy.deepcopy(self.runtime)
                runtime['controllerUids'].pop(next(iter(runtime['controllerUids'])))
                admission['imageUpdate']['runtimeInput'] = self.bind(self.repo / 'foreign-runtime.json', runtime)
            else:
                manifest = copy.deepcopy(self.manifest)
                manifest['imageUpdate']['recordingsRepair']['dataAfterSha256'] = 'e' * 64
                admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'foreign-manifest.json', manifest)
            with self.subTest(target=target), self.assertRaises(ValueError):
                control.validate_operator_image_only(admission, admission['qualification'], self.proof, self.repo)

    def test_repair_preparer_refuses_opt_in_in_any_other_mode_before_commands(self):
        path = Path(__file__).with_name('operator-label-image-update') / 'prepare.py'
        spec = importlib.util.spec_from_file_location('topology_recordings_prepare', path)
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        for config in [{'topologyRecordingsRepairPath': 'reviewed.json'}, {'webOnly': True, 'topologyRecordingsRepairPath': 'reviewed.json'}, {'topologyOnly': True, 'topologyRecordingsRepairPath': None}, {'topologyOnly': True, 'webOnly': True, 'topologyRecordingsRepairPath': 'reviewed.json'}]:
            with self.subTest(config=config), patch.object(prepare.subprocess, 'check_output', side_effect=AssertionError('No Git command permitted for invalid mode')), self.assertRaises(AssertionError):
                prepare.main(config, self.repo / 'never-created')

    def test_repair_preparer_patches_only_bound_chart_members_at_exact_two_insertions(self):
        path = Path(__file__).with_name('operator-label-image-update') / 'prepare.py'
        spec = importlib.util.spec_from_file_location('topology_recordings_chart_prepare', path)
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        import base64
        before = "apiVersion: v1\ndata:\n  REDIS_DURABLE_AUTHORITY: 'false'\nkind: ConfigMap\nmetadata:\n  name: topology-service-config\n---\nkind: Deployment\n        checksum.veyviz.com/configmap-topology-service-config: 'kept'\n"
        after = before.replace("  REDIS_DURABLE_AUTHORITY: 'false'\n", prepare.TOPOLOGY_RECORDINGS_TEMPLATE + "  REDIS_DURABLE_AUTHORITY: 'false'\n").replace("        checksum.veyviz.com/configmap-topology-service-config: 'kept'\n", "        checksum.veyviz.com/configmap-topology-service-config: 'kept'\n" + prepare.TOPOLOGY_RECORDINGS_CHECKSUM_TEMPLATE + '\n')
        descriptor = copy.deepcopy(self.repair)
        for template in descriptor['templates']:
            template.update(beforeSha256=control.digest(before.encode()), afterSha256=control.digest(after.encode()))
        chart = {'templates': [{'name': t['name'], 'data': base64.b64encode(before.encode()).decode()} for t in descriptor['templates']], 'files': [{'name': 'kept', 'data': 'a2VwdA=='}], 'values': {'settings': 'kept'}}
        result = prepare.patch_topology_recordings_chart(chart, descriptor)
        self.assertEqual(result['files'], chart['files'])
        self.assertEqual(result['values'], chart['values'])
        self.assertTrue(all(base64.b64decode(t['data']).decode() == after for t in result['templates']))
        for changed in [before + 'foreign', before.replace("  REDIS_DURABLE_AUTHORITY: 'false'\n", "  RECORDINGS_SERVICE_PORT: '3000'\n  REDIS_DURABLE_AUTHORITY: 'false'\n"), before + prepare.TOPOLOGY_RECORDINGS_CHECKSUM_TEMPLATE]:
            value = copy.deepcopy(chart)
            value['templates'][0]['data'] = base64.b64encode(changed.encode()).decode()
            with self.assertRaises(AssertionError):
                prepare.patch_topology_recordings_chart(value, descriptor)


class TopologyArchiveGenerationRetryBridgeTests(unittest.TestCase):
    seal_proof = BridgeControlTests.seal_proof
    seal = BridgeControlTests.seal
    run_command = BridgeControlTests.run_command
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    bind = OperatorImageBridgeTests.bind
    member = OperatorImageBridgeTests.member
    reseal_member = GatewayImageBridgeTests.reseal_member
    reseal_repair = TopologyRecordingsRepairBridgeTests.reseal_repair

    def setUp(self):
        TopologyRecordingsRepairBridgeTests.setUp(self)
        self.admission['imageUpdate'].pop('recordingsRepair')
        self.runtime.pop('recordingsRepair')
        source = control.TOPOLOGY_ARCHIVE_RETRY_SOURCE
        self.native['source']['connectedRepository']['revision'] = self.native['substitutions']['_SOURCE_REVISION'] = source
        self.native['id'] = control.TOPOLOGY_ARCHIVE_RETRY_IMAGE_BUILD
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.proof['source']['connectedRepository']['revision'] = self.proof['substitutions']['_SOURCE_REVISION'] = source
        pin = control.report_owner_summary_check_steps_sha256(self.proof['steps'], source, self.proof['id'])
        patcher = patch.object(control, 'TOPOLOGY_ARCHIVE_RETRY_CHECK_STEP_SHA256', pin)
        patcher.start()
        self.addCleanup(patcher.stop)
        image = self.admission['imageUpdate']['images']['topology-service']
        image.update(imageSourceRevision=source, qualifiedBuildId=self.native['id'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.reseal_retry()

    def reseal_retry(self):
        self.seal_proof()
        self.reseal_member('checks.original.json', Path(self.admission['qualification']['proofPath']).read_bytes())
        image = self.admission['imageUpdate']['images']['topology-service']
        self.runtime['images'] = {'topology-service': {k: v for k, v in image.items() if k != 'providerNative'}}
        self.admission['imageUpdate']['runtimeInput'] = self.reseal_member('operator-label-image-update.REQUIRED.json', self.runtime)
        self.manifest['imageUpdate'] = {'baselineRevision': self.runtime['baselineRevision'], 'images': self.runtime['images']}
        self.admission['imageUpdate']['sourceManifest'] = self.bind(self.repo / 'source-manifest.json', self.manifest)
        self.seal()

    def test_exact_retry_image_and_six_step_proof_preview_submit_once(self):
        self.inputs['execute'] = False
        self.assertTrue(self.submit()['preview'])
        self.assertEqual(self.posts, [])
        self.inputs['execute'] = True
        self.assertTrue(self.submit()['submitted'])
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_retry_refuses_another_native_image_build(self):
        self.native['id'] = '12345678-1234-1234-1234-123456789abc'
        provider = self.reseal_member('qualified-build.original.json', self.native)
        self.admission['imageUpdate']['images']['topology-service'].update(qualifiedBuildId=self.native['id'], qualifiedBuildSha256=provider['sha256'], providerNative=provider)
        self.reseal_retry()
        with self.assertRaisesRegex(ValueError, 'TOPOLOGY_FIXED_NATIVE_IMAGE_REQUIRED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_retry_refuses_foreign_check_source(self):
        self.proof['source']['connectedRepository']['revision'] = control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE
        self.proof['substitutions']['_SOURCE_REVISION'] = control.TOPOLOGY_RECORDINGS_IMAGE_SOURCE
        self.reseal_retry()
        with self.assertRaisesRegex(ValueError, 'TOPOLOGY_RECORDINGS_NATIVE_SOURCE_REQUIRED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_retry_refuses_changed_cleanup_recipe(self):
        self.proof['steps'][2]['args'] = ['-c', 'skip cleanup']
        self.reseal_retry()
        with self.assertRaisesRegex(ValueError, 'TOPOLOGY_RECORDINGS_CHECK_RECIPE_CHANGED'):
            self.submit()
        self.assertEqual(self.posts, [])

    def test_retry_does_not_authorize_config_or_chart_repair(self):
        self.admission['imageUpdate']['recordingsRepair'] = copy.deepcopy(self.repair)
        self.runtime['recordingsRepair'] = copy.deepcopy(self.repair)
        self.reseal_repair()
        with self.assertRaisesRegex(ValueError, 'TOPOLOGY_RECORDINGS_FIXED_NATIVE_IMAGE_REQUIRED'):
            self.submit()
        self.assertEqual(self.posts, [])


class AlertsWorkspaceProfileTests(unittest.TestCase):
    def workspace(self, phase='owners'):
        return {'phase': phase, 'featureSourceRevision': control.WORKSPACE_SOURCE, 'migrationsSha256': control.WORKSPACE_MIGRATIONS_SHA, 'ownerProofSha256': None if phase == 'owners' else 'a' * 64}

    def test_exact_owner_and_driver_inventories(self):
        self.assertEqual(control.workspace_services(self.workspace()), ['web', 'api-gateway', 'alerts-service', 'operations-ledger-service'])
        owners = control.workspace_slots(self.workspace())
        self.assertEqual(len(owners), 9)
        self.assertEqual(sorted(s['name'] for s in owners if s['service'] == 'api-gateway' and s['kind'] == 'Deployment'), ['api-gateway-alerts', 'api-gateway-core'])
        self.assertEqual(len([s for s in owners if s['part'] == 'hooks']), 4)
        self.assertEqual(control.workspace_services(self.workspace('driver')), ['tenancy-service'])
        self.assertEqual(len(control.workspace_slots(self.workspace('driver'))), 1)

    def test_closed_profile_rejects_unqualified_source_order_and_options(self):
        for key, value in [('phase', 'all-five'), ('featureSourceRevision', 'a' * 40), ('migrationsSha256', 'b' * 64), ('ownerProofSha256', 'a' * 64), ('skipMigration', True)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                control.workspace_services({**self.workspace(), key: value})
        with self.assertRaises(ValueError):
            control.workspace_services({**self.workspace('driver'), 'ownerProofSha256': None})

    def test_later_executor_requires_identical_actual_docker_inputs(self):
        calls = []
        def same_tree(args):
            calls.append(args)
            return b'100644 blob same\tservices/alerts/src/app.service.ts\n'
        proofs = control.workspace_verify_executor_inputs(Path('/fixture'), 'a' * 40, ['alerts-service'], same_tree)
        self.assertIn('services/alerts', calls[0])
        self.assertNotIn('tools', calls[0])
        self.assertIn(control.workspace_image_source('alerts-service'), calls[0])
        self.assertIn(control.WORKSPACE_SOURCE, calls[1])
        self.assertIn('a' * 40, calls[2])
        self.assertEqual(proofs[0]['imageSourceRevision'], control.workspace_image_source('alerts-service'))
        self.assertEqual(proofs[0]['featureSourceRevision'], control.WORKSPACE_SOURCE)
        self.assertEqual(proofs[0]['inputTreeSha256'], control.digest(same_tree([])))
        results = iter([b'old', b'new', b'new'])
        with self.assertRaises(ValueError):
            control.workspace_verify_executor_inputs(Path('/fixture'), 'a' * 40, ['alerts-service'], lambda _: next(results))

    def test_reused_backend_changed_inputs_and_foreign_service_are_refused(self):
        for snapshots, error in [([b'old-image', b'new-feature', b'new-feature'], 'IMAGE_FEATURE_INPUTS'), ([b'same-image', b'same-image', b'new-executor'], 'EXECUTOR_APPLICATION_INPUTS')]:
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                values = iter(snapshots)
                control.workspace_verify_executor_inputs(Path('/fixture'), 'a' * 40, ['tenancy-service'], lambda _: next(values))
        for service in ['reports-service', '__proto__']:
            with self.assertRaisesRegex(ValueError, 'IMAGE_SERVICE_REFUSED'):
                control.workspace_image_source(service)
        with self.assertRaises(TypeError):
            control.WORKSPACE_IMAGE_SOURCES['web'] = 'a' * 40

    def test_qualification_cannot_borrow_a_known_backend_image_source(self):
        foreign = control.workspace_image_source('tenancy-service')
        native = {'id': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': foreign}}, 'substitutions': {'_SOURCE_REVISION': foreign}}
        with self.assertRaisesRegex(ValueError, 'QUALIFICATION_SOURCE_CHANGED'):
            control.validate_workspace_checks(native, control.WORKSPACE_SOURCE)
        with self.assertRaisesRegex(ValueError, 'QUALIFICATION_REQUIRED'):
            control.validate_workspace_checks(native, foreign)

    def test_new_profile_never_admits_failed_or_source_mismatched_qualification(self):
        for native in [{'status': 'FAILURE'}, {'status': 'SUCCESS', 'projectId': 'elsewhere'}, {'status': 'SUCCESS', 'projectId': 'veyviz-staging', 'id': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}]:
            with self.assertRaises(ValueError):
                control.validate_workspace_checks(native, control.WORKSPACE_SOURCE)

    def test_full_preparation_to_bridge_preserves_owner_and_driver_time_budgets(self):
        # External provenance/Git are fixtures; actual preparation, lease, capsule and POST gates execute.
        from types import SimpleNamespace
        spec = importlib.util.spec_from_file_location('workspace_budget_prepare', Path(__file__).parent / 'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        for phase, lease_minutes, budget in [('owners', 120, '7200s'), ('driver', 80, '4800s')]:
            with self.subTest(phase=phase), tempfile.TemporaryDirectory() as temporary:
                repo = Path(temporary) / 'repo'
                repo.mkdir()
                output, previous, baseline = [repo / name for name in ['prepared', 'previous', 'baseline']]
                executor, account = 'a' * 40, 'root@example.invalid'
                now = datetime.datetime(2026, 10, 25, tzinfo=datetime.timezone.utc)
                stamp = lambda minutes: (now + datetime.timedelta(minutes=minutes)).isoformat().replace('+00:00', 'Z')
                write = lambda path, raw: (path.parent.mkdir(parents=True, exist_ok=True), path.write_bytes(raw))
                encoded = lambda value: (json.dumps(value, sort_keys=True) + '\n').encode()
                helper_names = [control.CONTROL, control.WRAPPER, control.DISPATCHER, 'tools/deploy/mobile-csa-bridge-control.test.py', 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs', 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/drawing-capability.cjs']
                for name in helper_names:
                    write(repo / name, ('fixture control ' + name).encode())
                prior_files = {'guard-operator-label-image-only.py': b"import os\nos.environ['REPORTS_OWNER_SUMMARY_IMAGE_ONLY']='1'\n", 'verify-source.py': b'fixture source verifier', 'source/tools/deploy/cloud-runtime/install-toolchain.sh': b'fixture toolchain', 'reports-image-update-runtime/read-runtime.py': b'fixture owner reader', 'reports-image-update-runtime/owner-read.cjs': b'fixture owner RPC', 'prospective-gate-policy.actual.json': b'fixture policy'}
                prior_files.update({'prospective-policy-evidence/fixture-' + str(i): b'fixture evidence' for i in range(22)})
                for name, raw in prior_files.items():
                    write(previous / 'source' / name, raw)
                prior_manifest = encoded({'files': [{'path': name, 'sha256': control.digest(raw), 'bytes': len(raw)} for name, raw in prior_files.items()]})
                prior_request = encoded({'serviceAccount': 'projects/veyviz-staging/serviceAccounts/release@veyviz-staging.iam.gserviceaccount.com', 'steps': [{'id': 'verify'}, {'id': 'tooling'}, {'id': 'setup', 'env': []}, {'id': 'guard', 'entrypoint': 'python3'}]})
                write(previous / 'source/capsule-manifest.json', prior_manifest)
                write(previous / 'cloud-request.actual.json', prior_request)
                plan = b'    - name: alerts-workspace\n      secretPath: ALERTS_URI\n'
                plan_sha = control.digest(plan)
                with patch.object(control, 'WORKSPACE_MIGRATIONS_SHA', plan_sha), patch.object(control, 'validate_workspace_checks') as qualification_check, patch.object(control, 'workspace_verify_executor_inputs'):
                    workspace = self.workspace(phase)
                    all_services = control.WORKSPACE_OWNERS + ['tenancy-service']
                    builds, inputs = {}, {}
                    check = {'id': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'connectedRepository': {'repository': prepare.REPOSITORY, 'revision': control.WORKSPACE_SOURCE}}, 'substitutions': {'_SOURCE_REVISION': control.WORKSPACE_SOURCE}, 'steps': [{'id': 'fixture-qualification', 'status': 'SUCCESS'}]}
                    check_path = repo / 'qualification.json'
                    write(check_path, encoded(check))
                    for i, service in enumerate(all_services):
                        build = {'id': '0000000' + str(i) + '-1234-1234-1234-123456789abc', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': copy.deepcopy(check['source']), 'substitutions': copy.deepcopy(check['substitutions']), 'steps': [{'id': name, 'status': 'SUCCESS'} for name in ['verify-release-provenance', 'buildx', service]], 'results': {'images': [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':qualified', 'digest': 'sha256:' + str(i + 1) * 64}]}}
                        build['source']['connectedRepository']['revision'] = control.workspace_image_source(service)
                        build['substitutions']['_SOURCE_REVISION'] = control.workspace_image_source(service)
                        path = repo / (service + '.json')
                        raw = encoded(build)
                        write(path, raw)
                        builds[service] = build
                        inputs[service] = {'providerPath': str(path), 'providerSha256': control.digest(raw), 'checksPath': str(check_path), 'checksSha256': control.digest(encoded(check))}
                    revision = 212 if phase == 'owners' else 213
                    values = {'images': {service: {'digest': 'sha256:' + '0' * 64} for service in all_services}}
                    baseline_raws = {'values.before.json': encoded(values), 'manifest.before.yaml': b'fixture manifest', 'hooks.before.yaml': b'fixture hooks', 'release-metadata.before.json': encoded({'revision': revision}), 'chart.before.tar': b'fixture chart'}
                    baseline_read = {'kind': 'actual-private-helm-baseline-read-v1', 'revision': revision, 'files': {name: {'sha256': control.digest(raw)} for name, raw in baseline_raws.items()}, 'chartSha256': 'b' * 64}
                    for name, raw in baseline_raws.items():
                        write(baseline / name, raw)
                    write(baseline / 'baseline-read.actual.json', encoded(baseline_read))
                    write(baseline / 'image-slots.actual.json', encoded([]))
                    write(baseline / 'runtime.before.private.json', encoded({'items': [{'kind': 'Deployment', 'metadata': {'name': 'controller-' + str(i), 'uid': 'uid-' + str(i)}} for i in range(36)]}))
                    config = {'repo': str(repo), 'alertsWorkspace': workspace, 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'expectedExecutorRevision': executor, 'previousPreparedDirectory': str(previous), 'baselineDirectory': str(baseline), 'baselineRevision': revision, 'operatorAccount': account, 'issuedAt': stamp(0), 'startNotAfter': stamp(29), 'completeNotAfter': stamp(lease_minutes), 'sourceGeneration': '1', 'requestGeneration': '2', 'checksStepIds': ['fixture-qualification'], 'imageInputs': {s: inputs[s] for s in control.workspace_services(workspace)}}
                    if phase == 'driver':
                        owner_images = {s: {'imageSourceRevision': control.workspace_image_source(s), 'qualifiedBuildId': builds[s]['id'], 'qualifiedBuildSha256': inputs[s]['providerSha256'], 'qualifiedStepIds': ['verify-release-provenance', 'buildx', s], 'qualifiedImageServices': [s], 'toDigest': builds[s]['results']['images'][0]['digest']} for s in control.WORKSPACE_OWNERS}
                        owner_raw = encoded({'status': 'alerts-workspace-owners-update-proved', 'helmRevision': 213, 'allCurrentControllersBound': True, 'fullCurrentRenderBound': True, 'images': owner_images, 'effectLedger': [{'phase': 'alerts-workspace-owners', 'commandReturnedSuccess': True, 'postproofPassed': True, 'actualRevision': 213}]})
                        write(repo / 'owner-proof.json', owner_raw)
                        workspace['ownerProofSha256'] = control.digest(owner_raw)
                        config.update(ownerProofPath=str(repo / 'owner-proof.json'), ownerBuildInputs={s: {'path': inputs[s]['providerPath'], 'sha256': inputs[s]['providerSha256']} for s in control.WORKSPACE_OWNERS})
                    config['i5LedgerFixtureDir'] = os.environ.get('I5_LEDGER_FIXTURES', '/workspace/i5-ledger-fixtures')
                    def git(args):
                        if args[-2:] == ['rev-parse', 'HEAD']:
                            return executor.encode()
                        target = args[-1]
                        if target == control.WORKSPACE_SOURCE + ':deploy/helm/veyviz-hub/values.yaml':
                            return plan + b'    - name: reports\n'
                        return (repo / target.split(':', 1)[1]).read_bytes()
                    real_sha = prepare.sha
                    fixture_sha = lambda raw: 'c89f077c311b956f2b895d7b8f7404b2377fd54d1684c5cedadb08443b8a6842' if raw == prior_manifest else '163ea757725496535373031d64d1fe3c9a3bb453929c4209ffe08fa51905c7be' if raw == prior_request else real_sha(raw)
                    module_spec = SimpleNamespace(loader=SimpleNamespace(exec_module=lambda module: None))
                    with patch.object(prepare.importlib.util, 'spec_from_file_location', return_value=module_spec), patch.object(prepare.importlib.util, 'module_from_spec', return_value=control), patch.object(prepare.subprocess, 'check_output', side_effect=git), patch.object(prepare, 'sha', side_effect=fixture_sha), patch('builtins.print'):
                        prepare.main(config, output)
                    self.assertEqual(qualification_check.call_count, len(control.workspace_services(workspace)))
                    self.assertTrue(all(call.args[1] == control.WORKSPACE_SOURCE for call in qualification_check.call_args_list))
                    admission_path = output / 'admission.actual.json'
                    admission = json.loads(admission_path.read_bytes())
                    request_path = output / 'cloud-request.actual.json'
                    request = json.loads(request_path.read_bytes())
                    self.assertEqual(request['timeout'], budget)
                    self.assertEqual(json.loads((output / 'preparation.actual.json').read_bytes())['cloudBudgetSeconds'], int(budget[:-1]))
                    arguments = {**admission['cloudRequest'], 'admissionPath': str(admission_path), 'admissionSha256': control.digest(admission_path.read_bytes()), 'sourceRevision': executor, 'caller': account, 'execute': True}
                    wrong_source = copy.deepcopy(admission)
                    backend = 'api-gateway' if phase == 'owners' else 'tenancy-service'
                    wrong_source['imageUpdate']['images'][backend]['imageSourceRevision'] = control.WORKSPACE_SOURCE
                    with self.assertRaisesRegex(ValueError, 'WORKSPACE_IMAGE_SOURCE_CHANGED'):
                        control.validate(arguments, wrong_source, repo, now + datetime.timedelta(minutes=5), lambda _: executor.encode())
                    reserve_edge = lease_minutes - (100 if phase == 'owners' else 65)
                    control.validate(arguments, admission, repo, now + datetime.timedelta(minutes=reserve_edge), lambda _: executor.encode())
                    with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
                        control.validate(arguments, admission, repo, now + datetime.timedelta(minutes=reserve_edge, seconds=1), lambda _: executor.encode())
                    for candidate in ['4800s', '6000s', '7200s']:
                        sent = []
                        altered = {**request, 'timeout': candidate}
                        raw = encoded(altered)
                        sealed = copy.deepcopy(admission)
                        sealed['cloudRequest']['sha256'] = control.digest(raw)
                        write(admission_path, encoded(sealed))
                        bound = {**arguments, 'sha256': control.digest(raw), 'admissionSha256': control.digest(encoded(sealed))}
                        def cloud(args):
                            if args[0] == 'git': return executor.encode()
                            if 'auth' in args: return account.encode()
                            return raw
                        with patch.dict(control.os.environ, {'CLOUDSDK_AUTH_ACCESS_TOKEN': 'fixture-only'}):
                            if candidate == budget:
                                result = control.submit(bound, repo, run=cloud, send=lambda body, token: (sent.append(body) or {'name': 'operations/fixture', 'metadata': {'build': {'id': 'fixture', 'status': 'QUEUED'}}}), now=lambda: now + datetime.timedelta(minutes=5))
                                self.assertTrue(result['submitted'])
                                self.assertEqual(sent, [raw])
                            else:
                                with self.assertRaisesRegex(ValueError, 'FIXED_CLOUD_REQUEST'):
                                    control.submit(bound, repo, run=cloud, send=lambda *_: self.fail('wrong budget submitted'), now=lambda: now + datetime.timedelta(minutes=5))


class ScopedRuntimeProfileTests(unittest.TestCase):
    ANALYTICS_PROVENANCE_SCRIPT = 'set -euo pipefail\ntest "$SOURCE_REVISION" = "d4453708dd9eac60724f739e3ce06522753f2219"\ngit rev-parse HEAD | grep --fixed-strings --line-regexp \'d4453708dd9eac60724f739e3ce06522753f2219\'\ngit rev-parse \'HEAD^{tree}\' | grep --fixed-strings --line-regexp \'258215b0dbbfbf5cfd05842be2eebb3b4250ab5f\'\nprintf \'%s  %s\\n\' \'8f1ba3a0bfc9ce9d2f68688c36d828f0e40e3aa569f766b93233cf6c6824c038\' \'cloudbuild.images.yaml\' | sha256sum --check --strict\n\n# Shallow Cloud input: exact reviewed files and unchanged remainder; no ancestor lookup.\ncat > /workspace/reviewed-files.sha256 <<\'REVIEWED_HASHES\'\n9cb0d263f439674471d28c4123f0d1e39a9fe3e0d361338777761a9dc29a2cec  services/analytics/src/operator-facts/crossing-progress.mongo.spec.ts\nce06045baacb0673991e212c76d167a012c6af6d0115dc97cb4460f6f39afd25  services/analytics/src/operator-facts/crossing-progress.store.spec.ts\n3a5e2d92018603976f45d5f3b26e89291fb06889c131bc0c2bd342df5c701bc6  services/analytics/src/operator-facts/crossing-progress.store.ts\nc6cd8d820418dbe599adf883fcaccde4373f5ce5488f32ce2a1cf15e7b6d0641  services/analytics/src/operator-facts/history-request-profile.ts\n1a38cd8982d3501aaf6a619fd57b4dfae2a91274255e77f398a65d489ecff215  services/analytics/src/operator-first/exact-crossing-ledger.spec.ts\nbb3b0b4c81d52bfd761a3aee8c9d26853e42e68303f3a2033385fd383fd45997  services/analytics/src/operator-first/exact-crossing-ledger.ts\nREVIEWED_HASHES\nsha256sum --check --strict /workspace/reviewed-files.sha256\ntest "$(git ls-tree -r HEAD | awk -F \'\\t\' \'$2 != "services/analytics/src/operator-facts/crossing-progress.mongo.spec.ts" && $2 != "services/analytics/src/operator-facts/crossing-progress.store.spec.ts" && $2 != "services/analytics/src/operator-facts/crossing-progress.store.ts" && $2 != "services/analytics/src/operator-facts/history-request-profile.ts" && $2 != "services/analytics/src/operator-first/exact-crossing-ledger.spec.ts" && $2 != "services/analytics/src/operator-first/exact-crossing-ledger.ts" {print}\' | sha256sum | cut -d \' \' -f 1)" = "da425f2517ba2fbfe4a181f57fce43ea3cd82aeca0ce8e78ac4b6332b18ce24e"\n'
    ANALYTICS_ROLLBACK_PROVENANCE_SCRIPT = 'test "162024d8723727e7d5c604877a4e3a7e95cd206c" != "REQUIRED_SOURCE_REVISION"\ntest "sha256:8f1ba3a0bfc9ce9d2f68688c36d828f0e40e3aa569f766b93233cf6c6824c038" != "REQUIRED_RELEASE_CONFIG_DIGEST"\ncase "projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com" in\n  projects/veyviz-staging/serviceAccounts/*@veyviz-staging.iam.gserviceaccount.com) ;;\n  *) echo "release service account must belong to veyviz-staging" >&2; exit 2 ;;\nesac\nset -o pipefail\ngit rev-parse HEAD | grep --fixed-strings --line-regexp \'162024d8723727e7d5c604877a4e3a7e95cd206c\'\ngit rev-parse \'HEAD^{tree}\' | grep --fixed-strings --line-regexp \'0d19be2ba3bea2a94b6d1f0eaa69e35c7e3b8615\'\nprintf \'%s  %s\\n\' \'8f1ba3a0bfc9ce9d2f68688c36d828f0e40e3aa569f766b93233cf6c6824c038\' \'cloudbuild.images.yaml\' | sha256sum --check --strict\n\ntest "$SOURCE_REVISION" = "162024d8723727e7d5c604877a4e3a7e95cd206c"\ntest "$SOURCE_TREE" = "0d19be2ba3bea2a94b6d1f0eaa69e35c7e3b8615"\n\n\n\n# Shallow source: exact reviewed current bytes and unchanged remainder; no ancestor lookup.\ncat > /workspace/reviewed-files.sha256 <<\'REVIEWED_HASHES\'\n61f84202e394b99c0ea7d9f0d9a658feac854764e756a6022632411b1cd495c9  services/analytics/src/operator-facts/crossing-progress.store.spec.ts\n72f252b4487a4dbcda290fcfe7bbec1abe6e3e577f72eedaa1614a2c478506b6  services/analytics/src/operator-facts/crossing-progress.store.ts\n6f1270989f93e8ec68a62b3093645519e3c09e18cefbacac6ba79afa880cd31e  services/analytics/src/operator-facts/history-request-profile.ts\nREVIEWED_HASHES\nsha256sum --check --strict /workspace/reviewed-files.sha256\ntest "$(git ls-tree -r HEAD | awk -F \'\\t\' \'$2 != "services/analytics/src/operator-facts/crossing-progress.store.spec.ts" && $2 != "services/analytics/src/operator-facts/crossing-progress.store.ts" && $2 != "services/analytics/src/operator-facts/history-request-profile.ts" {print}\' | sha256sum | cut -d \' \' -f 1)" = "aea0ce0e19ab0ce53f2173f589c8baadaf992d212940d5e1390cd965c6c75c70"\n'
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name) / 'repo'
        self.repo.mkdir()
        self.source, self.application = 'a' * 40, 'b' * 40
        self.now = datetime.datetime(2026, 10, 29, tzinfo=datetime.timezone.utc)
        self.stamp = lambda minutes: (self.now + datetime.timedelta(minutes=minutes)).isoformat().replace('+00:00', 'Z')
        self.helper_names = [control.CONTROL, control.WRAPPER, control.DISPATCHER, 'tools/deploy/mobile-csa-bridge-control.test.py', 'tools/deploy/reports-image-update.cjs', 'tools/deploy/reports-image-update.test.cjs', 'tools/deploy/operator-label-image-update/prepare.py', 'tools/deploy/operator-label-image-update/drawing-capability.cjs', 'tools/deploy/cloud-runtime/seal-runtime-originals.mjs']
        for name in self.helper_names:
            target = self.repo / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(Path(control.__file__).read_bytes() if name == control.CONTROL else name.encode())
        (self.repo / 'tools/deploy/release-source-inventory.mjs').write_text("export const RELEASE_APPLICATION_SOURCE = '" + self.application + "';\n")
        self.public = b'-----BEGIN PUBLIC KEY-----\nfixture-public-key\n-----END PUBLIC KEY-----\n'
        for name in control.SCOPED_TEMPLATE_NAMES:
            raw = ('template ' + name).encode()
            if name in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']:
                raw = b'apiVersion: batch/v1\nkind: Job\nmetadata:\n  annotations:\n    helm.sh/hook: post-install,post-upgrade\n  name: forensics-migrate\nspec: {}\n'
            if name.endswith('mongodb-index-migrations.yaml'):
                raw = ('{{ if ' + control.SCOPED_INDEX_EXPRESSION + ' }}\nindex\n{{ end }}\n').encode()
            target = self.repo / 'deploy/helm/veyviz-hub' / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)

    def native(self, revision, images=None):
        return {'id': '11111111-1111-4111-8111-111111111111' if images is None else '22222222-2222-4222-8222-222222222222', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'connectedRepository': {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': revision}}, 'substitutions': {'_SOURCE_REVISION': revision}, 'steps': [{'id': 'source-proof', 'status': 'SUCCESS', 'exitCode': 0}, {'id': 'required-checks', 'status': 'SUCCESS', 'exitCode': 0}], 'results': {'images': images or []}}

    def analytics_native(self, restore=False):
        source = control.ANALYTICS_ROLLBACK_SOURCE if restore else control.ANALYTICS_ONLY_SOURCE
        target = control.ANALYTICS_ROLLBACK_DIGEST if restore else control.ANALYTICS_ONLY_DIGEST
        proof = self.ANALYTICS_PROVENANCE_SCRIPT
        if restore:
            proof = self.ANALYTICS_ROLLBACK_PROVENANCE_SCRIPT
        native = self.native(source, [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/analytics-service:fixture', 'digest': target}])
        native['id'] = control.ANALYTICS_ROLLBACK_BUILD_ID if restore else control.ANALYTICS_ONLY_BUILD_ID
        native.pop('substitutions')
        native['steps'] = [{'id': 'verify-release-provenance', 'status': 'SUCCESS', 'exitCode': 0, 'name': 'gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee', 'entrypoint': 'bash', 'args': ['-ceu', proof]}, {'id': 'buildx-init', 'status': 'SUCCESS', 'exitCode': 0}, {'id': 'analytics-service', 'status': 'SUCCESS', 'exitCode': 0}]
        return native

    def analytics_runtime(self, restore=False):
        runtime = self.runtime(False)
        runtime.update(kind='analytics-only-image-update-v1', baselineRevision=229 if restore else 228, slots=copy.deepcopy(control.ANALYTICS_ONLY_SLOTS))
        runtime.pop('hookImageRetention')
        build = self.analytics_native(restore)
        runtime['images'] = {'analytics-service': {'fromDigest': control.ANALYTICS_ONLY_DIGEST if restore else control.ANALYTICS_ROLLBACK_DIGEST, 'toDigest': build['results']['images'][0]['digest'], 'imageSourceRevision': build['source']['connectedRepository']['revision'], 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': control.digest(json.dumps(build).encode()), 'qualifiedStepIds': [s['id'] for s in build['steps']], 'qualifiedImageServices': ['analytics-service']}}
        return runtime

    def test_analytics_restore_is_the_exact_reverse_and_rejects_any_other_target(self):
        for restore in [False, True]:
            runtime, native = self.analytics_runtime(restore), self.analytics_native(restore)
            source = runtime['images']['analytics-service']['imageSourceRevision']
            self.assertIs(control.validate_scoped_runtime(runtime, 'analytics-only', self.repo), runtime)
            control.validate_scoped_native(native, native['id'], [s['id'] for s in native['steps']], source, runtime['images'], analytics_only=True)
            for key, value in [('fromDigest', 'sha256:' + 'a' * 64), ('toDigest', 'sha256:' + 'b' * 64), ('qualifiedBuildId', '11111111-1111-4111-8111-111111111111'), ('imageSourceRevision', 'a' * 40)]:
                bad = copy.deepcopy(runtime)
                bad['images']['analytics-service'][key] = value
                with self.assertRaisesRegex(ValueError, 'ANALYTICS_ONLY_CLOSED_IMAGE_TARGET_REQUIRED'):
                    control.validate_scoped_runtime(bad, 'analytics-only', self.repo)
            for mutate in [lambda n: n['steps'][0]['args'].__setitem__(1, n['steps'][0]['args'][1] + '\n'), lambda n: n['results']['images'].append(n['results']['images'][0].copy())]:
                bad = copy.deepcopy(native)
                mutate(bad)
                with self.assertRaises(ValueError):
                    control.validate_scoped_native(bad, bad['id'], [s['id'] for s in bad['steps']], source, runtime['images'], analytics_only=True)

    def test_analytics_only_closed_source_recipe_and_one_deployment(self):
        runtime, native = self.analytics_runtime(), self.analytics_native()
        self.assertIs(control.validate_scoped_runtime(runtime, 'analytics-only', self.repo), runtime)
        control.validate_scoped_native(native, native['id'], [s['id'] for s in native['steps']], control.ANALYTICS_ONLY_SOURCE, runtime['images'], analytics_only=True)
        with self.assertRaisesRegex(ValueError, 'SOURCE_OR_FAILURE'):
            control.validate_scoped_native(native, native['id'], [s['id'] for s in native['steps']], control.ANALYTICS_ONLY_SOURCE, runtime['images'])
        for mutate in [lambda r: r.update(baselineRevision=226), lambda r: r.update(hookImageRetention={}), lambda r: r['images'].update(web=copy.deepcopy(r['images']['analytics-service'])), lambda r: r['slots'].append(copy.deepcopy(control.CURRENT_APPLICATION_FIVE_SLOTS[0])), lambda r: r['images']['analytics-service'].update(imageSourceRevision='a' * 40)]:
            bad = copy.deepcopy(runtime)
            mutate(bad)
            with self.assertRaises(ValueError):
                control.validate_scoped_runtime(bad, 'analytics-only', self.repo)
        for mutate in [lambda n: n['steps'][0]['args'].__setitem__(1, self.ANALYTICS_PROVENANCE_SCRIPT + '\n'), lambda n: n['steps'][0].update(name='unapproved-image'), lambda n: n['source']['connectedRepository'].update(revision='a' * 40), lambda n: n['results']['images'].append(n['results']['images'][0].copy())]:
            bad = copy.deepcopy(native)
            mutate(bad)
            with self.assertRaises(ValueError):
                control.validate_scoped_native(bad, bad['id'], [s['id'] for s in bad['steps']], control.ANALYTICS_ONLY_SOURCE, runtime['images'], analytics_only=True)
        self.assertIn("os.environ['ANALYTICS_IMAGE_ONLY']='1'", control.scoped_runtime_guard('analytics-only').decode())

    def configuration(self):
        rows = []
        for name in control.SCOPED_TEMPLATE_NAMES:
            before = (self.repo / 'deploy/helm/veyviz-hub' / name).read_bytes()
            after = before
            if name.endswith('mongodb-index-migrations.yaml'):
                after = before.decode().replace(control.SCOPED_INDEX_EXPRESSION, control.SCOPED_INDEX_RETAINED_EXPRESSION).encode()
            rows.append({'name': name, 'beforeSha256': control.digest(before), 'afterSha256': control.digest(after), 'sourceSha256': control.digest(before), 'data': base64.b64encode(after).decode()})
        return {'kind': 'closed-dashboard-runtime-configuration-v1', 'tenantId': 'gated-community', 'siteId': 'aluva-ekm', 'settings': {'streamEnabled': '1', 'trialScope': 'gated-community:aluva-ekm', 'exactCrossingEnabled': 'true'}, 'config': {'contractVersion': 2, 'assignments': [{'tenantId': 'gated-community', 'canonicalCameraId': 'kgf-studio-cam-05', 'boundaryId': 'gated-dashboard-demo-door', 'itemKey': 'gated-dashboard-demo-door', 'publisherGeneration': 'honest-generation', 'sourceStream': 'tenant:gated-community:publisher:approved:analytics:footfall'}]}, 'templates': rows}

    def runtime(self, dashboard=True):
        checks = self.native(self.source)
        raw = json.dumps(checks).encode()
        images = {}
        if not dashboard:
            build = self.native(self.application, [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + service + ':fixture', 'digest': 'sha256:' + '2' * 64} for service in control.CURRENT_APPLICATION_FIVE_SERVICES])
            build_raw = json.dumps(build).encode()
            images = {service: {'fromDigest': 'sha256:' + '1' * 64, 'toDigest': 'sha256:' + '2' * 64, 'imageSourceRevision': self.application, 'qualifiedBuildId': build['id'], 'qualifiedBuildSha256': control.digest(build_raw), 'qualifiedStepIds': [s['id'] for s in build['steps']], 'qualifiedImageServices': control.CURRENT_APPLICATION_FIVE_SERVICES.copy()} for service in control.CURRENT_APPLICATION_FIVE_SERVICES}
        result = {'kind': 'dashboard-runtime-configuration-update-v1' if dashboard else 'current-application-five-image-update-v1', 'baselineRevision': 225, 'images': images, 'slots': [] if dashboard else copy.deepcopy(control.CURRENT_APPLICATION_FIVE_SLOTS), 'controllerUids': {'Deployment/analytics-service': 'fixture-uid'}, 'baseline': {key: 'c' * 64 for key in ['valuesSha256', 'manifestSha256', 'hooksSha256', 'chartSha256']}, 'lease': {'owner': 'Root', 'leaseId': 'root-fixture-exclusive', 'exclusive': True, 'issuedAt': self.stamp(0), 'expiresAt': self.stamp(85)}, 'expiresAt': self.stamp(85), 'providerEffectsAuthorized': False, 'sendAuthorized': False, 'qualification': {'buildId': checks['id'], 'sha256': control.digest(raw), 'sourceRevision': self.source, 'stepIds': [s['id'] for s in checks['steps']]}, 'retention': {'publicKeySha256': control.digest(self.public)}}
        if dashboard:
            result['configuration'] = self.configuration()
        else:
            before = '\n'.join(control.SCOPED_GATEWAY_IMAGE_EXPRESSIONS).encode()
            after = before.decode()
            for expression in control.SCOPED_GATEWAY_IMAGE_EXPRESSIONS:
                after = after.replace(expression, 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@' + images['api-gateway']['fromDigest'])
            result['hookImageRetention'] = {'kind': 'retain-current-five-hook-images-v1', 'template': {'name': 'templates/keycloak-prod-bootstrap.yaml', 'beforeSha256': control.digest(before), 'afterSha256': control.digest(after.encode()), 'data': base64.b64encode(after.encode()).decode()}}
        return result

    def reports_runtime(self):
        runtime = self.runtime(False)
        runtime['baselineRevision'] = 229
        runtime['lease']['issuedAt'] = '2026-10-30T07:20:00Z'
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T08:45:00Z'
        runtime['images'] = {service: {
            'fromDigest': 'sha256:' + '1' * 64, 'toDigest': pin['digest'],
            'imageSourceRevision': pin['sourceRevision'], 'qualifiedBuildId': pin['buildId'],
            'qualifiedBuildSha256': pin['nativeSha256'], 'qualifiedStepIds': pin['stepIds'].copy(),
            'qualifiedImageServices': [service],
        } for service, pin in control.REPORT_MODEL_IMAGE_PINS.items()}
        runtime['slots'] = copy.deepcopy(control.REPORT_MODEL_SLOTS)
        return runtime

    def test_reports_closed_three_uses_independent_exact_native_tuples_and_five_slots(self):
        runtime = self.reports_runtime()
        self.assertTrue(control.reports_model_runtime(runtime))
        self.assertIs(control.validate_scoped_runtime(runtime, 'current-application-five', self.repo), runtime)
        self.assertEqual(set(runtime['images']), {'web', 'api-gateway', 'reports-service'})
        self.assertEqual(len(runtime['slots']), 5)
        self.assertEqual(len({image['qualifiedBuildId'] for image in runtime['images'].values()}), 3)
        self.assertEqual(len(control.CURRENT_APPLICATION_FIVE_SLOTS), 7)
        self.assertEqual(control.SCOPED_MINIMUM_RESERVE_SECONDS, 4290)
        self.assertEqual(control.SCOPED_COMPLETE_NOT_AFTER.hour, 3)
        self.assertEqual((control.ANALYTICS_ONLY_COMPLETE_NOT_AFTER.hour, control.ANALYTICS_ONLY_COMPLETE_NOT_AFTER.minute), (15, 20))

    def ai_intake_runtime(self):
        runtime = self.runtime(False)
        runtime['baselineRevision'] = 231
        runtime['lease']['issuedAt'] = '2026-10-30T09:15:00Z'
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T10:45:00Z'
        runtime['images'] = {service: {
            'fromDigest': control.AI_INTAKE_FROM_DIGESTS[service],
            'toDigest': control.AI_INTAKE_DIGESTS.get(service, 'sha256:' + 'f' * 64),
            'imageSourceRevision': control.AI_INTAKE_SOURCE or 'f' * 40,
            'qualifiedBuildId': control.AI_INTAKE_BUILD_ID or '00000000-0000-4000-8000-000000000000',
            'qualifiedBuildSha256': control.AI_INTAKE_NATIVE_SHA256 or 'f' * 64,
            'qualifiedStepIds': control.AI_INTAKE_STEP_IDS.copy(),
            'qualifiedImageServices': control.AI_INTAKE_SERVICES.copy(),
        } for service in control.AI_INTAKE_SERVICES}
        runtime['slots'] = copy.deepcopy(control.AI_INTAKE_SLOTS)
        return runtime

    def test_ai_intake_three_requires_real_frozen_native_targets_and_only_four_deployments(self):
        runtime = self.ai_intake_runtime()
        self.assertTrue(control.ai_intake_runtime(runtime))
        self.assertEqual(set(runtime['images']), {'analytics-service', 'topology-service', 'api-gateway'})
        self.assertEqual([(s['name'], s['container']) for s in runtime['slots']], [
            ('analytics-service', 'analytics-service'), ('topology-service', 'topology-service'),
            ('api-gateway-core', 'api-gateway-core'), ('api-gateway-alerts', 'api-gateway-alerts')])
        if not control.is_hash(control.AI_INTAKE_NATIVE_SHA256):
            with self.assertRaisesRegex(ValueError, 'AI_INTAKE_NATIVE_TARGETS_NOT_FROZEN'):
                control.validate_scoped_runtime(runtime, 'current-application-five', self.repo)
        else:
            self.assertIs(control.validate_scoped_runtime(runtime, 'current-application-five', self.repo), runtime)
        self.assertEqual(control.SCOPED_MINIMUM_RESERVE_SECONDS, 4290)

    def test_ai_intake_three_rejects_foreign_or_partial_scope_and_changed_native_tuple(self):
        mutations = [lambda r: r['images'].pop('topology-service'),
                     lambda r: r['images'].update({'web': copy.deepcopy(r['images']['api-gateway'])}),
                     lambda r: r['slots'].pop(),
                     lambda r: r['slots'].append(copy.deepcopy(control.REPORT_MODEL_SLOTS[0]))]
        for service in control.AI_INTAKE_SERVICES:
            for key, value in [('imageSourceRevision', 'b' * 40), ('qualifiedBuildId', '11111111-1111-4111-8111-111111111111'),
                               ('qualifiedBuildSha256', 'b' * 64), ('fromDigest', 'sha256:' + 'b' * 64),
                               ('toDigest', 'sha256:' + 'b' * 64), ('qualifiedStepIds', ['unqualified']),
                               ('qualifiedImageServices', [service])]:
                mutations.append(lambda r, s=service, k=key, v=value: r['images'][s].update({k: v}))
        for mutate in mutations:
            runtime = self.ai_intake_runtime()
            mutate(runtime)
            with self.subTest(images=sorted(runtime['images']), slots=len(runtime['slots'])):
                with self.assertRaises(ValueError):
                    control.validate_scoped_runtime(runtime, 'current-application-five', self.repo)

    def test_ai_intake_cap_does_not_extend_reports_or_historical_five(self):
        self.assertEqual(control.AI_INTAKE_COMPLETE_NOT_AFTER, datetime.datetime(2026, 10, 30, 10, 45, 0, tzinfo=datetime.timezone.utc))
        self.assertLess(control.AI_INTAKE_COMPLETE_NOT_AFTER, control.ANALYTICS_ONLY_COMPLETE_NOT_AFTER)
        runtime = self.ai_intake_runtime()
        runtime['lease']['issuedAt'] = '2026-10-30T09:15:01Z'
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T10:45:01Z'
        with self.assertRaisesRegex(ValueError, 'WINDOW'):
            control.validate_scoped_runtime(runtime, 'current-application-five', self.repo)
        for original in [self.runtime(False), self.reports_runtime()]:
            original['lease'] = copy.deepcopy(runtime['lease'])
            original['expiresAt'] = runtime['expiresAt']
            with self.assertRaisesRegex(ValueError, 'WINDOW'):
                control.validate_scoped_runtime(original, 'current-application-five', self.repo)

    def test_reports_closed_three_rejects_partial_extra_foreign_tuples_and_slots(self):
        mutations = [lambda r: r['images'].pop('web'),
                     lambda r: r['images'].update({'analytics-service': copy.deepcopy(r['images']['web'])}),
                     lambda r: r['slots'].pop(),
                     lambda r: r['slots'].append(copy.deepcopy(control.ANALYTICS_ONLY_SLOTS[0]))]
        for service in control.REPORT_MODEL_SERVICES:
            for key, value in [('imageSourceRevision', 'f' * 40), ('qualifiedBuildId', '00000000-0000-4000-8000-000000000000'),
                               ('qualifiedBuildSha256', 'f' * 64), ('toDigest', 'sha256:' + 'f' * 64),
                               ('qualifiedStepIds', ['unqualified-step']), ('qualifiedImageServices', [service, 'analytics-service'])]:
                mutations.append(lambda r, s=service, k=key, v=value: r['images'][s].update({k: v}))
        for mutate in mutations:
            bad = self.reports_runtime()
            mutate(bad)
            with self.subTest(images=sorted(bad['images']), slots=len(bad['slots'])):
                with self.assertRaises(ValueError):
                    control.validate_scoped_runtime(bad, 'current-application-five', self.repo)

    def test_reports_deadline_does_not_extend_historical_five_or_accept_a_longer_lease(self):
        runtime = self.reports_runtime()
        runtime['lease']['issuedAt'] = '2026-10-30T07:30:00Z'
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T09:00:00Z'
        control.validate_scoped_runtime(runtime, 'current-application-five', self.repo)
        late = copy.deepcopy(runtime)
        late['lease']['issuedAt'] = '2026-10-30T07:30:01Z'
        late['lease']['expiresAt'] = late['expiresAt'] = '2026-10-30T09:00:01Z'
        with self.assertRaisesRegex(ValueError, 'WINDOW'):
            control.validate_scoped_runtime(late, 'current-application-five', self.repo)
        old = self.runtime(False)
        old['lease'] = copy.deepcopy(runtime['lease'])
        old['expiresAt'] = runtime['expiresAt']
        with self.assertRaisesRegex(ValueError, 'WINDOW'):
            control.validate_scoped_runtime(old, 'current-application-five', self.repo)
        long = self.reports_runtime()
        long['lease']['issuedAt'] = '2026-10-30T07:00:00Z'
        with self.assertRaisesRegex(ValueError, 'LEASE'):
            control.validate_scoped_runtime(long, 'current-application-five', self.repo)

    def test_two_closed_runtime_profiles_and_current_five_slots(self):
        for dashboard, profile in [(True, 'dashboard-runtime'), (False, 'current-application-five')]:
            runtime = self.runtime(dashboard)
            self.assertIs(control.validate_scoped_runtime(runtime, profile, self.repo), runtime)
            bad = copy.deepcopy(runtime)
            bad['unexpectedAuthority'] = True
            with self.assertRaisesRegex(ValueError, 'FIELDS'):
                control.validate_scoped_runtime(bad, profile, self.repo)
            bad = copy.deepcopy(runtime)
            bad['slots'].append({'part': 'hooks', 'kind': 'Job', 'name': 'unapproved', 'container': 'extra', 'service': 'api-gateway'})
            with self.assertRaises(ValueError):
                control.validate_scoped_runtime(bad, profile, self.repo)
            bad = copy.deepcopy(runtime)
            bad['lease']['expiresAt'] = bad['expiresAt'] = self.stamp(91)
            with self.assertRaisesRegex(ValueError, 'LEASE'):
                control.validate_scoped_runtime(bad, profile, self.repo)
        self.assertEqual(len(control.CURRENT_APPLICATION_FIVE_SLOTS), 7)
        self.assertEqual({s['part'] for s in control.CURRENT_APPLICATION_FIVE_SLOTS}, {'manifest'})

    def test_extended_root_cap_accepts_finite_lease_and_rejects_one_second_later(self):
        self.assertEqual(control.SCOPED_COMPLETE_NOT_AFTER, datetime.datetime(2026, 10, 30, 3, 44, 0, tzinfo=datetime.timezone.utc))
        for dashboard, profile in [(True, 'dashboard-runtime'), (False, 'current-application-five')]:
            runtime = self.runtime(dashboard)
            runtime['lease']['issuedAt'] = '2026-10-30T02:15:00Z'
            runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T03:44:00Z'
            self.assertIs(control.validate_scoped_runtime(runtime, profile, self.repo), runtime)
            runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-30T03:44:01Z'
            with self.assertRaisesRegex(ValueError, 'SCOPED_ORIGINAL_ROOT_WINDOW_EXCEEDED'):
                control.validate_scoped_runtime(runtime, profile, self.repo)

    def test_analytics_renewal_keeps_other_profile_caps_and_finite_lease(self):
        self.assertEqual(control.ANALYTICS_ONLY_COMPLETE_NOT_AFTER, datetime.datetime(2026, 10, 31, 15, 20, 46, tzinfo=datetime.timezone.utc))
        runtime = self.analytics_runtime()
        runtime['lease']['issuedAt'] = '2026-10-31T13:51:46Z'
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-31T15:20:46Z'
        self.assertIs(control.validate_scoped_runtime(runtime, 'analytics-only', self.repo), runtime)
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-31T15:20:47Z'
        with self.assertRaisesRegex(ValueError, 'SCOPED_ORIGINAL_ROOT_WINDOW_EXCEEDED'):
            control.validate_scoped_runtime(runtime, 'analytics-only', self.repo)
        runtime['lease']['expiresAt'] = runtime['expiresAt'] = '2026-10-31T15:20:46Z'
        runtime['lease']['issuedAt'] = '2026-10-31T13:49:46Z'
        with self.assertRaisesRegex(ValueError, 'SCOPED_FINITE_LEASE_REQUIRED'):
            control.validate_scoped_runtime(runtime, 'analytics-only', self.repo)
        for dashboard, profile in [(True, 'dashboard-runtime'), (False, 'current-application-five')]:
            other = self.runtime(dashboard)
            other['lease']['issuedAt'] = '2026-10-31T13:51:46Z'
            other['lease']['expiresAt'] = other['expiresAt'] = '2026-10-31T15:20:46Z'
            with self.assertRaisesRegex(ValueError, 'SCOPED_ORIGINAL_ROOT_WINDOW_EXCEEDED'):
                control.validate_scoped_runtime(other, profile, self.repo)

    def test_configuration_rejects_tenant_source_template_and_index_scope_changes(self):
        for mutate in [lambda c: c.update(tenantId='another-tenant'), lambda c: c['config']['assignments'][0].update(sourceStream='tenant:other:publisher:x'), lambda c: c['templates'].append(copy.deepcopy(c['templates'][0])), lambda c: c['templates'][0].update(sourceSha256='d' * 64), lambda c: c['settings'].update(streamEnabled='0')]:
            candidate = self.configuration()
            mutate(candidate)
            with self.assertRaises(ValueError):
                control.validate_scoped_configuration(candidate, self.repo)
        candidate = self.configuration()
        row = next(r for r in candidate['templates'] if r['name'].endswith('mongodb-index-migrations.yaml'))
        raw = base64.b64decode(row['data']) + b'\nextra-unapproved-hook\n'
        row.update(data=base64.b64encode(raw).decode(), afterSha256=control.digest(raw))
        with self.assertRaisesRegex(ValueError, 'INDEX_EXPRESSION'):
            control.validate_scoped_configuration(candidate, self.repo)

    def test_configuration_retains_only_named_forensics_hook_and_rejects_other_bytes(self):
        candidate = self.configuration()
        rows = [row for row in candidate['templates'] if row['name'] in ['templates/runtime-bundle.yaml', 'templates/runtime-bundle-cost-cell.yaml']]
        for row in rows:
            raw = control.scoped_forensics_hook(base64.b64decode(row['data']), b'post-install')
            row.update(data=base64.b64encode(raw).decode(), afterSha256=control.digest(raw))
        control.validate_scoped_configuration(candidate, self.repo)
        for changed_raw in [base64.b64decode(rows[0]['data']) + b'unapproved\n', base64.b64decode(rows[0]['data']).replace(b'post-install', b'pre-install'), base64.b64decode(rows[0]['data']) + b'  name: forensics-migrate\n']:
            bad = copy.deepcopy(candidate)
            row = next(row for row in bad['templates'] if row['name'] == rows[0]['name'])
            row.update(data=base64.b64encode(changed_raw).decode(), afterSha256=control.digest(changed_raw))
            with self.assertRaises(ValueError):
                control.validate_scoped_configuration(bad, self.repo)

    def test_native_qualification_rejects_failed_skipped_relabelled_or_extra_images(self):
        original = self.native(self.source)
        control.validate_scoped_native(original, original['id'], ['source-proof', 'required-checks'], self.source)
        for mutate in [lambda n: n.update(status='FAILURE'), lambda n: n.update(synthetic=True), lambda n: n['steps'][0].update(status='SKIPPED'), lambda n: n['steps'][0].update(allowFailure=True), lambda n: n['source']['connectedRepository'].update(revision='f' * 40), lambda n: n['substitutions'].update(_SOURCE_REVISION='f' * 40)]:
            changed = copy.deepcopy(original)
            mutate(changed)
            with self.assertRaises(ValueError):
                control.validate_scoped_native(changed, original['id'], ['source-proof', 'required-checks'], self.source)
        runtime = self.runtime(False)
        build = self.native(self.application, [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key + ':fixture', 'digest': image['toDigest']} for key, image in runtime['images'].items()])
        control.validate_scoped_native(build, build['id'], ['source-proof', 'required-checks'], self.application, runtime['images'])
        build['results']['images'].append(build['results']['images'][0].copy())
        with self.assertRaisesRegex(ValueError, 'EXACT_NATIVE_IMAGES'):
            control.validate_scoped_native(build, build['id'], ['source-proof', 'required-checks'], self.application, runtime['images'])

    def test_generated_guards_are_distinct_and_seal_capture_without_plaintext_upload(self):
        guards = [control.scoped_runtime_guard(profile).decode() for profile in ['dashboard-runtime', 'current-application-five']]
        self.assertNotEqual(guards[0], guards[1])
        for guard, flag in zip(guards, ['DASHBOARD_RUNTIME_CONFIG_ONLY', 'CURRENT_APPLICATION_FIVE_IMAGE_ONLY']):
            self.assertIn("os.environ['" + flag + "']='1'", guard)
            self.assertIn('seal-runtime-originals.mjs', guard)
            self.assertIn('originals.sealed.json', guard)
            self.assertNotIn("'--recursive'", guard)
            self.assertIn('mobile-csa-bridge-control.test.py', guard)
            self.assertIn("pathlib.Path('/run/veyviz-private/capture-scoped-runtime-control')", guard)
            self.assertNotIn("out=root/'scoped-runtime-control-private'", guard)
        with self.assertRaises(ValueError):
            control.scoped_runtime_guard('operator')

    def test_preparer_two_profiles_exclude_private_baseline_bodies_and_bind_exact_source(self):
        spec = importlib.util.spec_from_file_location('scoped_runtime_prepare', Path(__file__).parent / 'operator-label-image-update/prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        previous = self.repo / 'previous'
        old = {'verify-source.py': b"print('qualified-reports-image-source-members-verified-v1')\n", 'reports-image-update-runtime/read-runtime.py': b'read-only-owner\n', 'reports-image-update-runtime/owner-read.cjs': b'owner-read\n', 'source/tools/deploy/cloud-runtime/install-toolchain.sh': b'toolchain\n', 'prospective-gate-policy.actual.json': b'{}', 'baseline224/manifest.before.yaml': b'PRIVATE_BASELINE_MUST_NOT_REPACKAGE'}
        for name, raw in old.items():
            target = previous / 'source' / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        prior_members = prepare.encoded({'files': [{'path': name, 'sha256': control.digest(raw), 'bytes': len(raw)} for name, raw in old.items()]})
        (previous / 'source/capsule-manifest.json').write_bytes(prior_members)
        prior_request = prepare.encoded({'source': {'storageSource': {}}, 'serviceAccount': control.SCOPED_STAGING_ACCOUNT, 'timeout': '4800s', 'options': {'logging': 'CLOUD_LOGGING_ONLY', 'machineType': 'E2_HIGHCPU_8'}, 'steps': [{'id': 'verify', 'name': 'fixed-fixture-tooling', 'entrypoint': 'python3', 'args': []}, {'id': 'tooling', 'name': 'fixed-fixture-tooling', 'entrypoint': 'bash', 'args': []}, {'id': 'setup', 'name': 'fixed-fixture-tooling', 'entrypoint': 'bash', 'args': [], 'env': []}, {'id': 'guard', 'name': 'fixed-fixture-tooling', 'entrypoint': 'python3', 'args': []}]})
        (previous / 'cloud-request.actual.json').write_bytes(prior_request)
        baseline = self.repo / 'baseline'
        baseline.mkdir()
        values = {'images': {key: {'repository': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key, 'digest': 'sha256:' + '1' * 64} for key in control.CURRENT_APPLICATION_FIVE_SERVICES}}
        raw_files = {'values.before.json': prepare.encoded(values), 'manifest.before.yaml': b'PRIVATE_BASELINE_MUST_NOT_REPACKAGE', 'hooks.before.yaml': b'PRIVATE_HOOKS_MUST_NOT_REPACKAGE', 'release-metadata.before.json': prepare.encoded({'revision': 225}), 'chart.before.tar': b'PRIVATE_CHART_MUST_NOT_REPACKAGE'}
        for name, raw in raw_files.items():
            (baseline / name).write_bytes(raw)
        (baseline / 'baseline-read.actual.json').write_bytes(prepare.encoded({'kind': 'actual-private-helm-baseline-read-v1', 'revision': 225, 'chartSha256': 'c' * 64, 'files': {name: {'sha256': control.digest(raw)} for name, raw in raw_files.items()}}))
        template_rows = []
        for name in control.SCOPED_TEMPLATE_NAMES:
            raw = (self.repo / 'deploy/helm/veyviz-hub' / name).read_bytes()
            if name in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']:
                raw = control.scoped_forensics_hook(raw, b'post-install')
            template_rows.append({'name': name, 'data': base64.b64encode(raw).decode()})
        template_rows.append({'name': 'templates/keycloak-prod-bootstrap.yaml', 'data': base64.b64encode('\n'.join(control.SCOPED_GATEWAY_IMAGE_EXPRESSIONS).encode()).decode()})
        (baseline / 'stored-release.before.private.json').write_bytes(prepare.encoded({'version': 225, 'name': 'veyviz-staging', 'namespace': 'veyviz-staging', 'chart': {'templates': template_rows}}))
        (baseline / 'runtime.before.private.json').write_bytes(prepare.encoded({'items': [{'kind': 'Deployment', 'metadata': {'name': 'analytics-service', 'uid': 'fixture-uid'}}]}))
        checks = self.native(self.source)
        (self.repo / 'checks.json').write_bytes(prepare.encoded(checks))
        (self.repo / 'public.pem').write_bytes(self.public)
        (self.repo / 'exact.json').write_bytes(prepare.encoded(self.configuration()['config']))
        image_build = self.native(self.application, [{'name': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key + ':fixture', 'digest': 'sha256:' + '2' * 64} for key in control.CURRENT_APPLICATION_FIVE_SERVICES])
        (self.repo / 'images.json').write_bytes(prepare.encoded(image_build))
        def git(args, **_):
            if args[-2:] == ['rev-parse', 'HEAD']:
                return self.source.encode()
            return (self.repo / args[-1].split(':', 1)[1]).read_bytes()
        for dashboard, profile, restore in [(True, 'dashboard-runtime', False), (False, 'current-application-five', False), (False, 'analytics-only', False), (False, 'analytics-only', True)]:
            analytics = profile == 'analytics-only'
            if analytics:
                self.now = datetime.datetime(2026, 10, 30, 9, 20, 0, tzinfo=datetime.timezone.utc)
                (self.repo / 'images.json').write_bytes(prepare.encoded(self.analytics_native(restore)))
                analytics_revision = 229 if restore else 228
                metadata = prepare.encoded({'revision': analytics_revision})
                (baseline / 'release-metadata.before.json').write_bytes(metadata)
                baseline_binding = json.loads((baseline / 'baseline-read.actual.json').read_bytes())
                baseline_binding['revision'] = analytics_revision
                baseline_binding['files']['release-metadata.before.json']['sha256'] = control.digest(metadata)
                values['images']['analytics-service']['digest'] = control.ANALYTICS_ONLY_DIGEST if restore else control.ANALYTICS_ROLLBACK_DIGEST
                values_raw = prepare.encoded(values)
                (baseline / 'values.before.json').write_bytes(values_raw)
                baseline_binding['files']['values.before.json']['sha256'] = control.digest(values_raw)
                (baseline / 'baseline-read.actual.json').write_bytes(prepare.encoded(baseline_binding))
                release = json.loads((baseline / 'stored-release.before.private.json').read_bytes())
                release['version'] = analytics_revision
                (baseline / 'stored-release.before.private.json').write_bytes(prepare.encoded(release))
            output = self.repo / ('prepared-' + profile + ('-restore' if restore else ''))
            config = {'repo': str(self.repo), 'expectedExecutorRevision': self.source, 'rootReviewed': True, 'runtimeEffectsAuthorized': True, 'previousPreparedDirectory': str(previous), 'checksPath': str(self.repo / 'checks.json'), 'checksStepIds': [step['id'] for step in checks['steps']], 'baselineDirectory': str(baseline), 'baselineRevision': analytics_revision if analytics else 225, 'retentionPublicKeyPath': str(self.repo / 'public.pem'), 'providerPath': str(self.repo / 'images.json'), 'exactConfigPath': str(self.repo / 'exact.json'), 'leaseId': 'root-fixture-exclusive', 'issuedAt': self.stamp(0), 'startNotAfter': self.stamp(20), 'completeNotAfter': self.stamp(85), 'operatorAccount': 'root@example.invalid', 'sourceGeneration': '1', 'requestGeneration': '1', 'dashboardRuntimeOnly': dashboard, 'currentApplicationFiveOnly': profile == 'current-application-five', 'analyticsOnly': analytics}
            config['i5LedgerFixtureDir'] = os.environ.get('I5_LEDGER_FIXTURES', '/workspace/i5-ledger-fixtures')
            with patch.object(prepare, 'SCOPED_PRIOR_MANIFEST_SHA', control.digest(prior_members)), patch.object(prepare, 'SCOPED_PRIOR_REQUEST_SHA', control.digest(prior_request)), patch.object(prepare.subprocess, 'check_output', side_effect=git), patch('sys.stdout', io.StringIO()):
                prepare.main(config, output)
            capsule = json.loads((output / 'source/capsule-manifest.json').read_bytes())
            self.assertEqual(capsule['kind'], 'qualified-scoped-runtime-capsule-members-v1')
            for name in ['reports-image-update.cjs', 'reports-image-update.test.cjs']:
                canonical = 'tools/deploy/' + name
                runtime = 'reports-image-update-runtime/' + name
                canonical_raw = (output / 'source' / canonical).read_bytes()
                runtime_raw = (output / 'source' / runtime).read_bytes()
                self.assertEqual(canonical_raw, (self.repo / canonical).read_bytes())
                self.assertEqual(runtime_raw, canonical_raw)
                for relative in [canonical, runtime]:
                    member = next(row for row in capsule['files'] if row['path'] == relative)
                    self.assertEqual(member['sha256'], control.digest(canonical_raw))
                    self.assertEqual(member['bytes'], len(canonical_raw))
            self.assertFalse(any('baseline' in member['path'] for member in capsule['files']))
            with tarfile.open(output / 'source.tar.gz') as archive:
                for member in archive.getmembers():
                    if member.isfile():
                        self.assertNotIn(b'PRIVATE_BASELINE_MUST_NOT_REPACKAGE', archive.extractfile(member).read())
            admission = json.loads((output / 'admission.actual.json').read_bytes())
            request = json.loads((output / 'cloud-request.actual.json').read_bytes())
            self.assertEqual(request['serviceAccount'], control.SCOPED_STAGING_ACCOUNT)
            self.assertEqual(request['timeout'], '1080s' if analytics else '4800s')
            self.assertEqual(request['options'], {'logging': 'CLOUD_LOGGING_ONLY'} if analytics else {'logging': 'CLOUD_LOGGING_ONLY', 'machineType': 'E2_HIGHCPU_8'})
            self.assertEqual(admission['imageUpdate']['profile'], profile)
            if analytics:
                self.assertEqual(set(admission['imageUpdate']['images']), {'analytics-service'})
                self.assertNotIn('hookImageRetention', admission['imageUpdate'])
                runtime = json.loads((output / 'source/operator-label-image-update.REQUIRED.json').read_bytes())
                self.assertEqual(runtime['slots'], control.ANALYTICS_ONLY_SLOTS)
                self.assertNotIn('configuration', runtime)
                self.assertNotIn('hookImageRetention', runtime)
            if dashboard:
                for row in admission['imageUpdate']['configuration']['templates']:
                    if row['name'] in ['templates/runtime-bundle-cost-cell.yaml', 'templates/runtime-bundle.yaml']:
                        self.assertEqual(control.scoped_forensics_hook(base64.b64decode(row['data'])), b'post-install')
                        self.assertNotEqual(row['sourceSha256'], row['afterSha256'])
            control.validate_scoped_mobile_profile(admission, admission['qualification'], checks, self.repo)
            control.validate_me_image_only_request(request, admission)
            bad = copy.deepcopy(admission)
            bad['buildServiceAccount'] = 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'
            with self.assertRaisesRegex(ValueError, 'EXISTING_IDENTITY'):
                control.validate_scoped_mobile_profile(bad, bad['qualification'], checks, self.repo)
            changed = copy.deepcopy(request)
            changed['steps'][-1]['allowFailure'] = True
            with self.assertRaises(ValueError):
                control.validate_me_image_only_request(changed, admission)
            arguments = {'uri': admission['cloudRequest']['uri'], 'generation': '1', 'sha256': admission['cloudRequest']['sha256'], 'sourceRevision': self.source, 'caller': 'root@example.invalid', 'execute': False}
            control.validate(arguments, admission, self.repo, self.now + datetime.timedelta(minutes=5), run=lambda _: self.source.encode())
            last_dispatch = 1199 if analytics else 810
            control.validate(arguments, admission, self.repo, self.now + datetime.timedelta(seconds=last_dispatch), run=lambda _: self.source.encode())
            with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
                control.validate(arguments, admission, self.repo, self.now + datetime.timedelta(seconds=last_dispatch + 1), run=lambda _: self.source.encode())


class I5TwoPhaseCapsuleTests(BridgeControlTests):
    def prepare_i5(self, phase='floor'):
        self.now = datetime.datetime(2026, 11, 3, 7, 31, tzinfo=datetime.timezone.utc)
        def pin(name, value):
            raw = json.dumps(value, sort_keys=True).encode()
            p = self.repo / name
            p.write_bytes(raw)
            return {'path': str(p), 'sha256': control.digest(raw)}
        repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
        carrier = {'connectedRepository': {'repository': repository, 'revision': 'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'}}
        native = {'id': '11111111-2222-3333-4444-555555555555', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'connectedRepository': {'repository': repository, 'revision': 'b' * 40}}, 'substitutions': {'_SOURCE_REVISION': 'b' * 40}, 'steps': [{'id': 'native', 'status': 'SUCCESS'}]}
        # The Ledger image is qualified by the retained original Cloud provider,
        # source archive and build config, not a reconstructed provider record.
        fixture_root = Path(os.environ.get('I5_LEDGER_FIXTURES', '/workspace/i5-ledger-fixtures'))
        def original_pin(name, expected):
            p = fixture_root / name
            raw = p.read_bytes()
            self.assertEqual(control.digest(raw), expected, name)
            return {'path': str(p), 'sha256': expected}
        provider_pin = original_pin('provider.json', '5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e')
        archive_pin = original_pin('source.tar.gz', '938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5')
        config_pin = original_pin('cloudbuild.frozen.json', 'd0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5')
        source_revision = 'f86c44ffb12efeffa08bbedd48aa6d777282cc8a'
        floor_digest = 'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee'
        active_digest = 'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'
        images = {'operations-ledger-service': {
            'fromDigest': 'sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794' if phase == 'floor' else floor_digest,
            'toDigest': floor_digest if phase == 'floor' else active_digest,
            'sourceRevision': source_revision, 'providerNative': provider_pin,
            'sourceArchive': archive_pin, 'buildConfig': config_pin,
            'reservationAdmissionEnabled': phase == 'active',
        }}
        floor = None
        if phase == 'active':
            # This closure represents the required future installed floor in a
            # test fixture; it is not a retained runtime or deployment receipt.
            floor = pin('floor.json', {'kind': 'i5-compatible-floor-install-closure-v1', 'passed': True, 'revision': 259, 'ledgerDigest': floor_digest, 'ledgerSourceRevision': source_revision, 'reservationAdmissionEnabled': False})
        request = {'source': carrier, 'serviceAccount': control.SCOPED_STAGING_ACCOUNT, 'timeout': '7200s', 'steps': [{'id': name, 'name': 'fixture-only', 'args': ['never execute']} for name in control.I5_TWO_PHASE_STEPS]}
        self.request = json.dumps(request).encode()
        self.inputs['sha256'] = control.digest(self.request)
        end = '2026-11-03T09:00:52Z'
        guards = control.I5_TWO_PHASE_GUARDS + (control.I5_ACTIVE_GUARDS if phase == 'active' else ['zeroExistingReservationsBeforeFloor', 'floorCannotCreateReservations'])
        self.i5_plan = {'kind': 'i5-257-two-phase-plan-v1', 'phase': phase, 'baselineRevision': 258 if phase == 'floor' else 259, 'gatewayBaselineDigest': 'sha256:b76e919bf1e4df91327f8b86576bff808a5650b9c58ebed799afc7bdf892698f', 'baselineHashes': dict.fromkeys(['history', 'values', 'manifest', 'hooks', 'workloads', 'chart'], '0' * 64), 'images': images, 'indexes': copy.deepcopy(control.I5_TWO_PHASE_INDEXES) if phase == 'floor' else [], 'guards': dict.fromkeys(guards, True), 'operationBudget': {'reserveSeconds': 4470, 'maximumPreEffectAgeSeconds': 930, 'helmTimeoutSeconds': 1800, 'rollbackTimeoutSeconds': 1800, 'hardDeadlineUtc': end}, 'requestSha256': self.inputs['sha256'], 'source': carrier, 'floorClosure': floor}
        a = {k: self.admission[k] for k in ['project', 'region', 'canonicalEntryPoint', 'rootReviewed', 'runtimeEffectsAuthorized', 'executorSourceRevision', 'expectedOperatorAccount', 'wrapperSha256', 'dispatcherSha256', 'controlSha256']}
        a.update(kind=control.I5_TWO_PHASE_KIND, effectType=control.I5_TWO_PHASE_EFFECT, cloudRequest={k: self.inputs[k] for k in ['uri', 'generation', 'sha256']}, issuedAt='2026-11-03T07:31:00Z', startNotAfter='2026-11-03T07:40:00Z', completeNotAfter=end, source=carrier, buildServiceAccount=control.SCOPED_STAGING_ACCOUNT)
        a['capsulePlan'] = pin('plan.json', self.i5_plan)
        provider = copy.deepcopy(native)
        provider['source']['connectedRepository']['revision'] = self.inputs['sourceRevision']
        proof = {'kind': 'i5-two-phase-capsule-qualification-v1', 'buildId': provider['id'], 'phase': phase, 'planSha256': a['capsulePlan']['sha256'], 'requestSha256': self.inputs['sha256'], 'allOriginalGuardsQualified': True, 'invalidProviderCalls': 0, 'validProviderCalls': 1, 'bakedGateVerified': True, 'runtimeWrites': 0, 'indexScopeQualified': True, 'rollbackQualified': True}
        a['qualification'] = {'proof': pin('proof.json', proof), 'providerNative': pin('qualified.json', provider)}
        self.admission = a
        self.seal()

    def assert_i5_submit_once(self, phase):
        self.prepare_i5(phase)
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()

    def test_i5_both_phases_submit_exact_request_once(self):
        self.assert_i5_submit_once('floor')
        # Each phase needs a fresh one-shot submission ledger.
        self.setUp()
        self.assert_i5_submit_once('active')

    def test_i5_guard_index_and_unqualified_plan_changes_refuse(self):
        cases = [
            ('I5_CAPSULE_REQUIRED_GUARDS_MISSING', lambda p: p['guards'].pop('oldRpcDrainIndependentlyProved')),
            ('I5_CAPSULE_IMAGE_OR_INDEX_SCOPE_CHANGED', lambda p: p.update(indexes=copy.deepcopy(control.I5_TWO_PHASE_INDEXES))),
            ('I5_CAPSULE_RECOVERY_BUDGET_CHANGED', lambda p: p['operationBudget'].update(reserveSeconds=4290)),
            ('I5_CAPSULE_BAKED_GATE_REFUSED', lambda p: p['images']['operations-ledger-service'].update(reservationAdmissionEnabled=False)),
            ('I5_CAPSULE_COMPATIBLE_FLOOR_REQUIRED', lambda p: p.update(baselineRevision=260)),
        ]
        for expected, mutate in cases:
            with self.subTest(expected=expected):
                self.prepare_i5('active')
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
                changed = copy.deepcopy(self.i5_plan)
                mutate(changed)
                raw = json.dumps(changed).encode()
                Path(self.admission['capsulePlan']['path']).write_bytes(raw)
                admission = copy.deepcopy(self.admission)
                admission['capsulePlan']['sha256'] = control.digest(raw)
                with self.assertRaisesRegex(ValueError, expected):
                    control.validate(self.inputs, admission, self.repo, self.now, self.run_command)
                self.assertEqual(self.posts, [])

    def test_i5_admission_cannot_spend_recovery_reserve(self):
        self.prepare_i5()
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.now = datetime.datetime(2026, 11, 3, 7, 46, 23, tzinfo=datetime.timezone.utc)
        with self.assertRaisesRegex(ValueError, 'FINITE_LEASE'):
            self.submit()

    def test_regional_i5_common_admission_rejects_wrong_location(self):
        self.prepare_i5('floor')
        regional = copy.deepcopy(self.admission)
        regional['region'] = 'asia-south1'
        control.validate_i5_two_phase(self.inputs, regional, self.repo, self.now, self.run_command, expected_region='asia-south1')
        wrong = copy.deepcopy(regional)
        wrong['region'] = 'global'
        with self.assertRaisesRegex(ValueError, 'I5_CAPSULE_TARGET_OR_REVIEW_REFUSED'):
            control.validate_i5_two_phase(self.inputs, wrong, self.repo, self.now, self.run_command, expected_region='asia-south1')

    def test_i5_request_extra_step_or_secret_refused(self):
        for mutate in [lambda request: request['steps'].append({'id': 'extra'}),
                       lambda request: request['steps'][0].update(secretEnv=['UNAPPROVED'])]:
            with self.subTest(mutate=mutate):
                self.prepare_i5()
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
                request = json.loads(self.request)
                control.validate_i5_two_phase_request(request, self.admission)
                mutate(request)
                with self.assertRaisesRegex(ValueError, 'I5_CAPSULE_ORIGINAL_17_STEPS_REQUIRED'):
                    control.validate_i5_two_phase_request(request, self.admission)
                self.assertEqual(self.posts, [])

    def test_i5_actual_ledger_provider_and_input_pins(self):
        self.prepare_i5('floor')
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        image = self.i5_plan['images']['operations-ledger-service']
        native = control.fresh_json(control.fresh_bytes(image['providerNative']))
        self.assertEqual(control.validate_i5_ledger_native(native, image['sourceArchive'], image['buildConfig'], 'floor'), image['toDigest'])
        self.assertEqual(control.validate_i5_ledger_native(native, image['sourceArchive'], image['buildConfig'], 'active'), 'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6')
        damaged = copy.deepcopy(native)
        damaged['source']['storageSource']['generation'] = '1'
        with self.assertRaisesRegex(ValueError, 'I5_LEDGER_NATIVE_SOURCE_REQUIRED'):
            control.validate_i5_ledger_native(damaged, image['sourceArchive'], image['buildConfig'], 'floor')
        wrong = self.repo / 'wrong-source.tar.gz'
        wrong.write_bytes(b'not-the-official-archive')
        with self.assertRaisesRegex(ValueError, 'I5_LEDGER_FROZEN_INPUT_CHANGED'):
            control.validate_i5_ledger_native(native, {'path': str(wrong), 'sha256': control.digest(wrong.read_bytes())}, image['buildConfig'], 'floor')

    def test_i5_gateway_baseline_and_scope_refused_from_valid_floor(self):
        for expected, mutate in [
            ('I5_CAPSULE_GATEWAY_BASELINE_REQUIRED', lambda p: p.update(gatewayBaselineDigest='sha256:' + '0' * 64)),
            ('I5_CAPSULE_IMAGE_OR_INDEX_SCOPE_CHANGED', lambda p: p['images'].update({'api-gateway': copy.deepcopy(p['images']['operations-ledger-service'])})),
            ('I5_CAPSULE_FLOOR_BASELINE_REFUSED', lambda p: p.update(baselineRevision=257)),
        ]:
            with self.subTest(expected=expected):
                self.prepare_i5('floor')
                control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
                changed = copy.deepcopy(self.i5_plan)
                mutate(changed)
                raw = json.dumps(changed).encode()
                Path(self.admission['capsulePlan']['path']).write_bytes(raw)
                admission = copy.deepcopy(self.admission)
                admission['capsulePlan']['sha256'] = control.digest(raw)
                with self.assertRaisesRegex(ValueError, expected):
                    control.validate(self.inputs, admission, self.repo, self.now, self.run_command)
                self.assertEqual(self.posts, [])

    def test_i5_full_suite_fixture_closure_and_tamper_refusal(self):
        source = Path(os.environ.get('I5_LEDGER_FIXTURES', '/workspace/i5-ledger-fixtures'))
        original = control.i5_fixture_members(source)
        destination = self.repo / 'i5-ledger-fixtures'
        destination.mkdir()
        for name, raw in original.items():
            (self.repo / name).write_bytes(raw)
        rows = [{'path': name, 'sha256': control.digest(raw), 'bytes': len(raw)} for name, raw in original.items()]
        control.require_i5_fixture_members(rows, self.repo)
        bad_rows = copy.deepcopy(rows)
        bad_rows[0]['sha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'I5_FIXTURE_MEMBER_BINDING_CHANGED'):
            control.require_i5_fixture_members(bad_rows, self.repo)
        (destination / 'provider.json').write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError, 'I5_FIXTURE_INPUT_CHANGED'):
            control.require_i5_fixture_members(rows, self.repo)
        with self.assertRaisesRegex(ValueError, 'I5_FIXTURE_DIRECTORY_REQUIRED'):
            control.i5_fixture_members(self.repo / 'missing')


class StaffGatewayStorageTests(unittest.TestCase):
    def test_actual_storage_source_identity_and_closed_recipe(self):
        import hashlib
        with tempfile.TemporaryDirectory() as directory:
            files = {'file' + str(i): b'' for i in range(4702)}
            files.update({'services/api-gateway/src/auth/permissions.guard.ts': b'guard', 'services/api-gateway/src/auth/permissions.guard.spec.ts': b'test'})
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream, mode='w:gz') as package:
                for name, raw in list(files.items()) + [(name, files[name]) for name in files if name.startswith('services/')]:
                    member = tarfile.TarInfo(name)
                    member.size = len(raw)
                    package.addfile(member, io.BytesIO(raw))
            archive = stream.getvalue()
            while not any(c in base64.urlsafe_b64encode(hashlib.sha256(archive).digest()).decode() for c in '-_'):
                archive += b'\0'
            steps = [{'id': name, 'name': 'fixture', 'args': ['-cu', body]} for name, body in [('admit-source', 'admit'), ('qualify-scoped-alerts', 'left $$one and $$two'), ('retain-test-originals', 'retain $BUILD_ID'), ('require-all-tests', 'exit $$rc'), ('build-only-qualified-gateway', 'build')]]
            steps[0]['env'] = ['SOURCE_REVISION=${_SOURCE_REVISION}']
            config = json.dumps({'steps': steps}).encode()
            def pin(name, raw):
                path = Path(directory) / name
                path.write_bytes(raw)
                return {'path': str(path), 'sha256': control.digest(raw)}
            custody = {'kind': 'staff-gateway-git-storage-equivalence-v1', 'sourceRevision': control.STAFF_GATEWAY_GIT_COMMIT, 'archive': pin('archive.tar.gz', archive), 'config': pin('config.json', config)}
            source = {'bucket': 'veyviz-staging_cloudbuild', 'object': 'source/frozen.tar.gz', 'generation': '12'}
            key = 'gs://veyviz-staging_cloudbuild/source/frozen.tar.gz#12'
            actual_steps = copy.deepcopy(steps)
            actual_steps[0]['env'] = ['SOURCE_REVISION=' + control.STAFF_GATEWAY_GIT_COMMIT]
            actual_steps[1]['args'][1] = 'left $one and $two'
            actual_steps[2]['args'][1] = 'retain 11111111-2222-3333-4444-555555555555'
            actual_steps[3]['args'][1] = 'exit $rc'
            native = {'id': '11111111-2222-3333-4444-555555555555', 'projectId': 'veyviz-staging', 'status': 'SUCCESS', 'source': {'storageSource': source}, 'substitutions': {'_SOURCE_REVISION': control.STAFF_GATEWAY_GIT_COMMIT}, 'sourceProvenance': {'resolvedStorageSource': source, 'fileHashes': {key: {'fileHash': [{'type': 'SHA256', 'value': base64.urlsafe_b64encode(hashlib.sha256(archive).digest()).decode()}]}}}, 'steps': [dict(s, status='SUCCESS') for s in actual_steps]}
            tree = b'\0'.join(b'100644 blob ' + hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest().encode() + b'\t' + name.encode() for name, raw in files.items()) + b'\0'
            with patch.object(control, 'STAFF_GATEWAY_ARCHIVE_SHA256', control.digest(archive)), patch.object(control, 'STAFF_GATEWAY_CONFIG_SHA256', control.digest(config)), patch.object(control, 'STAFF_GATEWAY_OVERLAY_SHA256', {n: control.digest(files[n]) for n in files if n.startswith('services/')}):
                self.assertEqual(control.validate_staff_gateway_storage(native, custody, Path(directory), lambda args: tree), [s['id'] for s in steps])
                for reason, mutate in [('RESOLVED_STORAGE_CHANGED', lambda n: n['sourceProvenance'].update(resolvedStorageSource={**source, 'generation': '13'})), ('OFFICIAL_ARCHIVE_HASH_REQUIRED', lambda n: n['sourceProvenance']['fileHashes'].clear()), ('QUALIFIED_RECIPE_REQUIRED', lambda n: n['steps'][0]['args'].append('extra')), ('GIT_SUBSTITUTION_CHANGED', lambda n: n['substitutions'].update(_SOURCE_REVISION='a' * 40)), ('QUALIFIED_RECIPE_REQUIRED', lambda n: n.update(status='FAILURE')), ('QUALIFIED_RECIPE_REQUIRED', lambda n: n['steps'][2]['args'].__setitem__(1, 'retain $UNKNOWN')), ('QUALIFIED_RECIPE_REQUIRED', lambda n: n.update(id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'))]:
                    bad = copy.deepcopy(native)
                    mutate(bad)
                    with self.assertRaisesRegex(ValueError, reason):
                        control.validate_staff_gateway_storage(bad, custody, Path(directory), lambda args: tree)
                with self.assertRaisesRegex(ValueError, 'GIT_MISMATCH'):
                    control.validate_staff_gateway_storage(native, custody, Path(directory), lambda args: tree.replace(b'100644 blob ', b'100644 blob f', 1))


class I5RuntimeCaptureDescriptorTests(unittest.TestCase):
    def test_valid_first_and_mismatched_or_invalid_descriptors_are_refused(self):
        digest='a'*64;pin={'uri':'gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+digest+'.json','generation':'123','sha256':digest,'bytes':17};admission={'currentPrerequisite':{},'runtimeCaptureMembers':copy.deepcopy(pin)};recipe={'runtimeCaptureMembers':copy.deepcopy(pin)}
        control.validate_i5_runtime_capture_descriptor(admission,recipe)
        for mutation in ('different','generation','uri','bytes','no-current'):
            control.validate_i5_runtime_capture_descriptor(admission,recipe);a=copy.deepcopy(admission);r=copy.deepcopy(recipe)
            if mutation=='different':r['runtimeCaptureMembers']['generation']='124'
            elif mutation=='generation':a['runtimeCaptureMembers']['generation']=r['runtimeCaptureMembers']['generation']='0'
            elif mutation=='uri':a['runtimeCaptureMembers']['uri']=r['runtimeCaptureMembers']['uri']='gs://other/private'
            elif mutation=='bytes':a['runtimeCaptureMembers']['bytes']=r['runtimeCaptureMembers']['bytes']=0
            else:del a['currentPrerequisite']
            reason='I5_RUNTIME_CAPSULE_ADMISSION_CHANGED' if mutation in ('different','no-current') else 'I5_RUNTIME_CAPSULE_REFUSED'
            with self.assertRaisesRegex(ValueError,reason):control.validate_i5_runtime_capture_descriptor(a,r)


if __name__ == '__main__':
    unittest.main()


class I5QualifiedSuccessorBindingTests(unittest.TestCase):
    setUp = BridgeControlTests.setUp
    seal = BridgeControlTests.seal
    seal_proof = BridgeControlTests.seal_proof
    send = BridgeControlTests.send
    submit = BridgeControlTests.submit
    prepare_i5 = I5TwoPhaseCapsuleTests.prepare_i5

    def prepare_qualified(self, phase='floor'):
        self.prepare_i5(phase)
        fixtures = Path(os.environ.get('I5_SUCCESSOR_FIXTURES', '/workspace/i5-successor-fixtures'))
        self.image_request = (fixtures / 'image-build-request.original.json').read_bytes()
        self.image_provider = (fixtures / 'provider.json').read_bytes()
        self.image_proof = (fixtures / 'image-defaults.safe.json').read_bytes()
        binding = dict(control.I5_QUALIFIED_LEDGER_BINDING)
        self.assertEqual(control.digest(self.image_request), binding['requestSha256'])
        self.assertEqual(control.digest(self.image_proof), binding['proofSha256'])
        self.assertEqual(json.loads(self.image_provider)['id'], binding['providerId'])
        helper = Path(__file__).parent / 'i5-original17/i5-successor-image-verifier.cjs'
        self.helper = self.repo / 'tools/deploy/i5-original17/i5-successor-image-verifier.cjs'
        self.helper.parent.mkdir(parents=True, exist_ok=True)
        self.helper.write_bytes(helper.read_bytes())
        def pin(name, raw):
            target = self.repo / name
            target.write_bytes(raw)
            return {'path': str(target), 'sha256': control.digest(raw)}
        self.pin = pin
        raw = (json.dumps(binding, sort_keys=True, separators=(',', ':')) + '\n').encode()
        self.assertEqual(control.digest(raw), control.I5_QUALIFIED_LEDGER_BINDING_FILE_SHA256)
        member = {'binding': pin('selected-image-binding.json', raw), 'request': pin('reviewed-image-request.json', self.image_request), 'requestNative': dict(control.I5_QUALIFIED_LEDGER_REQUEST_NATIVE)}
        image = self.i5_plan['images']['operations-ledger-service']
        image.update(sourceRevision=binding['sourceRevision'], providerNative=pin('official-image-provider.json', self.image_provider), buildConfig=member['request'], toDigest=binding[phase + 'Digest'])
        if phase == 'active':
            image['fromDigest'] = binding['floorDigest']
            closure = json.loads(control.fresh_bytes(self.i5_plan['floorClosure']))
            closure.update(ledgerDigest=binding['floorDigest'], ledgerSourceRevision=binding['sourceRevision'])
            self.i5_plan['floorClosure'] = pin('successor-floor.json', json.dumps(closure).encode())
        self.i5_plan['gatewayBaselineDigest'] = control.I5_QUALIFIED_GATEWAY_BASELINE
        self.admission['imageBinding'] = member
        self.admission['capsulePlan'] = pin('successor-plan.json', json.dumps(self.i5_plan, sort_keys=True).encode())
        proof = json.loads(control.fresh_bytes(self.admission['qualification']['proof']))
        proof.update(planSha256=self.admission['capsulePlan']['sha256'], imageBindingSha256=control.I5_QUALIFIED_LEDGER_BINDING_SHA256)
        self.admission['qualification']['proof'] = pin('successor-qualified.json', json.dumps(proof).encode())
        self.seal()

    def run_command(self, args):
        if args[0] == 'git' and args[-1].endswith(':tools/deploy/i5-original17/i5-successor-image-verifier.cjs'):
            self.calls.append(args)
            return self.helper.read_bytes()
        if args[0] == 'node':
            self.calls.append(args)
            # This is the stdlib-only control verifier, executed inside Cloud qualification.
            return subprocess.check_output(args, timeout=60, stderr=subprocess.PIPE)
        if args[0] == control.GCLOUD and args[1:3] == ['builds', 'describe']:
            self.calls.append(args)
            self.assertEqual(args[3], control.I5_QUALIFIED_LEDGER_BINDING['providerId'])
            return self.image_provider
        if args[0] == control.GCLOUD and args[1:3] == ['storage', 'cat']:
            reference = args[3]
            if reference == control.I5_QUALIFIED_LEDGER_REQUEST_NATIVE['uri'] + '#' + control.I5_QUALIFIED_LEDGER_REQUEST_NATIVE['generation']:
                self.calls.append(args)
                return self.image_request
            expected = 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/' + control.I5_QUALIFIED_LEDGER_BINDING['providerId'] + '/image-defaults.safe.json#' + control.I5_QUALIFIED_LEDGER_BINDING['proofGeneration']
            if reference == expected:
                self.calls.append(args)
                return self.image_proof
        return BridgeControlTests.run_command(self, args)

    def assert_successor_once(self, phase):
        self.prepare_qualified(phase)
        self.assertTrue(self.submit()['submitted'])
        self.assertEqual(self.posts, [self.request])
        with self.assertRaisesRegex(ValueError, 'PRIOR_SUBMISSION'):
            self.submit()
        self.assertEqual(self.posts, [self.request])

    def test_qualified_floor_submits_exact_request_once(self):
        self.assert_successor_once('floor')

    def test_qualified_active_submits_exact_request_once(self):
        self.assert_successor_once('active')

    def test_phase_and_predecessor_negatives_start_from_a_valid_successor(self):
        self.prepare_qualified('active')
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        original = copy.deepcopy(self.i5_plan)
        for field, wrong, expected in [('toDigest', control.I5_QUALIFIED_LEDGER_BINDING['floorDigest'], 'I5_CAPSULE_IMAGE_TUPLE_REFUSED'), ('toDigest', 'sha256:' + '2' * 64, 'I5_SUCCESSOR_PHASE_DIGEST_CHANGED'), ('fromDigest', 'sha256:' + '1' * 64, 'I5_SUCCESSOR_ACTIVE_PREDECESSOR_CHANGED')]:
            with self.subTest(field=field):
                bad = copy.deepcopy(original)
                bad['images']['operations-ledger-service'][field] = wrong
                admission = copy.deepcopy(self.admission)
                admission['capsulePlan'] = self.pin('changed-phase.json', json.dumps(bad).encode())
                with self.assertRaisesRegex(ValueError, expected):
                    control.validate(self.inputs, admission, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])

    def test_official_defaults_and_retained_request_tamper_are_specific(self):
        self.prepare_qualified()
        control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        original = self.image_proof
        self.image_proof += b' '
        with self.assertRaisesRegex(ValueError, 'I5_SUCCESSOR_OFFICIAL_DEFAULT_PROOF_CHANGED'):
            control.validate(self.inputs, self.admission, self.repo, self.now, self.run_command)
        self.image_proof = original
        bad = copy.deepcopy(self.admission)
        bad['imageBinding']['requestNative']['generation'] = '1'
        with self.assertRaisesRegex(ValueError, 'I5_SUCCESSOR_REQUEST_STORAGE_CHANGED'):
            control.validate(self.inputs, bad, self.repo, self.now, self.run_command)
        binding = dict(control.I5_QUALIFIED_LEDGER_BINDING)
        binding['floorDigest'], binding['activeDigest'] = binding['activeDigest'], binding['floorDigest']
        bad = copy.deepcopy(self.admission)
        bad['imageBinding']['binding'] = self.pin('swapped-binding.json', json.dumps(binding).encode())
        with self.assertRaisesRegex(ValueError, 'I5_SUCCESSOR_REVIEWED_BINDING_REQUIRED'):
            control.validate(self.inputs, bad, self.repo, self.now, self.run_command)
        self.assertEqual(self.posts, [])


class I5Original17ClosedRecipeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = Path(__file__).resolve().parents[2]
        original = Path(os.environ['I5_ORIGINAL17_REQUEST']).read_bytes()
        self.assertEqual(control.digest(original), '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3')
        self.original = original
        helper = self.repo / 'tools/deploy/i5-original17/assemble-original17-ledger.py'
        spec = importlib.util.spec_from_file_location('i5_original17_fixture', helper)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.baseline = dict(baselineRevision=259, valuesSha256='0'*64, manifestSha256='1'*64, hooksSha256='2'*64, chartSha256='3'*64, chartShapeSha256='4'*64, analyticsDigest='sha256:'+'a'*64, alertsDigest='sha256:'+'b'*64, webDigest='sha256:'+'c'*64, analyticsSource='d'*40, ledgerJobLeaseId='fixture-only-fixed-lease-123456', reservationNonce='fixture-only-fixed-lease-123456', reservationUri='gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/fixture-only-fixed-lease-123456.json')
        overlay = json.dumps({'images': {'operations-ledger-service': {'digest': 'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee'}}}, separators=(',', ':')).encode()
        req = json.loads(original)
        env = dict(x.split('=', 1) for x in req['steps'][2]['env'])
        directory = self.repo / 'tools/deploy/i5-original17'
        self.scope = dict(baselineRevision=259, regularJobNoHooks=True, pairOverlaySha256=control.digest(overlay), ledgerAuthoritySha256=control.digest((directory/'ledger-index-authority.json').read_bytes()), i5OwnerReadSha256=control.digest((directory/'i5-owner-read-floor.cjs').read_bytes()), disableProofOverlaySha256=control.digest(base64.b64decode(env['DISABLE_PROOF_OVERLAY_B64'])))
        def pin(name, raw):
            path = self.root/name
            path.write_bytes(raw)
            return {'path': str(path), 'sha256': control.digest(raw)}
        self.recipe = {'baseline': pin('baseline.json', json.dumps(self.baseline).encode()), 'scope': pin('scope.json', json.dumps(self.scope).encode()), 'originalRequest': pin('original.json', original)}
        self.request = self.module.assemble(self.baseline, json.dumps(self.scope).encode(), original)
        self.admission = {'kind': control.I5_ORIGINAL17_KIND, 'executorSourceRevision': control.command(['git', '-C', str(self.repo), 'rev-parse', 'HEAD']).decode().strip(), 'recipe': self.recipe, 'source': self.request['source'], 'buildServiceAccount': self.request['serviceAccount']}

    def test_regional_post_endpoint_and_invalid_location(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *_): return False
            def read(self, *_): return b'{}'
        seen = []
        def fake_open(request, timeout):
            seen.append(request.full_url)
            return Response()
        with patch.object(control.urllib.request, 'urlopen', fake_open):
            control.post(b'{}', 'fixture-token', region='asia-south1')
            self.assertEqual(seen, ['https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds?projectId=veyviz-staging'])
            with self.assertRaisesRegex(ValueError, 'BRIDGE_POST_REGION_REFUSED'):
                control.post(b'{}', 'fixture-token', region='wrong-region')
            self.assertEqual(len(seen), 1)

    def test_actual_original_request_derives_and_validates(self):
        control.validate_i5_original17_request(self.request, self.admission, self.repo, control.command)

    def test_original_stale_nonce_is_refused(self):
        control.validate_i5_original17_request(self.request, self.admission, self.repo, control.command)
        old = json.loads(self.original)['substitutions']
        baseline = copy.deepcopy(self.baseline)
        baseline['reservationNonce'] = old['_I1_RESERVATION_NONCE']
        baseline['ledgerJobLeaseId'] = old['_I1_RESERVATION_NONCE']
        baseline['reservationUri'] = old['_I1_RESERVATION_URI']
        path = self.root / 'stale-baseline.json'
        raw = json.dumps(baseline).encode()
        path.write_bytes(raw)
        admission = copy.deepcopy(self.admission)
        admission['recipe']['baseline'] = {'path': str(path), 'sha256': control.digest(raw)}
        with self.assertRaisesRegex(ValueError, 'I5_ORIGINAL17_DERIVATION_REFUSED'):
            control.validate_i5_original17_request(self.request, admission, self.repo, control.command)

    def test_body_and_input_tamper_refused_from_valid_base(self):
        for kind in ('body', 'scope', 'assembler-source'):
            with self.subTest(kind=kind):
                control.validate_i5_original17_request(self.request, self.admission, self.repo, control.command)
                if kind == 'body':
                    bad = copy.deepcopy(self.request)
                    bad['steps'][8]['args'][1] += '\ntrue'
                    with self.assertRaisesRegex(ValueError, 'I5_ORIGINAL17_REQUEST_BODY_CHANGED'):
                        control.validate_i5_original17_request(bad, self.admission, self.repo, control.command)
                elif kind == 'assembler-source':
                    def changed_source(args):
                        self.assertEqual(args, ['git', '-C', str(self.repo), 'show', self.admission['executorSourceRevision'] + ':tools/deploy/i5-original17/assemble-original17-ledger.py'])
                        return b'changed verified assembler bytes'
                    with self.assertRaisesRegex(ValueError, '^I5_ORIGINAL17_ASSEMBLER_SOURCE_CHANGED$'):
                        control.validate_i5_original17_request(self.request, self.admission, self.repo, changed_source)
                else:
                    path = Path(self.recipe['scope']['path'])
                    raw = path.read_bytes()
                    path.write_bytes(raw + b' ')
                    try:
                        with self.assertRaisesRegex(ValueError, 'FRESH_TRIAL_ARTIFACT_BYTES_CHANGED'):
                            control.validate_i5_original17_request(self.request, self.admission, self.repo, control.command)
                    finally:
                        path.write_bytes(raw)


class I5Original17FreshClockTests(unittest.TestCase):
    """Source-only clock refresh tests; retained e176 inputs are read unchanged."""
    seal = BridgeControlTests.seal
    seal_proof = BridgeControlTests.seal_proof
    prepare_i5 = I5TwoPhaseCapsuleTests.prepare_i5

    def setUp(self):
        import shutil
        BridgeControlTests.setUp(self)
        self.prepare_i5('floor')
        source = Path(__file__).resolve().parent / 'i5-original17'
        shutil.copytree(source, self.repo / 'tools/deploy/i5-original17')
        self.tree = 'c' * 40
        self.admission['kind'] = control.I5_ORIGINAL17_KIND
        self.admission['region'] = 'asia-south1'
        def pin(name, raw):
            path = self.repo / name
            path.write_bytes(raw)
            return {'path': str(path), 'sha256': control.digest(raw)}
        raw_plan = Path(self.admission['capsulePlan']['path']).read_bytes()
        self.qualification_plan = pin('qualification-plan.fixture.json', raw_plan)
        plan = json.loads(raw_plan)
        baseline = {'baselineRevision': plan['baselineRevision'], 'valuesSha256': plan['baselineHashes']['values'], 'manifestSha256': plan['baselineHashes']['manifest'], 'hooksSha256': plan['baselineHashes']['hooks'], 'chartSha256': plan['baselineHashes']['chart']}
        original = Path(os.environ['I5_ORIGINAL17_REQUEST']).read_bytes()
        self.assertEqual(control.digest(original), '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3')
        self.admission['recipe'] = {'baseline':pin('baseline.fixture.json',json.dumps(baseline).encode()),'scope':pin('scope.fixture.json',json.dumps({'baselineRevision':plan['baselineRevision']}).encode()),'originalRequest':pin('original.fixture.json',original),'qualificationOutput':{'uri':'gs://veyviz-staging-release-evidence/fixture','generation':'1','sha256':'0'*64},'executorTree':self.tree,'qualificationPlan':self.qualification_plan}
        spec=importlib.util.spec_from_file_location('i5_clock_qualification',self.repo/'tools/deploy/i5-original17/qualification.py');self.qualified=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.qualified)
        proof_path=Path(self.admission['qualification']['proof']['path']);proof=json.loads(proof_path.read_bytes());proof.pop('planSha256');proof['kind']='i5-original17-source-qualification-v2';proof['stableQualificationPlanSha256']=self.qualified.stable_qualification_plan_sha256(raw_plan);raw=json.dumps(proof).encode();proof_path.write_bytes(raw);self.admission['qualification']['proof']['sha256']=control.digest(raw)

    def run_command(self,args):
        if args[0]=='git' and args[-2:]==['rev-parse','HEAD']:return (self.inputs['sourceRevision']+'\n').encode()
        if args[0]=='git' and args[-2:]==['rev-parse',self.inputs['sourceRevision']+'^{tree}']:return (self.tree+'\n').encode()
        if args[0]=='git' and args[-2]=='show':return (self.repo/args[-1].split(':',1)[1]).read_bytes()
        raise AssertionError('unexpected fixture command')

    def validate_current(self,admission=None,now=None):
        control.validate_i5_original17(self.inputs,admission or self.admission,self.repo,now or self.now,self.run_command)

    def replace_plan(self,admission,plan):
        raw=json.dumps(plan,sort_keys=True).encode();path=Path(admission['capsulePlan']['path']);path.write_bytes(raw);admission['capsulePlan']['sha256']=control.digest(raw)

    def test_deadline_only_refresh_keeps_qualification_and_request(self):
        self.validate_current();original=json.loads(Path(self.admission['capsulePlan']['path']).read_bytes());old_raw=Path(self.admission['capsulePlan']['path']).read_bytes();old_stable=self.qualified.stable_qualification_plan_sha256(old_raw);request_sha=self.inputs['sha256']
        changed=copy.deepcopy(self.admission);changed['completeNotAfter']='2026-11-03T09:00:22Z';refreshed=copy.deepcopy(original);refreshed['operationBudget']['hardDeadlineUtc']=changed['completeNotAfter'];self.replace_plan(changed,refreshed)
        self.assertNotEqual(control.digest(old_raw),changed['capsulePlan']['sha256']);self.assertEqual(old_stable,self.qualified.stable_qualification_plan_sha256(Path(changed['capsulePlan']['path']).read_bytes()));self.assertEqual(request_sha,self.inputs['sha256']);self.validate_current(changed)

    def test_stale_raw_pin_and_unmatched_deadline_refuse(self):
        self.validate_current();path=Path(self.admission['capsulePlan']['path']);original=path.read_bytes();path.write_bytes(original+b' ')
        with self.assertRaisesRegex(ValueError,'FRESH_TRIAL_ARTIFACT_BYTES_CHANGED'):self.validate_current()
        path.write_bytes(original);self.validate_current();changed=copy.deepcopy(self.admission);plan=json.loads(original);plan['operationBudget']['hardDeadlineUtc']='2026-11-03T09:00:22Z';self.replace_plan(changed,plan)
        with self.assertRaisesRegex(ValueError,'I5_CAPSULE_RECOVERY_BUDGET_CHANGED'):self.validate_current(changed)

    def test_nonclock_index_source_and_budget_changes_refuse(self):
        for mutate,reason in [(lambda p:p['indexes'][0].update(name='changed'),'I5_ORIGINAL17_NONCLOCK_PLAN_CHANGED'),(lambda p:p['source']['connectedRepository'].update(revision='d'*40),'I5_ORIGINAL17_NONCLOCK_PLAN_CHANGED'),(lambda p:p['operationBudget'].update(reserveSeconds=4469),'I5_QUALIFICATION_PLAN_BUDGET_CHANGED')]:
            with self.subTest(reason=reason):
                self.setUp();self.validate_current();changed=copy.deepcopy(self.admission);plan=json.loads(Path(changed['capsulePlan']['path']).read_bytes());mutate(plan);self.replace_plan(changed,plan)
                with self.assertRaisesRegex(ValueError,reason):self.validate_current(changed)

    def test_strict_start_remaining_and_expired_or_future_issued_refuse(self):
        self.validate_current()
        for updates,now,reason in [({'startNotAfter':'2026-11-03T07:45:46Z'},self.now,'I5_ORIGINAL17_RECOVERY_RESERVE_REQUIRED'),({'startNotAfter':'2026-11-03T07:45:45Z'},datetime.datetime(2026,11,3,7,45,38,tzinfo=datetime.timezone.utc),'I5_ORIGINAL17_RECOVERY_RESERVE_REQUIRED'),({},datetime.datetime(2026,11,3,7,40,tzinfo=datetime.timezone.utc),'I5_CAPSULE_FINITE_LEASE_REFUSED'),({'issuedAt':'2026-11-03T07:32:00Z'},self.now,'I5_CAPSULE_FINITE_LEASE_REFUSED')]:
            with self.subTest(reason=reason,updates=updates):
                changed=copy.deepcopy(self.admission);changed.update(updates)
                with self.assertRaisesRegex(ValueError,reason):self.validate_current(changed,now)

    def test_v2_submit_once_replay_and_invalid_cases_emit_measured_dispatch(self):
        # All Cloud SDK records and the sole provider POST are explicit source fixtures.
        import hashlib
        self.validate_current()
        folder=self.repo/'tools/deploy/i5-original17'
        def load(name,path):
            spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
        assembler=load('i5_dispatch_assembler',folder/'assemble-original17-ledger.py')
        original=Path(self.admission['recipe']['originalRequest']['path']).read_bytes();raw_request=json.loads(original);old_env=dict(x.split('=',1) for x in raw_request['steps'][2]['env'])
        plan=json.loads(Path(self.admission['capsulePlan']['path']).read_bytes());plan['baselineRevision']=259
        nonce='v2-dispatch-fixture-nonce-123456';overlay=json.dumps({'images':{'operations-ledger-service':{'digest':'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee'}}},separators=(',',':')).encode()
        baseline={'baselineRevision':259,'valuesSha256':plan['baselineHashes']['values'],'manifestSha256':plan['baselineHashes']['manifest'],'hooksSha256':plan['baselineHashes']['hooks'],'chartSha256':plan['baselineHashes']['chart'],'chartShapeSha256':'0'*64,'analyticsDigest':'sha256:'+'a'*64,'alertsDigest':'sha256:'+'b'*64,'webDigest':'sha256:'+'c'*64,'analyticsSource':'d'*40,'ledgerJobLeaseId':nonce,'reservationNonce':nonce,'reservationUri':'gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/'+nonce+'.json'}
        scope={'baselineRevision':259,'regularJobNoHooks':True,'pairOverlaySha256':control.digest(overlay),'ledgerAuthoritySha256':control.digest((folder/'ledger-index-authority.json').read_bytes()),'i5OwnerReadSha256':control.digest((folder/'i5-owner-read-floor.cjs').read_bytes()),'disableProofOverlaySha256':control.digest(base64.b64decode(old_env['DISABLE_PROOF_OVERLAY_B64']))}
        def repin(binding,raw):
            Path(binding['path']).write_bytes(raw);binding['sha256']=control.digest(raw)
        baseline_raw=json.dumps(baseline).encode();scope_raw=json.dumps(scope).encode();repin(self.admission['recipe']['baseline'],baseline_raw);repin(self.admission['recipe']['scope'],scope_raw)
        self.request=json.dumps(assembler.assemble(baseline,scope_raw,original),indent=2).encode()+b'\n';self.inputs['sha256']=control.digest(self.request);self.admission['cloudRequest']['sha256']=self.inputs['sha256'];plan['requestSha256']=self.inputs['sha256']
        raw_plan=json.dumps(plan,sort_keys=True).encode();repin(self.admission['capsulePlan'],raw_plan);repin(self.admission['recipe']['qualificationPlan'],raw_plan)
        build_id='11111111-2222-4333-8444-555555555555'
        proof_path=Path(self.admission['qualification']['proof']['path']);proof=json.loads(proof_path.read_bytes());proof['buildId']=build_id;proof['requestSha256']=self.inputs['sha256'];proof['stableQualificationPlanSha256']=self.qualified.stable_qualification_plan_sha256(raw_plan);remote=json.dumps(proof).encode();repin(self.admission['qualification']['proof'],remote)
        output={'uri':'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/'+build_id+'/results/proof.json','generation':'123456','sha256':control.digest(remote)};self.admission['recipe']['qualificationOutput']=output
        factory=load('i5_dispatch_factory',folder/'build-vertical-config.py');config=factory.build_qualification_request(self.admission,self.inputs)
        def resolved(value):
            if isinstance(value,str):
                value=value.replace('$$','\x00').replace('${BUILD_ID}',build_id).replace('$BUILD_ID',build_id).replace('${PROJECT_ID}','veyviz-staging').replace('$PROJECT_ID','veyviz-staging').replace('${_SOURCE_REVISION}',self.inputs['sourceRevision']).replace('$_SOURCE_REVISION',self.inputs['sourceRevision']);return value.replace('\x00','$')
            if isinstance(value,list):return [resolved(v) for v in value]
            if isinstance(value,dict):return {k:resolved(v) for k,v in value.items()}
            return value
        provider=resolved(copy.deepcopy(config));provider.update(id=build_id,projectId='veyviz-staging',status='SUCCESS',sourceProvenance={},startTime='2026-11-03T07:00:00.123Z',finishTime='2026-11-03T07:05:00.456Z',queueTtl='3600s');provider['options'].update(pool={},workerRelease='legacy',requestedVerifyOption='NOT_VERIFIED')
        for step in provider['steps']:step['status']='SUCCESS'
        provider_raw=json.dumps(provider).encode();repin(self.admission['qualification']['providerNative'],provider_raw)
        metadata={'storage_url':output['uri']+'#'+output['generation'],'generation':output['generation'],'creation_time':'2026-11-03T07:04:00+0000','size':len(remote)}
        self.validate_current();self.seal()
        def run(args):
            if args[0]=='git':return self.run_command(args)
            if args[1:3]==['auth','list']:return (self.inputs['caller']+'\n').encode()
            if args[1:3]==['builds','describe']:return provider_raw
            if args[1:4]==['storage','objects','describe']:return json.dumps(metadata).encode()
            if args[1:3]==['storage','cat']:
                if args[3]==self.inputs['uri']+'#'+self.inputs['generation']:return self.request
                if args[3]==output['uri']+'#'+output['generation']:return remote
            raise AssertionError('unexpected source-fixture command')
        calls=[]
        def send(raw,token,region='global'):
            calls.append({'body':raw,'region':region});return {'name':'operations/fixture','metadata':{'build':{'id':build_id,'status':'QUEUED'}}}
        def submit():
            with patch.dict(control.os.environ,{'CLOUDSDK_AUTH_ACCESS_TOKEN':'fixture-only'}):return control.submit(self.inputs,self.repo,run=run,send=send,now=lambda:self.now)
        invalid=0;invalid_calls=0
        valid_admission=copy.deepcopy(self.admission);self.admission['region']='global';self.seal()
        with self.assertRaisesRegex(ValueError,'I5_CAPSULE_TARGET_OR_REVIEW_REFUSED'):submit()
        invalid+=1;invalid_calls+=len(calls);self.assertEqual(calls,[]);self.admission=copy.deepcopy(valid_admission);self.seal()
        metadata['generation']='654321'
        with self.assertRaisesRegex(ValueError,'I5_QUALIFICATION_OUTPUT_GENERATION_CHANGED'):submit()
        invalid+=1;invalid_calls+=len(calls);self.assertEqual(calls,[]);metadata['generation']=output['generation']
        actual=self.request;self.request=b'changed'
        with self.assertRaisesRegex(ValueError,'BRIDGE_REQUEST_BYTES_CHANGED'):submit()
        invalid+=1;invalid_calls+=len(calls);self.assertEqual(calls,[]);self.request=actual
        result=submit();self.assertTrue(result['submitted']);self.assertEqual(len(calls),1);self.assertEqual(calls[0],{'body':actual,'region':'asia-south1'})
        with self.assertRaisesRegex(ValueError,'BRIDGE_PRIOR_SUBMISSION_REQUIRES_ROOT_RECONCILIATION'):submit()
        self.assertEqual(len(calls),1)
        receipt={'kind':'i5-original17-v2-dispatch-fixture','sourceFixture':True,'runtimeWrites':0,'validProviderCalls':len(calls),'invalidProviderCalls':invalid_calls,'invalidCases':invalid,'replayRejected':True,'region':'asia-south1'}
        output_path=Path('/workspace/results/v2-dispatch.json');output_path.parent.mkdir(parents=True,exist_ok=True);output_path.write_text(json.dumps(receipt)+'\n')


if os.environ.get('GATEWAY_NATIVE_FOCUSED_TESTS') == '1':
    class GatewayNativeDeploymentFocusedTests(unittest.TestCase):
        def test_actual_native_chart_render_and_generated_helper_tamper_matrix(self):
            import subprocess
            fixture = Path(os.environ['GATEWAY_NATIVE_FIXTURE_DIR'])
            source = Path(__file__).with_name('reports-image-update.cjs').read_bytes()
            generated = control.operator_runtime_module(source, True, control.GATEWAY_NATIVE_SOURCE)
            self.assertEqual(generated, control.gateway_native_runtime_module(source))
            with tempfile.TemporaryDirectory() as directory:
                helper = Path(directory) / 'runtime.cjs'
                helper.write_bytes(generated)
                script = r"""
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto');
const [helper,fixture,output,helm]=process.argv.slice(1),g=require(helper),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const load=(name,hash)=>{const raw=fs.readFileSync(path.join(fixture,name));assert.equal(sha(raw),hash,'GATEWAY_NATIVE_FIXTURE_SHA_CHANGED');return {raw,value:JSON.parse(raw)};};
const release=load('stored-release.projected.json','4f91b18750692edba2efcdd0ea2362bd262af21c98601e2fa5dd8c4a2a1b6067').value;
const native=load('image-build.provider.json','d5ef89f9ff0f4822e7ddace3135fd5764e8e6d8a6e4e729d4036fc2f4041a749');
const values=load('values.before.json','6a9d42b1f9f633586846f34fec458eb9427b89bff306019c46f5fe69916fa72b').value;
assert.equal(release.version,259);assert.equal(release.info.status,'deployed');
const from='sha256:b76e919bf1e4df91327f8b86576bff808a5650b9c58ebed799afc7bdf892698f',to='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a',retained='sha256:059050ec472b2bfc4f818702277aae1a54c62a76a0105ce5b30cadac67107e97',repo='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@';
assert.equal(values.images['api-gateway'].digest,from);
const names=['keycloak-prod-bootstrap','keycloak-prod-bootstrap-bhive-workspace','keycloak-prod-bootstrap-pukalakkatt-builders','keycloak-prod-bootstrap-sparemate'];
const slots=['api-gateway-alerts','api-gateway-core'].map(name=>({part:'manifest',kind:'Deployment',name,container:name,service:'api-gateway'})).concat(names.map(name=>({part:'hooks',kind:'Job',name,container:'keycloak-prod-bootstrap',service:'api-gateway'})));
const now=Date.parse('2026-11-03T12:00:00Z'),a={kind:'gateway-image-update-v1',baselineRevision:259,images:{'api-gateway':{fromDigest:from,toDigest:to,imageSourceRevision:'bad6295399254811a12ca16dd05593d8c3a9faea',qualifiedBuildId:native.value.id,qualifiedBuildSha256:sha(native.raw),qualifiedStepIds:['verify-release-provenance','buildx','api-gateway'],qualifiedImageServices:['api-gateway']}},slots,controllerUids:{'Deployment/api-gateway-core':'source-fixture-only'},baseline:Object.fromEntries(['valuesSha256','manifestSha256','hooksSha256','chartSha256'].map(k=>[k,'1'.repeat(64)])),lease:{owner:'Root',leaseId:'native-gateway-source-fixture',exclusive:true,issuedAt:'2026-11-03T12:00:00Z',expiresAt:'2026-11-03T13:20:00Z'},expiresAt:'2026-11-03T13:20:00Z',providerEffectsAuthorized:false,sendAuthorized:false};
g.operatorAdmission(a,now);g.operatorQualifiedBuild(native.raw,a,'api-gateway');
const chart=path.join(output,'native-chart');g.writeChart(release.chart,chart);
const render=(v,name)=>{const file=path.join(output,name+'.json');fs.writeFileSync(file,JSON.stringify(v));const docs=g.documents(cp.execFileSync(helm,['template','veyviz-staging',chart,'--namespace','veyviz-staging','--is-upgrade','--include-crds','--values',file],{encoding:'utf8',maxBuffer:64*1024*1024}));return {manifest:docs.filter(d=>!d.metadata?.annotations?.['helm.sh/hook']),hooks:docs.filter(d=>d.metadata?.annotations?.['helm.sh/hook'])};};
const before=render(values,'before'),after=render(g.operatorCandidate(values,a),'after'),copy=x=>JSON.parse(JSON.stringify(x));
g.operatorCompareParts(before,after,a);
for(const name of names){const old=before.hooks.find(x=>x.kind==='Job'&&x.metadata.name===name),next=after.hooks.find(x=>x.kind==='Job'&&x.metadata.name===name);assert(old&&next,'GATEWAY_NATIVE_RENDERED_HOOK_MISSING');assert.equal(old.spec.template.spec.containers[0].image,repo+retained);assert.deepEqual(old,next,'GATEWAY_NATIVE_RENDERED_HOOK_CHANGED');}
const cases=[];function refuses(name,edit,reason){const b=copy(before),n=copy(after),ad=copy(a);g.operatorCompareParts(b,n,ad);edit(b,n,ad);let error;try{g.operatorCompareParts(b,n,ad);}catch(e){error=e;}assert(error,'negative accepted:'+name);assert.equal(error.message.split('\n')[0],reason,name);cases.push({name,reason,passed:true});}
for(const name of names){const hook=x=>x.hooks.find(d=>d.kind==='Job'&&d.metadata.name===name);refuses(name+' after image',(b,n)=>hook(n).spec.template.spec.containers[0].image=repo+to,'GATEWAY_NATIVE_RETAINED_HOOK_IMAGE_CHANGED');refuses(name+' before image',(b,n)=>hook(b).spec.template.spec.containers[0].image=repo+to,'GATEWAY_NATIVE_RETAINED_HOOK_IMAGE_CHANGED');refuses(name+' symmetric image',(b,n)=>{hook(b).spec.template.spec.containers[0].image=repo+to;hook(n).spec.template.spec.containers[0].image=repo+to;},'GATEWAY_NATIVE_RETAINED_HOOK_IMAGE_CHANGED');refuses(name+' hook args',(b,n)=>hook(n).spec.template.spec.containers[0].args.push('unapproved'),'OPERATOR_FULL_HOOKS_CHANGED');}
for(const name of ['api-gateway-core','api-gateway-alerts']){refuses(name+' wrong selected image',(b,n)=>n.manifest.find(d=>d.kind==='Deployment'&&d.metadata.name===name).spec.template.spec.containers[0].image=repo+from,'GATEWAY_NATIVE_SELECTED_IMAGE_CHANGED');}
refuses('missing retained hook',(b,n)=>n.hooks=n.hooks.filter(d=>d.metadata.name!==names[0]),'OPERATOR_EXACT_SLOT_INVENTORY_CHANGED');
refuses('duplicate retained hook',(b,n)=>n.hooks.push(copy(n.hooks.find(d=>d.metadata.name===names[0]))),'OPERATOR_EXACT_SLOT_INVENTORY_CHANGED');
refuses('new same-repo slot',(b,n)=>{const d=copy(n.manifest.find(d=>d.kind==='Deployment'&&d.metadata.name==='api-gateway-core'));d.metadata.name='unapproved';n.manifest.push(d);},'OPERATOR_UNAPPROVED_IMAGE_SLOT');
refuses('wrong selected baseline descriptor',(b,n,ad)=>ad.images['api-gateway'].fromDigest=to,'GATEWAY_NATIVE_FROM_CHANGED');
refuses('wrong selected target descriptor',(b,n,ad)=>ad.images['api-gateway'].toDigest=from,'GATEWAY_NATIVE_TO_CHANGED');
refuses('unselected manifest change',(b,n)=>{const d=n.manifest.find(d=>d.kind==='Deployment'&&d.metadata.name==='web');d.metadata.labels.unapproved='yes';},'OPERATOR_FULL_MANIFEST_CHANGED');
const changed=JSON.parse(native.raw);changed.source.connectedRepository.revision='0'.repeat(40);const raw=Buffer.from(JSON.stringify(changed));const bad=copy(a);bad.images['api-gateway'].qualifiedBuildSha256=sha(raw);assert.throws(()=>g.operatorQualifiedBuild(raw,bad,'api-gateway'),/OPERATOR_QUALIFIED_REVISION_CHANGED/);
console.log(JSON.stringify({passed:true,sourceFixtureOnly:true,runtimeAcceptance:false,renderedFromActualRetainedNativeChart:true,selectedDeploymentImages:2,retainedHookImages:4,negativeCases:cases.length,cases}));
"""
                result = subprocess.run(['node', '-e', script, str(helper), str(fixture), directory, os.environ['GATEWAY_NATIVE_HELM']], capture_output=True, text=True, env={**os.environ, 'NODE_PATH':'/workspace/node_modules'})
                self.assertEqual(result.returncode, 0, 'GATEWAY_NATIVE_RENDER_MATRIX_FAILED: '+result.stderr[-2000:])
                proof = json.loads(result.stdout.strip().splitlines()[-1])
                self.assertTrue(proof['passed'])
                self.assertEqual(proof['negativeCases'], 24)
                self.assertFalse(proof['runtimeAcceptance'])
                destination = Path(os.environ['GATEWAY_NATIVE_RESULTS'])
                destination.mkdir(parents=True, exist_ok=True)
                (destination / 'native-render-matrix.json').write_text(json.dumps(proof)+'\n')

        def test_normal_prepare_then_validate_binds_identical_generated_helper(self):
            config = json.loads(Path(os.environ['GATEWAY_NATIVE_PREPARE_CONFIG']).read_bytes())
            self.assertIs(config.pop('sourceFixtureOnly'), True)
            self.assertTrue(config['gatewayOnly'])
            self.assertNotIn('gatewayStorageCustody', config)
            self.assertNotIn('sourceGeneration', config)
            self.assertNotIn('requestGeneration', config)
            spec = importlib.util.spec_from_file_location('native_gateway_prepare', Path(__file__).parent/'operator-label-image-update/prepare.py')
            prepare = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(prepare)
            with tempfile.TemporaryDirectory() as directory:
                output = Path(directory)
                prepare.main(config, output)
                admission = json.loads((output/'admission.source-generation-ROOT_REQUIRED.json').read_bytes())
                checks = json.loads(Path(admission['qualification']['proofPath']).read_bytes())
                control.validate_operator_image_only(admission, admission['qualification'], checks, Path(config['repo']))
                helper = output/'source/reports-image-update-runtime/reports-image-update.cjs'
                expected = control.operator_runtime_module((Path(config['repo'])/'tools/deploy/reports-image-update.cjs').read_bytes(), True, control.GATEWAY_NATIVE_SOURCE)
                self.assertEqual(helper.read_bytes(), expected)
                manifest_path = Path(admission['imageUpdate']['sourceManifest']['path'])
                manifest = json.loads(manifest_path.read_bytes())
                helper.write_bytes(expected+b'\n')
                row = next(x for x in manifest['controlFiles'] if x['path']=='reports-image-update-runtime/reports-image-update.cjs')
                row.update(sha256=control.digest(helper.read_bytes()),bytes=helper.stat().st_size)
                manifest_path.write_text(json.dumps(manifest))
                admission['imageUpdate']['sourceManifest']['sha256']=control.digest(manifest_path.read_bytes())
                with self.assertRaisesRegex(ValueError,'OPERATOR_IMAGE_MANDATORY_CONTROL_MEMBER_REQUIRED'):
                    control.validate_operator_image_only(admission, admission['qualification'], checks, Path(config['repo']))
                self.assertEqual(admission['source']['storageSource']['generation'],'ROOT_REQUIRED')
                self.assertEqual(admission['cloudRequest']['generation'],'ROOT_REQUIRED')
                destination = Path(os.environ['GATEWAY_NATIVE_RESULTS'])
                destination.mkdir(parents=True, exist_ok=True)
                (destination/'normal-prepare-proof.json').write_text(json.dumps({'passed':True,'sourceFixtureOnly':True,'runtimeAcceptance':False,'executorRevision':admission['executorSourceRevision'],'nativeSourceRevision':control.GATEWAY_NATIVE_SOURCE,'generatedHelperSha256':control.digest(expected),'actualNativeProviderSha256':admission['imageUpdate']['images']['api-gateway']['qualifiedBuildSha256'],'sourceGeneration':'ROOT_REQUIRED','requestGeneration':'ROOT_REQUIRED','helperTamperReason':'OPERATOR_IMAGE_MANDATORY_CONTROL_MEMBER_REQUIRED'})+'\n')


        def test_native_derivation_refuses_changed_source_fragment(self):
            raw = Path(__file__).with_name('reports-image-update.cjs').read_bytes()
            fragment = b"assert.equal(v.image,imageRepo(service)+'@'+operatorDigest(a,service,phase),'OPERATOR_SLOT_DIGEST_CHANGED');found.push(slot);v.image=imageRepo(service)+'@IMAGE_ONLY';"
            self.assertEqual(raw.count(fragment),1)
            with self.assertRaisesRegex(ValueError,'^GATEWAY_NATIVE_DERIVATION_SOURCE_CHANGED$'):
                control.gateway_native_runtime_module(raw.replace(fragment,b'changed fragment'))
            self.assertEqual(control.operator_runtime_module(raw,False,control.GATEWAY_NATIVE_SOURCE),raw)
