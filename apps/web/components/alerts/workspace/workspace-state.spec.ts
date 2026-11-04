import { alertKey, applyTriage, bucketFor, mergePage, parseWorkspaceFilters, rollingView, workspaceSearch, type WorkspaceAlert } from './workspace-state';

const incident = (incidentId: string, id: string): WorkspaceAlert => ({ id, incidentId, ts: 100, cameraId: 'camera-a',
  cameraName: 'Entrance', severity: 'critical', type: 'intrusion', payloadShort: 'Entry detected', payload: {},
  incidentStatus: 'active', triageStatus: 'new', triageVersion: 0 });

describe('Alerts workspace navigation and incident identity', () => {
  it('keeps explicit Analytics scope and detection-event time links through URL serialisation', () => {
    const filters = parseWorkspaceFilters(new URLSearchParams('siteId=site-a&floorId=floor-a&category=operational&timeBasis=detection_event_time&from=100&to=300&severity=critical&alertId=event-a&incidentId=incident-a'));
    const restored = parseWorkspaceFilters(new URLSearchParams(workspaceSearch(filters)));
    expect(restored).toEqual(filters);
    expect(restored).toMatchObject({ siteId: 'site-a', floorId: 'floor-a', timeBasis: 'detection_event_time', from: 100, to: 300 });
  });
  it('does not pass an incident hint to the ordinary queue without an alert', () => {
    const filters = parseWorkspaceFilters(new URLSearchParams('incidentId=incident-a'));
    expect(filters.incidentId).toBeUndefined();
    expect(workspaceSearch(filters)).not.toContain('incidentId');
  });
  it('uses kind and id together so identical zone and camera identifiers stay distinct', () => {
    expect(parseWorkspaceFilters(new URLSearchParams('topologyKind=zone&topologyId=shared-id'))).toMatchObject({ topologyKind: 'zone', topologyId: 'shared-id' });
    expect(parseWorkspaceFilters(new URLSearchParams('topologyKind=bad&topologyId=shared-id'))).not.toHaveProperty('topologyId');
  });
  it('saves a rolling view instead of pinning the first request timestamps or notification target', () => {
    expect(rollingView({ windowMs: 7_200_000, from: 100, to: 200, alertId: 'private-event', severity: 'critical', topologyKind: 'zone', topologyId: 'zone-a' }))
      .toEqual({ windowMs: 7_200_000, severity: 'critical', topologyKind: 'zone', topologyId: 'zone-a' });
  });
  it('deduplicates page boundaries by incident even when the notification event changes', () => {
    const first = incident('incident-a', 'event-1');
    expect(mergePage([first], [incident('incident-a', 'event-2'), incident('incident-b', 'event-3')])).toEqual([first, incident('incident-b', 'event-3')]);
    expect(alertKey(first)).toBe('incident-a');
  });
  it('retains machine activity when the operator resolves an incident', () => {
    const resolved = applyTriage(incident('incident-a', 'event-a'), { incidentId: 'incident-a', triageStatus: 'resolved', triageVersion: 2,
      transitionId: 'transition-a', updatedAt: 200, updatedBy: 'actor-a', generation: 3, projectionStatus: 'pending' });
    expect(resolved).toMatchObject({ triageStatus: 'resolved', triageVersion: 2, incidentStatus: 'active', triageUpdatedBy: 'actor-a' });
  });
  it('distinguishes a confirmed zero from an unavailable facet request', () => {
    expect(bucketFor(undefined, 'critical')).toBeUndefined();
    expect(bucketFor([], 'critical')).toMatchObject({ count: 0, critical: 0, high: 0, medium: 0, low: 0 });
  });
  it('keeps a real resource named unassigned distinct from missing topology', () => {
    const real = { id: 'unassigned', kind: 'zone' as const, count: 2, critical: 2, high: 0, medium: 0, low: 0 };
    const missing = { ...real, count: 3, critical: 3, unassigned: true };
    expect(bucketFor([real, missing], 'unassigned', 'zone')).toBe(real);
    expect(bucketFor([real, missing], 'unassigned', 'zone', true)).toBe(missing);
    expect(parseWorkspaceFilters(new URLSearchParams('topologyKind=zone&topologyId=unassigned&topologyUnassigned=true')))
      .toMatchObject({ topologyKind: 'zone', topologyId: 'unassigned', topologyUnassigned: true });
  });
});
