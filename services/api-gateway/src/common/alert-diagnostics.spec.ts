import { canViewAlertDiagnostics, redactAlertDiagnostics } from './alert-diagnostics';

describe('operator alert diagnostics authorization', () => {
  const event = { id: 'alert-1', type: 'ai_rule_restricted_presence', cameraId: 'camera-1',
    testReplay: true, payload: { title: 'TEST REPLAY — Restricted area',
      messageId: 'internal-message', sourceSystem: 'internal-producer',
      aiRule: { ruleId: 'rule-1', intent: 'restricted_zone', ruleName: 'Parking area',
        geometryId: 'geometry-1', criteriaHash: 'hash', thresholdType: 'ai_rule_restricted_presence',
        metrics: {occupancy:1}, thresholds: {presenceThreshold:1} } } };
  it('retains readable facts and replay while withholding diagnostic fields, including nested realtime data', () => {
    const result = redactAlertDiagnostics({ data: [event] }) as typeof event & {data: typeof event[]};
    expect(result.data[0].id).toBe('alert-1');
    expect(result.data[0].payload.title).toMatch(/^TEST REPLAY/);
    expect(result.data[0].payload.aiRule).toEqual({ruleName:'Parking area',
      thresholdType:'ai_rule_restricted_presence',metrics:{occupancy:1},thresholds:{presenceThreshold:1}});
    expect(result.data[0].payload).not.toHaveProperty('messageId');
    expect(event.payload.aiRule.ruleId).toBe('rule-1');
  });
  it('allows only an authenticated human admin in the same tenant', () => {
    const user = {tenantId:'tenant-a',roles:['admin'],principalType:'user'} as never;
    expect(canViewAlertDiagnostics(user,'tenant-a')).toBe(true);
    expect(redactAlertDiagnostics(event,canViewAlertDiagnostics(user,'tenant-a'))).toBe(event);
    expect(canViewAlertDiagnostics({...user as object,principalType:'client'} as never,'tenant-a')).toBe(false);
    expect(canViewAlertDiagnostics(user,'tenant-b')).toBe(false);
    expect(canViewAlertDiagnostics({tenantId:'tenant-a',roles:['viewer']} as never,'tenant-a')).toBe(false);
    expect(canViewAlertDiagnostics(undefined,'tenant-a')).toBe(false);
  });
});
