import { resolveLinkedIncident } from './linked-incident';
import type { WorkspaceAlert } from './workspace-state';

const event = { id: 'earlier', tenantId: 'tenant-a', cameraId: 'camera-a', ts: 100, type: 'intrusion', severity: 'high', payload: {} } as WorkspaceAlert;
const detail = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', firstSeenAt: 90,
  sourceEvents: [{ id: 'earlier', ts: 100, summary: 'Earlier detection' }, { id: 'later', ts: 200, summary: 'Later detection' }] };

it('binds the exact earlier event to its independently authorized incident', () => {
  expect(resolveLinkedIncident([event], detail, 'earlier', 'incident-a', 'site-a')).toEqual({ ...event, incidentId: 'incident-a' });
});
it('rejects missing, redacted, mismatched and cross-camera or site associations', () => {
  expect(resolveLinkedIncident([], detail, 'earlier', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], null, 'earlier', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], { ...detail, sourceEvents: [] }, 'earlier', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], detail, 'later', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], detail, 'earlier', 'other', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], { ...detail, tenantId: 'tenant-b' }, 'earlier', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], { ...detail, cameraId: 'camera-b' }, 'earlier', 'incident-a', 'all')).toBeNull();
  expect(resolveLinkedIncident([event], detail, 'earlier', 'incident-a', 'site-b')).toBeNull();
});
