import {
  OperationsLedgerAlertTriageListPayloadSchema,
  OperationsLedgerReportDataPayloadSchema,
} from '@veyviz/contracts';
import {
  OperationsLedgerAlertTriageQuerySchema,
  OperationsLedgerReportBodySchema,
  OperationsLedgerReportDataQuerySchema,
  OperationsLedgerScopeQuerySchema,
} from './operations-ledger.schemas';

const window = { from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z' };

describe('Alerts triage Gateway boundary schemas', () => {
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
