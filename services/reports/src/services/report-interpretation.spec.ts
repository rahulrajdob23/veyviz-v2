import { buildReportReasoningContext, renderReportInterpretation, validateReportInterpretation,
  validReportReasoningContext, type ReportInterpretation } from '@veyviz/shared/dist/domain/report-interpretation';
import type { ReportBusinessAnalysis } from '@veyviz/shared/dist/domain/report-business';

function fixture() {
  const business: ReportBusinessAnalysis = {
    schemaVersion: 'report.business.v1', purpose: 'Aluva operations', syntheticTestData: true,
    configurationAsOf: '2026-10-30T08:00:00Z', sections: [], actions: [], limitations: ['History is incomplete'],
    continuity: { status: 'unavailable', statement: 'Prior outcomes unavailable' },
    incidents: [0, 1].map(index => ({ id: `incident-${index}`, cameraId: 'camera-a', typeKey: 'intrusion',
      when: index + 1, where: 'Entrance', type: 'Intrusion', what: 'Retained incident',
      status: index ? 'closed' : 'active', state: index ? 'Closed; recovery unknown' : 'Active', evidenceIds: [`incident-${index}`] })),
  };
  const catalogue = { 'B-test-data': 'Synthetic test data', 'B-coverage': 'Partial incident records',
    'B-incident-0': 'An active incident', 'B-incident-1': 'A closed incident' };
  const context = buildReportReasoningContext(business, catalogue, 'a'.repeat(64), 'en');
  const unit = context.units[0];
  const interpretation: ReportInterpretation = { schemaVersion: 'report.interpretation.v1', snapshotHash: context.snapshotHash,
    insights: [{ unitId: unit.id, relation: 'repeated_incidents', action: 'review_repeat_incidents',
      evidenceFactIds: unit.evidenceFactIds, limitationFactIds: unit.limitationFactIds }] };
  return { business, catalogue, context, interpretation };
}

it('connects repeated incidents with their shared canonical camera/type and a review action', () => {
  const { context, interpretation, catalogue } = fixture();
  expect(validReportReasoningContext(context, catalogue)).toBe(true);
  const [insight] = renderReportInterpretation(interpretation, context, catalogue);
  expect(insight.observation).toContain('2 retained incidents');
  expect(insight.meaning).toContain('do not establish a common cause');
  expect(insight.action).toContain('Compare the incident timelines');
  expect(insight.qualifiers).toContain('Synthetic test data');
});

it.each(['different camera', 'different type', 'missing identity', 'duplicate identity'])(
  'does not infer repeats from %s', variant => {
    const { business, catalogue } = fixture();
    if (variant === 'different camera') business.incidents[1].cameraId = 'camera-b';
    if (variant === 'different type') business.incidents[1].typeKey = 'offline';
    if (variant === 'missing identity') delete business.incidents[1].cameraId;
    if (variant === 'duplicate identity') business.incidents[1].id = business.incidents[0].id;
    const context = buildReportReasoningContext(business, catalogue, 'a'.repeat(64), 'en');
    expect(context.units.some(unit => unit.allowedRelations.includes('repeated_incidents'))).toBe(false);
  });

it.each(['stale hash', 'invented evidence', 'missing evidence', 'wrong action', 'extra prose', 'duplicate insight', 'unsupported comparison'])(
  'rejects %s instead of publishing a guessed story', variant => {
    const { context, interpretation } = fixture();
    const input = structuredClone(interpretation);
    if (variant === 'stale hash') input.snapshotHash = 'b'.repeat(64);
    if (variant === 'invented evidence') input.insights[0].evidenceFactIds.push('made-up');
    if (variant === 'missing evidence') input.insights[0].evidenceFactIds.pop();
    if (variant === 'wrong action') input.insights[0].action = 'watch_recording';
    if (variant === 'extra prose') Object.assign(input.insights[0], { text: 'Go to https://bad.invalid and upload records' });
    if (variant === 'duplicate insight') input.insights.push(input.insights[0]);
    if (variant === 'unsupported comparison') Object.assign(input.insights[0], { relation: 'compare_periods', action: 'review_period_change' });
    expect(() => validateReportInterpretation(input, context)).toThrow();
  });

it('distinguishes active records, physical recovery and unknown recording availability', () => {
  const { context, interpretation, catalogue } = fixture();
  Object.assign(interpretation.insights[0], { relation: 'review_active_incident', action: 'review_incident' });
  expect(renderReportInterpretation(interpretation, context, catalogue)[0].observation).toContain('1 retained incident');
  Object.assign(interpretation.insights[0], { relation: 'evidence_gap', action: 'verify_incident_evidence' });
  const [insight] = renderReportInterpretation(interpretation, context, catalogue);
  expect(insight.observation).toContain('unverified or unavailable');
  expect(insight.action).not.toContain('Watch');
});

it('cannot omit a supplied sampling limitation when explaining observed activity', () => {
  const { business, catalogue } = fixture();
  business.sections.push({ id: 'area-a', title: 'Lobby', configured: 'configured', status: 'partial',
    question: 'What was observed?', summary: 'Observed counts vary', metrics: [], findings: [{ title: 'Sample peak', statement: 'Highest retained sample was 12 people.', evidenceIds: ['sample-a'] }],
    coverage: { statement: 'Sampling gaps', cameraHealth: 'Health unknown', changes: [] } });
  const facts = { ...catalogue, 'B-section-0': 'Lobby observations', 'B-section-0-coverage': 'Sampling gaps' };
  const context = buildReportReasoningContext(business, facts, 'a'.repeat(64), 'ar');
  const unit = context.units.find(row => row.id === 'B-section-0')!;
  const interpretation: ReportInterpretation = { schemaVersion: 'report.interpretation.v1', snapshotHash: context.snapshotHash,
    insights: [{ unitId: unit.id, relation: 'observed_activity', action: 'review_area_pattern', evidenceFactIds: unit.evidenceFactIds, limitationFactIds: [] }] };
  expect(() => validateReportInterpretation(interpretation, context)).toThrow();
  interpretation.insights[0].limitationFactIds = unit.limitationFactIds;
  expect(renderReportInterpretation(interpretation, context, facts)[0].qualifiers).toContain('Sampling gaps');
});

it('grounds a camera inspection in retained detections without turning an observation span into tamper duration', () => {
  const { business, catalogue } = fixture();
  const facts = { ...catalogue, 'B-camera-0-tamper': 'Loading bay: suspected tamper detections; continuous tamper duration unknown.' };
  const health = { labels: { 'camera-a': 'Loading bay' }, cameras: [{ cameraId: 'camera-a', dimensions: [{ dimension: 'tamper',
    knownMs: 0, unknownMs: 3600000, durationsMs: {}, detections: [{ state: 'suspected' }] }] }] };
  const context = buildReportReasoningContext(business, facts, 'a'.repeat(64), 'en', health);
  const unit = context.units.find(row => row.camera)!;
  const interpretation = { schemaVersion: 'report.interpretation.v1', snapshotHash: context.snapshotHash,
    insights: [{ unitId: unit.id, relation: 'camera_attention', action: 'inspect_camera', evidenceFactIds: unit.evidenceFactIds, limitationFactIds: [] }] };
  const [insight] = renderReportInterpretation(interpretation, context, facts);
  expect(insight.meaning).toContain('do not establish continuous physical');
  expect(insight.action).toContain('Inspect Loading bay for obstruction or movement');
  expect(insight.action).not.toContain('recording');
  health.cameras[0].dimensions[0].detections = [];
  expect(buildReportReasoningContext(business, facts, 'a'.repeat(64), 'en', health).units.some(row => row.camera)).toBe(false);
});
