"""Build explicit execution dispositions while preserving the supplied package."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'execution'
if (HERE / 'PROGRAM_STATE.json').exists():
    raise SystemExit('Execution records already initialized. Update their actual results; do not reset progress or human verification.')

def write(name, value):
    (HERE/name).write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')

overrides = {
  1: ('INTERNAL_CANDIDATE_REVIEWED_PROVIDER_UNCONFIRMED', 'Exact-ledger canonical identity/content SHA-256 layout is documented in its README; review corrections exclude camera/boundary from identity and reject invalid Unicode. Cross-language supplier lock remains open.'),
  2: ('FULL_IDENTITY_REQUIRED', 'Both independent ledger reviews require tenant/publisher/generation/version/family/sourceEventId identity; camera and boundary belong to immutable content. Picture Review association remains R1B work.'),
  3: ('OWNER_INSPECTED_IMPLEMENTATION_PENDING', 'Existing Alerts owner was reconciled in edge source rows. The crossing core uses one immutable majority+journal insert; that does not establish Alerts/outbox atomicity.'),
  10: ('OWNER_INTENT_RETAINED', 'Form-based structured severity and Camera Offline migration retained in R1C; no threshold catalogue altered in R1A.'),
  11: ('CURRENT_POLICIES_INSPECTED_NEW_CLASS_POLICY_OPEN', 'See CURRENT_POLICIES.md. Existing TTL values and tenant policy strings are observations, not approval of retention/hold behavior for new exact facts.'),
  13: ('AUTHORITY_CHECK_IN_CORE_ADAPTER_PENDING', 'Core requires authenticated exact assignment and active generation. Current-authority refresh/distribution and source apply receipts remain unimplemented integration gates.'),
  15: ('INTERNAL_FACT_CANDIDATE_REVIEWED_SITE_SETUP_PENDING', 'Direct area counts, crossings and approved exterior balance stay distinct. Missing baseline/coverage is unavailable. Actual site-boundary approval is not supplied by arithmetic tests.'),
  16: ('ACTUAL_OWNER_OBSERVED_METADATA_REPAIR', 'Source and sanitized staging readback show Legal uses MongoDB/veyviz_legal. Correct stale metadata only; no provider migration, secret replacement or database rename.'),
  17: ('INTERNAL_ADDITIVE_CANDIDATE_REVIEWED_CONSUMERS_PENDING', 'operator.fact.v1 preserves existing wire V2. Available value is strict; unavailable requires null/reason and explicit nullable missing context. Peer review passed b6aa4580; outward readers are not migrated.'),
  18: ('OWNER_CONFIRMED_IMPLEMENTATION_PARTIAL', 'Site admin confirms IANA zone and boundary. Pure functions prove UTC half-open date ranges and DST; persisted policy, site UI and reader migration remain.'),
  19: ('LOCAL_CORRECTNESS_BEFORE_CAPACITY_ACCEPTANCE', 'No camera-count or latency SLO invented. Caller bounds and 1000-delivery fixture are test choices. Real local Mongo proof is distinct from staging performance.'),
  20: ('CONSERVATIVE_DEFAULT_RETAINED', 'Incomplete facts suppress unsupported narrative; no permissive report-writer activation.'),
  25: ('OWNER_CONFIRMED_UI_GATE_PENDING', 'No screen changed. Reference capture not obtained; no generated images/design approval/image-to-code invocation claimed. UI_BLOCKED_DESIGN until actual gate is completed.'),
  26: ('OWNER_AUTHORIZED_STAGING_WORK_WITH_FEATURE_GATES', 'User explicitly requested staged R1A and supplied credential-file path. Runtime/auth baseline checks ran; no deploy or provider mutation. Provider fixture and dry-run proof remain distinct gates.'),
  27: ('BOUNDED_ADDITIVE_SLICE_ONLY', 'No existing client was switched or retired. Keep no permanent stale V1 promise; retire only after paired consumer evidence and a concrete rollback window.'),
  28: ('CUTOVER_NOT_EXECUTED', 'Legacy reset remains because D02 day/counter reads and paired D04/D05/E07 migration are not implemented. No historical exact backfill is fabricated.'),
}
text = (ROOT/'controls/DECISION_DISPOSITION.md').read_text(encoding='utf-8')
decisions = []
for match in re.finditer(r'## (DEC-(\d+)) — (.*?)\n\*\*Disposition: (.*?)\.\*\*\n(.*?)(?=\n## DEC-|\Z)',text,re.S):
    code,number,title,original,body = match.groups()
    status,evidence = overrides.get(int(number), ('RETAINED_AFFECTED_FUTURE_ACTIVATION_GATE',
      'Original disposition remains binding; source reconciliation identifies actual implementation and missing source tests. This R1A slice does not resolve supplier responses or activate this later feature.'))
    decisions.append({'id':code,'title':title,'sourceDisposition':original,'executionDisposition':status,
      'evidence':[evidence,'controls/DECISION_DISPOSITION.md', 'execution/SOURCE_RECONCILIATION.json'],
      'providerConfirmed':False})
write('DECISIONS.json', {'sourceSha':'2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1','decisions':decisions})

bindings = [
 ('base','examples/base_alert.json','Existing Alerts ingest; future full source acceptance adapter','FIXTURE_ONLY_NOT_CURRENT_WIRE'),
 ('review','examples/picture_review.json','R1B/R1C full base-reference review adapter not implemented','FIXTURE_ONLY_NOT_CURRENT_WIRE'),
 ('measurement','sources/two_handoffs_original/fixtures/CROSSING_1000_DELIVERIES.json','services/analytics/src/operator-first/exact-crossing-ledger.spec.ts; explicit publisher/generation/time test adapter','INTERNAL_TEST_ADAPTER_NO_LIVE_INGEST'),
 ('health','packs/FIX-E07.md','Existing heartbeat model differs from future quality/complete-through envelope; API fixture lock missing','API_FIXTURE_GAP_EXPLICIT'),
 ('fact','examples/unavailable_fact.json; examples/available_zero.json; sources/two_handoffs_original/fixtures/SOURCE_EXAMPLES.json','libs/contracts/src/operator-facts.test.mjs explicitly maps source semantic examples into operator.fact.v1','ADDITIVE_CONTRACT_TEST_NO_READER_CUTOVER'),
 ('receipt','packs/FIX-E02.md; packs/FIX-E11.md','Internal exact-ledger receipt exists; provider evidence/local-delete receipt fixture not locked','PROVIDER_RECEIPT_FIXTURE_GAP_EXPLICIT'),
 ('track','examples/late_person_track.json','Existing Forensics reconciliation retained; no new track API in R1A','FIXTURE_ONLY_NOT_CURRENT_WIRE'),
]
write('FIXTURE_BINDINGS.json', {'note':'Pairing is traceability, not proof of an API or supplier agreement. All names/formats must be locked before their adapters activate.',
 'bindings':[dict(zip(['family','source','applicationBinding','status'],item)) for item in bindings]})
write('PROGRAM_STATE.json', {
 'programme':'Veyviz Operator-first','sourceSha':'2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1',
 'integrationBranch':'mtp/operator-first-integration','integrationWorktree':'E:/vw/integration/.worktrees/operator-first-integration',
 'p0':'CLOSED_OWNER_CONFIRMED','selfServicePayments':'HELD_OWNER_ORDER','featureAccess':'PLATFORM_OPERATOR_CONTROLLED',
 'currentRelease':'R1A','releaseStatus':'IN_PROGRESS_ACTIVATION_BLOCKED',
 'sourceReconciliation':'318_OF_318_MAPPED_WITH_EVIDENCE','completedApplicationPacks':[],
 'uiImages':'NOT_GENERATED','designApproval':'NOT_OBTAINED','changedScreens':[],
 'imageToCode':'SKILL_READ_ONLY_NO_IMPLEMENTATION_INVOCATION','manualTesting':'NOT_RUN','humanVerificationRecord':None,
 'deployment':'NOT_RUN','deployedImageSourceBefore':'aa1588014190618e5b75692c3d3f12c09afd0c84','helmRevisionBefore':30,
 'activationGates':[
  {'id':'SOURCE_PRESERVATION','status':'PASS','evidence':'371 manifest entries; original 146, programme 113, reference 20 checks'},
  {'id':'SOURCE_RECONCILIATION','status':'PASS','evidence':'318 source job/test rows; no requirement removed'},
  {'id':'FACT_AND_TIME_CONTRACT','status':'SOURCE_TESTED','evidence':'18 tests passed after integration; no consumer switched'},
  {'id':'DURABLE_EXACT_LEDGER','status':'IN_PROGRESS','evidence':'Internal unregistered core; review fixes and local Mongo proof in progress'},
  {'id':'DATA_AUTHORITY','status':'IN_PROGRESS','evidence':'Legal metadata correction only; new ledger registry/purge/hold policy and full startup drift still open'},
  {'id':'SITE_POLICY_AND_PAIRED_READERS','status':'NOT_IMPLEMENTED','evidence':'FIX-D02 with D04/D05/E07; reset not retired'},
  {'id':'PROVIDER_AND_CAPACITY','status':'NOT_VERIFIED','evidence':'Current producer stable IDs/replay/restart and measured agreed operating limits absent'},
  {'id':'NOTIFICATION_FIXTURE_ISOLATION','status':'NOT_VERIFIED','evidence':'No real alert fixture sent'},
  {'id':'LOCAL_COMPOSE','status':'BLOCKED','evidence':'release:docker:verify failed missing .env.local.vm; Docker engine unavailable'},
  {'id':'STAGING_AUTH_MATRIX','status':'PARTIAL','evidence':'auth-entry 9 pass; matrix 2 pass, viewer credential precondition failed'},
  {'id':'DESIGN_AND_UI','status':'UI_BLOCKED_DESIGN','evidence':'No actual reference capture, generated design, approval or changed screen'},
  {'id':'CANONICAL_DEPLOY','status':'NOT_RUN','evidence':'No image built or rollout performed'},
  {'id':'HUMAN_UI','status':'NOT_RUN','evidence':'Person must complete HUMAN_UI_VERIFICATION.md after eligible deployment'}
 ]})
print('Recorded 28 dispositions, seven fixture bindings and explicit activation gates.')
