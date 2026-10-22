import {
  buildIncidentIdentity,
  incidentSeverityRank,
  readableAlertSummary,
} from './incident-grouping';

const base = {
  tenantId: 'Tenant-A',
  siteId: 'Site-A',
  cameraId: 'Camera-A',
  type: 'ai_rule_restricted_presence',
};

describe('incident grouping identity', () => {
  it('uses the first available stable rule, version, zone, and subject identifiers', () => {
    const identity = buildIncidentIdentity({
      ...base,
      payload: {
        ruleId: 'fallback-rule',
        ruleVersion: 'fallback-version',
        zoneId: 'fallback-zone',
        subjectId: 'fallback-subject',
        aiRule: {
          ruleId: 'configured-rule',
          revision: 'revision-4',
          zoneId: 'configured-zone',
          trackId: 'track-9',
        },
      },
    });

    expect(identity).toMatchObject({
      ruleId: 'configured-rule',
      ruleVersion: 'revision-4',
      zoneId: 'configured-zone',
      subjectId: 'track-9',
    });
  });

  it('does not merge an unknown subject with a stable subject or another track', () => {
    const unidentified = buildIncidentIdentity(base);
    const track9 = buildIncidentIdentity({
      ...base,
      payload: { trackId: 'track-9' },
    });
    const track10 = buildIncidentIdentity({
      ...base,
      payload: { trackId: 'track-10' },
    });

    expect(unidentified.activeMatchKey).not.toBe(track9.activeMatchKey);
    expect(track9.activeMatchKey).not.toBe(track10.activeMatchKey);
  });

  it('uses a readable title inside a JSON message without exposing the JSON wrapper', () => {
    const title = readableAlertSummary(
      {
        message:
          '{"sourceSystem":"edge","lifecycleStage":"started","title":"Restricted zone presence at rear gate"}',
      },
      base.type,
    );

    expect(title).toBe('Restricted zone presence at rear gate');
    expect(title).not.toContain('sourceSystem');
  });

  it('ranks severity so incident severity can only rise', () => {
    expect(incidentSeverityRank('low')).toBeLessThan(
      incidentSeverityRank('medium'),
    );
    expect(incidentSeverityRank('medium')).toBeLessThan(
      incidentSeverityRank('high'),
    );
    expect(incidentSeverityRank('high')).toBeLessThan(
      incidentSeverityRank('critical'),
    );
  });

  it('uses the shared catalog without inventing a summary from an unknown type key', () => {
    expect(readableAlertSummary({}, 'lpr_visit_escalated')).toBe('Vehicle visit escalated');
    expect(readableAlertSummary({}, 'vendor_opaque_event_v9')).toBe('Alert type unavailable');
    expect(readableAlertSummary({}, base.type, '  Rear-gate presence  ')).toBe('  Rear-gate presence  ');
    expect(readableAlertSummary({}, 'vendor_opaque_event_v9', 'vendor_opaque_event_v9')).toBe('vendor_opaque_event_v9');
    expect(readableAlertSummary({ title: 'TEST REPLAY — configured incident title' }, 'vendor_opaque_event_v9'))
      .toBe('TEST REPLAY — configured incident title');
  });
});
