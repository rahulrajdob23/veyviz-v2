import type { IncidentDetail } from './use-alerts-workspace';
import type { WorkspaceAlert } from './workspace-state';

// Both reads are authorized independently. The URL identifies candidates, never membership.
export function resolveLinkedIncident(rows: WorkspaceAlert[], detail: IncidentDetail | null,
  eventId: string, incidentId: string, siteId: string): WorkspaceAlert | null {
  const event = rows.find((row) => row.id === eventId);
  if (!event || !detail || detail.id !== incidentId || !event.tenantId || detail.tenantId !== event.tenantId || !event.cameraId || detail.cameraId !== event.cameraId ||
    (siteId !== 'all' && detail.siteId !== siteId) || !detail.sourceEvents?.some((source) => source.id === eventId)) return null;
  return { ...event, incidentId };
}
