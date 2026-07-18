import {
  buildLprAnalyticsSummaryFact,
  LPR_ANALYTICS_SUMMARY_FACT_TYPE,
} from './lpr-analytics-summary-facts';

describe('LPR Analytics summary fact contract', () => {
  it('builds a deterministic tenant-scoped versioned fact owned by LPR', () => {
    const input = {
      tenantId: 'tenant-a',
      command: 'lpr.recognitions.ingest',
      aggregateType: 'lpr.recognition',
      aggregateId: 'recognition-1',
      causationEventId: 'request-event-1',
      occurredAt: new Date('2026-07-11T00:00:00.000Z'),
      summary: { materialized: true, visitSessionUpserted: 1 },
    };

    const first = buildLprAnalyticsSummaryFact(input);
    const retry = buildLprAnalyticsSummaryFact(input);

    expect(first).toEqual(retry);
    expect(first).toMatchObject({
      factType: LPR_ANALYTICS_SUMMARY_FACT_TYPE,
      schemaVersion: 1,
      tenantId: 'tenant-a',
      sourceService: 'lpr-service',
      consumerService: 'analytics-service',
      occurredAt: '2026-07-11T00:00:00.000Z',
      causationEventId: 'request-event-1',
      aggregate: { type: 'lpr.recognition', id: 'recognition-1' },
      summary: {
        command: 'lpr.recognitions.ingest',
        materialized: true,
        visitSessionUpserted: 1,
      },
    });
    expect(first.idempotencyKey).toContain('tenant-a:request-event-1');
    expect(first.factId).toHaveLength(64);
  });

  it('fails closed when authority identity is incomplete', () => {
    expect(() =>
      buildLprAnalyticsSummaryFact({
        tenantId: '',
        command: 'lpr.recognitions.ingest',
        aggregateType: 'lpr.recognition',
        aggregateId: 'recognition-1',
        causationEventId: 'request-event-1',
        summary: {},
      }),
    ).toThrow('tenantId is required');
  });
});
