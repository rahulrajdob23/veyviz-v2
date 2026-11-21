import { alertRecordingSearch, clearAlertRecordingHandoff, readAlertRecordingHandoff } from './alert-recording-handoff';
import type { WorkspaceAlert } from '@/components/alerts/workspace/workspace-state';

const row = { id: 'event-1', incidentId: 'incident-1', tenantId: 'tenant-1', cameraId: 'camera-1', siteId: 'site-1', ts: 350_000 } as WorkspaceAlert;
const detail = { id: 'incident-1', tenantId: 'tenant-1', cameraId: 'camera-1', siteId: 'site-1',
  sourceEvents: [{ id: 'event-1', ts: 200_000, summary: 'Exact occurrence' }, { id: 'event-2', ts: 350_000, summary: 'Nearby occurrence' }] };

it('carries the verified member and its owner time from Alerts independently of the summary time', () => {
  const params = alertRecordingSearch(row, detail);
  expect(params.get('from')).toBe('110000');
  expect(params.get('to')).toBe('290000');
  expect(readAlertRecordingHandoff(params)).toEqual({ kind: 'exact', siteId: 'site-1', cameraId: 'camera-1',
    from: 110_000, to: 290_000, occurrence: { eventId: 'event-1', incidentId: 'incident-1', occurredAt: 200_000 } });
});

it('keeps missing and unrelated owner membership as time-only discovery without attribution', () => {
  for (const current of [null, { ...detail, siteId: 'site-2' }, { ...detail, sourceEvents: detail.sourceEvents.slice(1) }]) {
    const params = alertRecordingSearch(row, current);
    expect(params.get('from')).toBe('260000');
    expect(params.has('alertId')).toBe(false);
    expect(params.has('incidentId')).toBe(false);
    expect(readAlertRecordingHandoff(params)).toEqual({ kind: 'discovery' });
  }
});

it('rejects an incomplete handoff and clears attribution when the operator changes directory filters', () => {
  const params = alertRecordingSearch(row, detail);
  const cleared = new URLSearchParams(clearAlertRecordingHandoff(params.toString()));
  expect(readAlertRecordingHandoff(cleared)).toBeNull();
  expect(cleared.get('cameraId')).toBe('camera-1');
  expect(cleared.get('from')).toBe('110000');
  params.set('eventAt', 'invalid');
  expect(readAlertRecordingHandoff(params)).toEqual({ kind: 'discovery' });
});
