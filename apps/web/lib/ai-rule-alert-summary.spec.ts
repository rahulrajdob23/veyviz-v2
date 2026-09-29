import {
  buildAiRuleAlertProvenance,
  formatAiRuleAlertSummary,
  resolveReadableAlertSummary,
} from './ai-rule-alert-summary';

describe('resolveReadableAlertSummary', () => {
  it('chooses the first human-readable summary and skips metadata payloads', () => {
    expect(
      resolveReadableAlertSummary(
        '{"sourceSystem":"veyviz"}',
        '["metadata"]',
        '  Person seen in the restricted area.  ',
        'later summary',
      ),
    ).toBe('Person seen in the restricted area.');
    expect(resolveReadableAlertSummary('{"sourceSystem":"veyviz"}', 'snapshot')).toBeUndefined();
  });
});

describe('formatAiRuleAlertSummary', () => {
  it('formats queue rule measurements with threshold and criteria context', () => {
    expect(
      formatAiRuleAlertSummary({
        aiRule: {
          intent: 'queue_zone',
          ruleId: 'rule_queue_1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          metrics: { queueDepth: 12, occupancy: 18, subjectCount: 12 },
          thresholds: { queueDepthThreshold: 10, crowdThreshold: 25 },
        },
      }),
    ).toBe(
      'Queue zone rule_queue_1 - queue depth 12, occupancy 18, subjects 12, threshold 10, crowd threshold 25, criteria bbbbbbbb',
    );
  });

  it('formats dwell and restricted measurements without leaking unrelated payload fields', () => {
    expect(
      formatAiRuleAlertSummary({
        aiRule: {
          intent: 'dwell_zone',
          ruleId: 'rule_dwell_1',
          criteriaRevisionId: 'crit-dwell-1',
          metrics: { dwellSeconds: 75, subjectCount: 3 },
          thresholds: { dwellThresholdSeconds: 60 },
          callbackUrl: 'https://attacker.example/callback',
        },
      }),
    ).toBe('Dwell zone rule_dwell_1 - dwell 75s, subjects 3, threshold 60s, revision crit-dwell-1');

    expect(
      formatAiRuleAlertSummary({
        aiRule: {
          intent: 'restricted_zone',
          ruleId: 'rule_restricted_1',
          metrics: { occupancy: 2, dwellSeconds: 45 },
          thresholds: { presenceThreshold: 1, dwellThresholdSeconds: 30 },
        },
      }),
    ).toBe(
      'Restricted zone rule_restricted_1 - occupancy 2, dwell 45s, presence threshold 1, threshold 30s',
    );
  });

  it('keeps safe event-envelope details available under technical details', () => {
    expect(
      buildAiRuleAlertProvenance({
        sourceSystem: 'veyviz-n100-product-alerts',
        messageContract: 'veyviz-alert-message.v1',
        messageId: 'alert-message-6426c9d6',
        lifecycleStage: 'started',
        title: 'REPLAY - Person seen',
      }),
    ).toEqual([
      { label: 'Source system', value: 'veyviz-n100-product-alerts' },
      { label: 'Message contract', value: 'veyviz-alert-message.v1' },
      { label: 'Message ID', value: 'alert-message-6426c9d6' },
      { label: 'Lifecycle', value: 'started' },
      { label: 'Payload title', value: 'REPLAY - Person seen' },
    ]);
  });

  it('builds structured queue-rule provenance without inventing ruleIntent', () => {
    const provenance = buildAiRuleAlertProvenance({
      aiRule: {
        intent: 'queue_zone',
        ruleId: 'rule_queue_1',
        ruleName: 'Lobby queue breach',
        geometryId: 'cal_poly_queue_1',
        calibrationVersion: 12,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        criteriaSummary: 'queueDepth >= 10',
        metrics: { queueDepth: 12, occupancy: 18, subjectCount: 12 },
      },
      ruleIntent: 'do-not-use',
    });

    expect(provenance).toEqual([
      { label: 'Rule', value: 'Lobby queue breach (rule_queue_1)' },
      { label: 'Intent', value: 'queue_zone' },
      { label: 'Geometry', value: 'cal_poly_queue_1' },
      { label: 'Calibration', value: 'v12' },
      {
        label: 'Criteria',
        value:
          'queueDepth >= 10 (sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb)',
      },
      { label: 'Queue depth', value: '12' },
      { label: 'Occupancy', value: '18' },
      { label: 'Subjects', value: '12' },
    ]);
    expect(JSON.stringify(provenance)).not.toContain('ruleIntent');
  });
});
