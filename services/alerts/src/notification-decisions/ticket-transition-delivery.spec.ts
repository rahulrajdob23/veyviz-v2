import { TICKET_TRANSITION_EVENT_V3, type TicketTransitionV3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { buildTicketTransitionDelivery, type TicketTransitionDeliveryAuthority } from './ticket-transition-delivery';

const transition: TicketTransitionV3 = {
  version: 3, eventType: TICKET_TRANSITION_EVENT_V3, tenantId: 'tenant-a', siteId: 'site-a',
  registryId: 'camera-a', incidentId: 'incident-a', openingAlertId: 'opening-a', sourceEventId: 'source-a',
  eventId: 'ticket-a', cycleId: 'cycle-1', eventVersion: 2, commandId: 'claim-74', actorId: 'operator-a',
  occurredAt: 1_000, action: 'open', state: 'unclaimed', severity: 'high', assigneeId: null,
  assignedGroupId: 'group-a', staffGroupRevision: 3, policyRevision: 'policy-4',
};
const assignment: TicketTransitionV3 = { ...transition, action: 'force_assign', state: 'assigned', assigneeId: 'staff-a' };
const escalation: TicketTransitionV3 = { ...transition, action: 'escalate', escalationLevel: 2 };

function authority(
  current: TicketTransitionV3,
  targetPrincipalIds: unknown = ['staff-a'],
): TicketTransitionDeliveryAuthority {
  return {
    enabled: true,
    opening: { ...current, firstCycleId: 'cycle-1' },
    recipients: { ...current, targetPrincipalIds },
  };
}

function ready(current: TicketTransitionV3, targetPrincipalIds?: unknown) {
  const result = buildTicketTransitionDelivery(current, authority(current, targetPrincipalIds));
  if (result.status !== 'ready') throw new Error('fixture must produce a delivery input');
  return result.input;
}

describe('Alerts ticket transition delivery input', () => {
  it('preserves opening deduplication and pins private media to the original alert', () => {
    expect(ready(transition, ['staff-b', 'staff-a', 'staff-b'])).toMatchObject({
      sourceDomain: 'alerts', sourceId: 'opening-a', parentAlertId: 'opening-a', sourceEventId: 'source-a',
      tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a',
      assignedGroupId: 'group-a', staffGroupRevision: 3, policyRevision: 'policy-4',
      notificationKind: 'ticket_group_open', pushEligible: true, targetPrincipalIds: ['staff-a', 'staff-b'],
      ownerMedia: { version: 1, tenantId: 'tenant-a', alertId: 'opening-a', cameraId: 'camera-a' },
    });
  });

  it('provides distinct stable identities for command effects and SLA levels', () => {
    const autoAssign = { ...assignment, action: 'assign' as const, commandId: 'ticket-acceptance:hash' };
    const release = { ...transition, action: 'release' as const, commandId: 'release-75' };
    expect(ready(assignment)).toMatchObject({
      notificationKind: 'ticket_direct_assign', sourceId: 'opening-a:tx:claim-74',
      parentAlertId: 'opening-a', ownerMedia: { alertId: 'opening-a' },
    });
    expect(ready(autoAssign).sourceId).toBe('opening-a:tx:ticket-acceptance:hash');
    expect(ready(release).sourceId).toBe('opening-a:tx:release-75');
    expect(ready(escalation)).toMatchObject({ sourceId: 'opening-a:esc:2', notificationKind: 'ticket_sla_escalation' });
    expect(ready({ ...escalation, escalationLevel: 3 }).sourceId).toBe('opening-a:esc:3');
    expect(ready(escalation)).toEqual(ready(escalation));
  });

  it('discriminates recurring cycles without changing the original alert and media', () => {
    const repeated = { ...escalation, cycleId: 'cycle-2' };
    expect(ready(repeated)).toMatchObject({
      sourceId: 'opening-a:cycle:cycle-2:esc:2', parentAlertId: 'opening-a', ownerMedia: { alertId: 'opening-a' },
    });
    expect(ready({ ...assignment, cycleId: 'cycle-2' }).sourceId).toBe('opening-a:cycle:cycle-2:tx:claim-74');
    expect(ready({ ...transition, cycleId: 'cycle-2' }).sourceId).toBe('opening-a:cycle:cycle-2');
  });

  it('holds missing or ambiguous source identity components', () => {
    for (const current of [
      { ...escalation, cycleId: 'cycle-2:esc:2' }, { ...escalation, openingAlertId: 'opening-a:tx' },
    ]) {
      expect(buildTicketTransitionDelivery(current, authority(current)))
        .toEqual({ status: 'held', reason: 'invalid_source_identity' });
    }
    const auth = authority(transition);
    expect(buildTicketTransitionDelivery(transition, { ...auth, opening: { ...auth.opening!, firstCycleId: '' } }))
      .toEqual({ status: 'held', reason: 'invalid_source_identity' });
  });

  it('holds authority mismatches for tenant, site, camera, parent alert, and originating event', () => {
    const auth = authority(transition);
    for (const foreign of [
      { tenantId: 'tenant-b' }, { siteId: 'site-b' }, { registryId: 'camera-b' },
      { openingAlertId: 'opening-b' }, { incidentId: 'incident-b' }, { sourceEventId: 'source-b' }, { eventId: 'ticket-b' },
    ]) {
      expect(buildTicketTransitionDelivery(transition, { ...auth, opening: { ...auth.opening!, ...foreign } }))
        .toEqual({ status: 'held', reason: 'scope_mismatch' });
    }
  });

  it('holds recipients approved for a different group, command, transition subtype, or severity', () => {
    const auth = authority(escalation);
    for (const changed of [
      { tenantId: 'tenant-b' }, { siteId: 'site-b' }, { assignedGroupId: 'group-b' },
      { staffGroupRevision: 2 }, { policyRevision: 'policy-3' }, { cycleId: 'cycle-2' }, { eventVersion: 1 },
      { commandId: 'other' }, { action: 'open' as const }, { severity: 'medium' as const }, { escalationLevel: 3 },
    ]) {
      expect(buildTicketTransitionDelivery(escalation, { ...auth, recipients: { ...auth.recipients!, ...changed } }))
        .toEqual({ status: 'held', reason: 'scope_mismatch' });
    }
  });

  it('requires exact assignment targeting and never converts missing or empty targets to broadcast', () => {
    for (const targets of [['staff-b'], ['staff-a', 'staff-b'], [' staff-a'], null]) {
      expect(buildTicketTransitionDelivery(assignment, authority(assignment, targets)))
        .toEqual({ status: 'held', reason: 'invalid_targets' });
    }
    const auth = authority(assignment);
    expect(buildTicketTransitionDelivery(assignment, { ...auth, recipients: { ...auth.recipients!, targetPrincipalIds: undefined } }))
      .toEqual({ status: 'held', reason: 'invalid_targets' });
    expect(buildTicketTransitionDelivery(assignment, authority(assignment, [])))
      .toEqual({ status: 'skipped', reason: 'no_targets' });
  });

  it('preserves the bounded 500-recipient path', () => {
    const members = Array.from({ length: 500 }, (_, i) => `staff-${i}`);
    expect(ready(transition, members).targetPrincipalIds).toHaveLength(500);
    expect(buildTicketTransitionDelivery(transition, authority(transition, [...members, 'extra'])))
      .toEqual({ status: 'held', reason: 'invalid_targets' });
  });

  it('keeps push eligibility high or critical and returns no lockscreen copy or provider override', () => {
    for (const severity of ['low', 'medium', 'high', 'critical'] as const) {
      const input = ready({ ...transition, severity });
      expect(input.pushEligible).toBe(severity === 'high' || severity === 'critical');
      for (const key of ['title', 'body', 'provider', 'snapshotUrl', 'i4Reference', 'useOfflineGraphic']) {
        expect(input).not.toHaveProperty(key);
      }
    }
  });

  it('holds disabled or invalid inputs and skips unrelated or inconsistent committed actions', () => {
    expect(buildTicketTransitionDelivery(null, { ...authority(transition), enabled: false }))
      .toEqual({ status: 'held', reason: 'feature_disabled' });
    expect(buildTicketTransitionDelivery({ ...transition, provider: 'meta' }, authority(transition)))
      .toEqual({ status: 'held', reason: 'invalid_transition' });
    expect(buildTicketTransitionDelivery({ ...escalation, escalationLevel: undefined }, authority(escalation)))
      .toEqual({ status: 'held', reason: 'invalid_transition' });
    for (const current of [
      { ...transition, action: 'resolve' as const, state: 'resolved' as const },
      { ...assignment, state: 'unclaimed' as const, assigneeId: null },
    ]) {
      expect(buildTicketTransitionDelivery(current, authority(current)))
        .toEqual({ status: 'skipped', reason: 'no_delivery_for_action' });
    }
  });
});
