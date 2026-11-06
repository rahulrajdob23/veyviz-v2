"""Join the unchanged representative oracle to the separately pinned actual plan."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path

folder = Path('/workspace/results')
spec = importlib.util.spec_from_file_location('i5_actual_floor_plan', Path(__file__).with_name('qualification.py'))
qualification = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qualification)
require = qualification.require
plan_raw = Path('/workspace/inputs/actual-floor/qualification-plan.json').read_bytes()
require(hashlib.sha256(plan_raw).hexdigest() == os.environ['I5_ACTUAL_PLAN_SHA'], 'I5_ACTUAL_FLOOR_PLAN_BYTES_CHANGED')
plan = qualification.decoded(plan_raw)
require(plan['phase'] == 'floor' and plan['baselineRevision'] == 261 and
        plan['requestSha256'] == os.environ['I5_ACTUAL_REQUEST_SHA'], 'I5_ACTUAL_FLOOR_PLAN_CHANGED')
old_raw = (folder / 'proof.json').read_bytes()
old = qualification.decoded(old_raw)
require(old.get('kind') == 'i5-original17-source-qualification-v2' and
        old.get('allOriginalGuardsQualified') is True and old.get('runtimeWrites') == 0,
        'I5_ACTUAL_FLOOR_REPRESENTATIVE_ORACLE_REQUIRED')
representative_raw = (folder / 'representative259-binding.json').read_bytes()
representative = qualification.decoded(representative_raw)
require(representative.get('kind') == 'i5-retained-representative259-binding-v1' and
        representative.get('byteOriginal') is False and representative.get('runtimeComparison') is False,
        'I5_ACTUAL_FLOOR_REPRESENTATIVE_BINDING_REQUIRED')
validated = qualification.decoded((folder / 'actual-floor-validation.json').read_bytes())
require(validated == {'kind': 'i5-actual261-request-validation-v1', 'passed': True, 'caseCount': 5,
                     'realAssembler': True, 'realRequestValidator': True, 'fullSubmitInvoked': False,
                     'baselineRevision': 261, 'requestSha256': os.environ['I5_ACTUAL_REQUEST_SHA'],
                     'negativeRefusal': 'I5_ORIGINAL17_REQUEST_BODY_CHANGED', 'runtimeWrites': 0},
        'I5_ACTUAL_FLOOR_REQUEST_VALIDATION_REQUIRED')
require((folder / 'actual-floor.status').read_text().strip() == '0', 'I5_ACTUAL_FLOOR_STATUS_REQUIRED')
(folder / 'representative259-proof.json').write_bytes(old_raw)
qualified = dict(old)
qualified['requestSha256'] = os.environ['I5_ACTUAL_REQUEST_SHA']
qualified['stableQualificationPlanSha256'] = qualification.stable_qualification_plan_sha256(plan_raw)
qualified_raw = (json.dumps(qualified) + '\n').encode()
profile = {'kind': 'i5-original17-actual-floor-profile-v1', 'buildId': os.environ['BUILD_ID'],
         'phase': 'floor', 'baselineRevision': 261, 'runtimeWrites': 0,
         'requestSha256': os.environ['I5_ACTUAL_REQUEST_SHA'],
         'stableQualificationPlanSha256': qualification.stable_qualification_plan_sha256(plan_raw),
         'representative259ProofSha256': hashlib.sha256(old_raw).hexdigest(),
         'representative259BindingSha256': hashlib.sha256(representative_raw).hexdigest(),
         'representative259PlanSha256': os.environ['I5_REPRESENTATIVE_PLAN_SHA'],
         'representative259RequestSha256': os.environ['I5_REPRESENTATIVE_REQUEST_SHA'],
         'actualRequestValidatorCases': 5, 'allOriginalGuardsQualified': True,
         'qualifiedProofSha256': hashlib.sha256(qualified_raw).hexdigest(),
         'sourceFixtureOnly': True, 'runtimeAcceptance': False}
profile['carrierSource'] = plan['source']
profile['executorSourceRevision'] = os.environ['I5_EXECUTOR_REVISION']
profile['executorTree'] = os.environ['I5_EXECUTOR_TREE']
profile['actualInputSha256'] = {'baseline': os.environ['I5_ACTUAL_BASELINE_SHA'],
                               'scope': os.environ['I5_ACTUAL_SCOPE_SHA'],
                               'qualificationPlan': os.environ['I5_ACTUAL_PLAN_SHA']}
profile['actual261Capture'] = qualification.decoded((folder / 'actual261-binding.json').read_bytes())
(folder / 'proof.json').write_bytes(qualified_raw)
(folder / 'actual-floor-profile.json').write_text(json.dumps(profile) + '\n')
