import {
  TicketTransitionV3Schema,
  type TicketTransitionV3,
} from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { z } from 'zod';

const openingKeys = ['tenantId', 'siteId', 'registryId', 'incidentId', 'openingAlertId', 'sourceEventId', 'eventId'] as const;
const targetKeys = [
  ...openingKeys, 'cycleId', 'eventVersion', 'commandId', 'action', 'state', 'severity', 'assigneeId',
  'assignedGroupId', 'staffGroupRevision', 'policyRevision', 'escalationLevel',
] as const;
const targetIds = z.array(ref).max(500);
const reservedSourceMarker = /(?:^|:)(?:cycle|tx|esc)(?:$|:)/;

export type TicketTransitionDeliveryAuthority = {
  enabled: boolean;
  opening: (Pick<TicketTransitionV3, typeof openingKeys[number]> & { firstCycleId: string }) | null;
  recipients: (Pick<TicketTransitionV3, typeof targetKeys[number]> & { targetPrincipalIds: unknown }) | null;
};

type NotificationKind = 'ticket_group_open' | 'ticket_direct_assign' | 'ticket_sla_escalation';

function notificationKind(transition: TicketTransitionV3): NotificationKind | undefined {
  switch (transition.action) {
    case 'open':
    case 'release':
      return transition.state === 'unclaimed' ? 'ticket_group_open' : undefined;
    case 'assign':
    case 'force_assign':
      return transition.state === 'assigned' && transition.assigneeId ? 'ticket_direct_assign' : undefined;
    case 'escalate':
      return transition.state !== 'resolved' && transition.state !== 'verified' ? 'ticket_sla_escalation' : undefined;
    default:
      return undefined;
  }
}

/**
 * Composes a delivery input from a committed Ledger transition, the opening incident's
 * Alerts record and current scoped recipient authority. Final admission, consent, media
 * availability and provider execution remain the existing delivery owners' responsibility.
 */
export function buildTicketTransitionDelivery(raw: unknown, authority: TicketTransitionDeliveryAuthority) {
  if (authority.enabled !== true) return { status: 'held', reason: 'feature_disabled' } as const;
  const parsed = TicketTransitionV3Schema.safeParse(raw);
  if (!parsed.success) return { status: 'held', reason: 'invalid_transition' } as const;

  const transition = parsed.data;
  const kind = notificationKind(transition);
  if (!kind) return { status: 'skipped', reason: 'no_delivery_for_action' } as const;
  const { opening, recipients } = authority;
  if (!opening || !recipients || !openingKeys.every(key => opening[key] === transition[key]) ||
    !targetKeys.every(key => recipients[key] === transition[key])) {
    return { status: 'held', reason: 'scope_mismatch' } as const;
  }
  const targets = targetIds.safeParse(recipients.targetPrincipalIds);
  if (!targets.success) return { status: 'held', reason: 'invalid_targets' } as const;
  const targetPrincipalIds = [...new Set(targets.data)].sort();
  if (!targetPrincipalIds.length) return { status: 'skipped', reason: 'no_targets' } as const;
  if (kind === 'ticket_direct_assign' &&
    (targetPrincipalIds.length !== 1 || targetPrincipalIds[0] !== transition.assigneeId)) {
    return { status: 'held', reason: 'invalid_targets' } as const;
  }

  const { tenantId, siteId, registryId, incidentId, openingAlertId, sourceEventId, eventId, cycleId, eventVersion, commandId,
    assignedGroupId, staffGroupRevision, policyRevision, severity, action, escalationLevel } = transition;
  if (!ref.safeParse(opening.firstCycleId).success || [openingAlertId, cycleId].some(id => reservedSourceMarker.test(id))) {
    return { status: 'held', reason: 'invalid_source_identity' } as const;
  }
  const prefix = cycleId === opening.firstCycleId ? openingAlertId : `${openingAlertId}:cycle:${cycleId}`;
  const sourceId = action === 'open' ? prefix
    : action === 'escalate' ? `${prefix}:esc:${escalationLevel}`
    : `${prefix}:tx:${commandId}`;

  return {
    status: 'ready',
    input: {
      tenantId, siteId, registryId, incidentId, assignedGroupId, staffGroupRevision, policyRevision,
      sourceDomain: 'alerts', sourceId, parentAlertId: openingAlertId, sourceEventId,
      eventId, cycleId, eventVersion, commandId, action, severity,
      notificationKind: kind,
      targetPrincipalIds,
      pushEligible: severity === 'high' || severity === 'critical',
      ownerMedia: { version: 1, tenantId, alertId: openingAlertId, cameraId: registryId },
    },
  } as const;
}
