import {
  OperationsLedgerAlertTriageListPayloadSchema,
  OperationsLedgerReportDataPayloadSchema,
} from '@veyviz/contracts';
import {
  OperationsLedgerAlertTriageQuerySchema,
  OperationsLedgerReportBodySchema,
  OperationsLedgerReportDataQuerySchema,
  OperationsLedgerScopeQuerySchema,
  OperationsLedgerReviewBodySchema,
  OperationsLedgerReviewV2BodySchema,
  OperationsLedgerDecisionV2BodySchema,
  OperationsLedgerTaskActionBodySchema,
  OperationsLedgerIncidentTaskContextBodySchema,
  OperationsLedgerIncidentTaskContextResultSchema,
} from './operations-ledger.schemas';

const window = { from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z' };

describe('Alerts triage Gateway boundary schemas', () => {
  it('accepts only scoped incident context commands and safe owner results', () => {
    const command = { incidentId: 'incident-a', commandId: 'command-a' };
    expect(OperationsLedgerIncidentTaskContextBodySchema.parse(command)).toEqual(command);
    for (const field of ['tenantId', 'actorId', 'actorRole', 'allowedCameraIds', 'opening', 'workflowId', 'staffId'])
      expect(OperationsLedgerIncidentTaskContextBodySchema.safeParse({ ...command, [field]: 'forged' }).success).toBe(false);
    for (const result of [{ available: false }, { available: false, reason: 'configuration_required' }, { available: true, eventId: 'event-a' }])
      expect(OperationsLedgerIncidentTaskContextResultSchema.parse(result)).toEqual(result);
    for (const result of [{ available: false, reason: 'private' }, { available: false, staffId: 'private' },
      { available: false, incidentId: 'private' }, { available: true, eventId: 'event-a', tenantId: 'private' }])
      expect(OperationsLedgerIncidentTaskContextResultSchema.safeParse(result).success).toBe(false);
  });
  it('preserves old review bodies while requiring complete bounded identity for versioned commands', () => {
    expect(OperationsLedgerReviewBodySchema.parse({ status: 'reviewing' })).toEqual({ status: 'reviewing' });
    const valid = { status: 'reviewing', commandId: 'command-a', expectedVersion: 0 };
    expect(OperationsLedgerReviewV2BodySchema.safeParse(valid).success).toBe(true);
    expect(OperationsLedgerDecisionV2BodySchema.safeParse({ decision: 'resolved', commandId: 'command-a', expectedVersion: 0 }).success).toBe(true);
    for (const change of [{ commandId: undefined }, { expectedVersion: undefined }, { commandId: '' },
      { commandId: 'x'.repeat(201) }, { expectedVersion: -1 }, { expectedVersion: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(OperationsLedgerReviewV2BodySchema.safeParse({ ...valid, ...change }).success).toBe(false);
      if (change.commandId === undefined || change.expectedVersion === undefined)
        expect(OperationsLedgerReviewBodySchema.safeParse({ ...valid, ...change }).success).toBe(false);
    }
    for (const field of ['actorId', 'actorRole', 'tenantId', 'allowedCameraIds'])
      expect(OperationsLedgerReviewV2BodySchema.safeParse({ ...valid, [field]: 'forged' }).success).toBe(false);
  });
  it('bounds task action/evidence vocabulary before the domain verifies evidence ownership', () => {
    const action = { action: 'verify', commandId: 'command-a', expectedVersion: 2, evidenceRefs: { recordingId: 'recording-a' } };
    expect(OperationsLedgerTaskActionBodySchema.safeParse(action).success).toBe(true);
    expect(OperationsLedgerTaskActionBodySchema.safeParse({ ...action, evidenceRefs: { url: 'foreign' } }).success).toBe(false);
    expect(OperationsLedgerTaskActionBodySchema.safeParse({ ...action, action: 'delivered' }).success).toBe(false);
    expect(OperationsLedgerTaskActionBodySchema.safeParse({ ...action, actorId: 'forged' }).success).toBe(false);
  });
  it('requires an incident and bounds the read page while rejecting injected camera scope', () => {
    expect(OperationsLedgerAlertTriageQuerySchema.parse({ incidentId: 'incident-a', limit: '200' })).toEqual({ incidentId: 'incident-a', limit: 200 });
    expect(OperationsLedgerAlertTriageQuerySchema.safeParse({}).success).toBe(false);
    expect(OperationsLedgerAlertTriageQuerySchema.safeParse({ incidentId: 'incident-a', limit: 201 }).success).toBe(false);
    expect(OperationsLedgerAlertTriageQuerySchema.safeParse({ incidentId: 'incident-a', allowedCameraIds: ['foreign'] }).success).toBe(false);
  });

  it('requires explicit authenticated camera scope and Ledger read permission on the internal reader', () => {
    const payload = { tenantId: 'tenant-a', internalToken: 'test-token', incidentId: 'incident-a', permissionId: 'operations.ledger.read', allowedCameraIds: [] };
    expect(OperationsLedgerAlertTriageListPayloadSchema.safeParse(payload).success).toBe(true);
    expect(OperationsLedgerAlertTriageListPayloadSchema.safeParse({ ...payload, allowedCameraIds: undefined }).success).toBe(false);
    expect(OperationsLedgerAlertTriageListPayloadSchema.safeParse({ ...payload, permissionId: 'alerts.alerts.read' }).success).toBe(false);
  });

  it('adds report queries without widening other scope DTOs', () => {
    expect(OperationsLedgerReportDataQuerySchema.parse({ section: 'alerts_triage', ...window, limit: '20' })).toEqual({ section: 'alerts_triage', ...window, limit: 20 });
    expect(OperationsLedgerScopeQuerySchema.parse({ section: 'alerts_triage', ...window })).toEqual({});
    expect(OperationsLedgerReportDataQuerySchema.safeParse({ section: 'alerts_triage' }).success).toBe(false);
    expect(OperationsLedgerReportDataQuerySchema.safeParse({ section: 'alerts_triage', ...window, areaId: 'area-a' }).success).toBe(false);
    expect(OperationsLedgerReportDataQuerySchema.safeParse({ section: 'alerts_triage', from: window.to, to: window.from }).success).toBe(false);
  });

  it('preserves a legacy report-data payload and validates scope for the additive section', () => {
    expect(OperationsLedgerReportDataPayloadSchema.safeParse({ tenantId: 'tenant-a', siteId: 'site-a' }).success).toBe(true);
    const payload = { tenantId: 'tenant-a', section: 'alerts_triage', ...window, allowedCameraIds: [] };
    expect(OperationsLedgerReportDataPayloadSchema.safeParse(payload).success).toBe(true);
    expect(OperationsLedgerReportDataPayloadSchema.safeParse({ ...payload, allowedCameraIds: undefined }).success).toBe(false);
    expect(OperationsLedgerReportDataPayloadSchema.safeParse({ ...payload, cursor: 'x'.repeat(8193) }).success).toBe(false);
    expect(OperationsLedgerReportBodySchema.safeParse({ siteId: 'site-a', ...window, sections: ['exceptions', 'alerts_triage'] }).success).toBe(true);
  });
});
