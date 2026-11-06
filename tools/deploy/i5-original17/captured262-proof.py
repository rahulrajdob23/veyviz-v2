"""Join the complete262 request proof to the unchanged original259 oracle."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path


def load(name, path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module


HERE=Path(__file__).parent
QUALIFICATION=load('complete262_stable_plan',HERE/'qualification.py')
PROFILE=load('complete262_proof_profile',HERE/'captured262.py')
require=QUALIFICATION.require
folder=Path('/workspace/results')
plan_raw=Path('/workspace/inputs/complete262/qualification-plan.json').read_bytes()
require(hashlib.sha256(plan_raw).hexdigest()==os.environ['I5_ACTUAL_PLAN_SHA'],
        'I5_CAPTURED262_PLAN_BYTES_CHANGED')
image_binding=None
if os.environ.get('I5_SELECTED_MODE')=='qualified_successor':
    require((folder/'successor-image-proof.status').read_text().strip()=='0','I5_CAPTURED262_SUCCESSOR_UNVERIFIED')
    image_binding=QUALIFICATION.decoded((folder/'successor-image-binding.json').read_bytes())
    require(PROFILE.CAPTURE.canonical_sha(image_binding)==QUALIFICATION.I5_SELECTED_IMAGE_BINDING_SHA256,'I5_CAPTURED262_SUCCESSOR_BINDING_CHANGED')
else:require(not os.environ.get('I5_SELECTED_MODE'),'I5_CAPTURED262_SUCCESSOR_MODE_REFUSED')
plan=QUALIFICATION.decoded(plan_raw);PROFILE.validate_plan_shape(plan,image_binding)
require(plan['requestSha256']==os.environ['I5_ACTUAL_REQUEST_SHA'],'I5_CAPTURED262_REQUEST_CHANGED')
old_raw=(folder/'proof.json').read_bytes();old=QUALIFICATION.decoded(old_raw)
require(old.get('kind')=='i5-original17-source-qualification-v2' and
        old.get('allOriginalGuardsQualified') is True and old.get('runtimeWrites')==0 and
        old.get('requestSha256')==os.environ['I5_REPRESENTATIVE_REQUEST_SHA'],
        'I5_CAPTURED262_REPRESENTATIVE_ORACLE_REQUIRED')
require((folder/'complete262.status').read_text().strip()=='0' and
        (folder/'complete262-private-cleanup.status').read_text().strip()=='0',
        'I5_CAPTURED262_STATUS_REQUIRED')
summary=QUALIFICATION.decoded((folder/'complete262-summary.json').read_bytes())
require(summary=={'kind':'i5-complete262-source-fixture-summary-v1','passed':True,'testsRun':11,
                  'expectedTests':11,'skipped':0,'failedCaseIds':[],
                  'sourceFixtureOnly':True,'runtimeAcceptance':False},
        'I5_CAPTURED262_ELEVEN_CASES_REQUIRED')
step2_raw=(folder/'complete262-step2-validation.json').read_bytes()
identity_raw=(folder/'complete262-step2-identity-validation.json').read_bytes()
script_sha=hashlib.sha256((HERE/'original17-step2-ledger.mjs').read_bytes()).hexdigest()
require(QUALIFICATION.decoded(step2_raw)=={'kind':'i5-complete262-actual-step2-validation-v1',
        'scriptSha256':script_sha,'genuineBaselinePositive':True,'wrongGatewaySpecificallyRefused':True,
        'fullChartScopeAndIndexChecksExecuted':True,'privateFixturesRemoved':True,
        'runtimeWrites':0,'sourceFixtureOnly':True},'I5_CAPTURED262_ACTUAL_STEP2_PROOF_REQUIRED')
require(QUALIFICATION.decoded(identity_raw)=={'kind':'i5-complete262-step2-identity-validation-v1',
        'scriptSha256':script_sha,'variants':2,'validBaselineBeforeEach':True,
        'missingAndAlteredIdentityRefused':True,'expectedRefusal':'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED',
        'privateFixturesRemoved':True,'runtimeWrites':0,'sourceFixtureOnly':True},
        'I5_CAPTURED262_STEP2_IDENTITY_PROOF_REQUIRED')
phase_proof_hashes={}
for phase in ('drain','active'):
    raw=(folder/('complete262-'+phase+'-gateway-validation.json')).read_bytes()
    require(QUALIFICATION.decoded(raw)=={'kind':'i5-successor-gateway-structural-validation-v1',
        'phase':phase,'passed':True,'scriptSha256':script_sha,
        'assemblerSha256':hashlib.sha256((HERE/'assemble-original17-ledger.py').read_bytes()).hexdigest(),
        'specificNegatives':4,'validBaselineBeforeEach':True,'fullStep2Executed':True,
        'privateFixturesRemoved':True,'sourceFixtureOnly':True,'runtimeAcceptance':False,'runtimeWrites':0},
        'I5_CAPTURED262_STRUCTURAL_PHASE_STEP2_REQUIRED')
    phase_proof_hashes[phase]=hashlib.sha256(raw).hexdigest()
phase_summary_raw=(folder/'complete262-phase-source-summary.json').read_bytes()
phase_summary=QUALIFICATION.decoded(phase_summary_raw)
require(set(phase_summary)=={'kind','nodeCases','controllerCases','passed','skipped','sourceFixtureOnly','runtimeAcceptance'} and
        phase_summary['kind']=='i5-successor-gateway-source-summary-v1' and type(phase_summary['nodeCases']) is int and
        phase_summary['nodeCases']>=12 and phase_summary['controllerCases']==5 and phase_summary['passed'] is True and
        phase_summary['skipped']==0 and phase_summary['sourceFixtureOnly'] is True and phase_summary['runtimeAcceptance'] is False,
        'I5_CAPTURED262_STRUCTURAL_PHASE_SOURCE_REQUIRED')
binding_raw=(folder/'complete262-binding.json').read_bytes();binding=QUALIFICATION.decoded(binding_raw)
require(binding.get('kind')=='i5-authentic-complete262-fixture-binding-v1' and
        binding.get('baselineRevision')==262 and binding.get('privateMembersChecked')==9 and
        binding.get('nativeKindsChecked')==8 and binding.get('protectedKindsChecked')==12 and
        binding.get('canonicalNativeYamlDerivation') is True and
        binding.get('capturedHelmMetadataUnmodified') is True and
        binding.get('sourceFixtureOnly') is True and binding.get('runtimeAcceptance') is False and
        binding.get('baselineSha256')==os.environ['I5_ACTUAL_BASELINE_SHA'] and
        binding.get('scopeSha256')==os.environ['I5_ACTUAL_SCOPE_SHA'] and
        binding.get('capture')==plan['provenance']['capture'] and
        binding.get('gateway')==plan['provenance']['gateway'],
        'I5_CAPTURED262_VALIDATED_INPUT_BINDING_REQUIRED')
representative_raw=(folder/'representative259-binding.json').read_bytes()
representative=QUALIFICATION.decoded(representative_raw)
require(representative.get('kind')=='i5-retained-representative259-binding-v1' and
        representative.get('byteOriginal') is False and representative.get('runtimeComparison') is False,
        'I5_CAPTURED262_REPRESENTATIVE_BINDING_REQUIRED')
qualified=dict(old)
qualified['requestSha256']=os.environ['I5_ACTUAL_REQUEST_SHA']
qualified['stableQualificationPlanSha256']=QUALIFICATION.stable_qualification_plan_sha256(plan_raw,image_binding)
qualified_raw=(json.dumps(qualified)+'\n').encode()
profile={'kind':'i5-original17-complete262-floor-profile-v1','buildId':os.environ['BUILD_ID'],
         'phase':'floor','baselineRevision':262,'sourceFixtureOnly':True,'runtimeAcceptance':False,
         'executorSourceRevision':os.environ['I5_EXECUTOR_REVISION'],'executorTree':os.environ['I5_EXECUTOR_TREE'],
         'carrierSource':plan['source'],'actualRequestValidatorCases':9,'allOriginalGuardsQualified':True,
         'requestSha256':os.environ['I5_ACTUAL_REQUEST_SHA'],
         'stableQualificationPlanSha256':qualified['stableQualificationPlanSha256'],
         'representative259ProofSha256':hashlib.sha256(old_raw).hexdigest(),
         'representative259BindingSha256':hashlib.sha256(representative_raw).hexdigest(),
         'representative259PlanSha256':os.environ['I5_REPRESENTATIVE_PLAN_SHA'],
         'representative259RequestSha256':os.environ['I5_REPRESENTATIVE_REQUEST_SHA'],
         'complete262BindingSha256':hashlib.sha256(binding_raw).hexdigest(),
         'actualStep2ProofSha256':hashlib.sha256(step2_raw).hexdigest(),
         'actualStep2IdentityProofSha256':hashlib.sha256(identity_raw).hexdigest(),
         'actualStep2Executed':True,'structuralSuccessorCases':2,
         'structuralSuccessorStep2ProofSha256':phase_proof_hashes,
         'structuralPhaseSourceSummarySha256':hashlib.sha256(phase_summary_raw).hexdigest(),
         'qualifiedProofSha256':hashlib.sha256(qualified_raw).hexdigest(),'runtimeWrites':0,
         'actualInputSha256':{'baseline':os.environ['I5_ACTUAL_BASELINE_SHA'],
                              'scope':os.environ['I5_ACTUAL_SCOPE_SHA'],
                              'qualificationPlan':os.environ['I5_ACTUAL_PLAN_SHA']}}
(folder/'representative259-proof.json').write_bytes(old_raw)
(folder/'proof.json').write_bytes(qualified_raw)
(folder/'complete262-floor-profile.json').write_text(json.dumps(profile)+'\n')
