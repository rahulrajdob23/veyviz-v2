import { Injectable, type Provider } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isDeepStrictEqual } from 'node:util';
import { TicketTransitionV3Schema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import {
  parseTicketingLedgerOpenLookupResultV3,
  TicketingOpenReservationV3Schema,
  ticketingOpenLookupV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import type { Model } from 'mongoose';
import { z } from 'zod';
import {
  OperationsLedgerDomainService, TICKET_ACCEPTANCE_SWEEP_AUTHORITY_V3, type TicketAcceptanceSweepAuthorityV3,
} from '../domain/operations-ledger-domain.service';
import { OperationsAuditLogEntity } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerTicketV3Schema } from '../models/operations-ledger-event.model';
import { OperationsLedgerSettingsEntity } from '../models/operations-ledger-settings.model';
import { OperationsTaskWorkflowEntity } from '../models/operations-task-workflow.model';
import { readTicketingDueStaffEligibility } from './ticketing-due-eligibility.client';

type DueSweep = Parameters<NonNullable<TicketAcceptanceSweepAuthorityV3['candidates']>['readDueCuts']>[0];
const timestamp = z.number().int().nonnegative().safe();
const cursorSchema = z.object({ dueAt: timestamp, eventId: ref, asOf: timestamp }).strict()
  .refine(cursor => cursor.dueAt <= cursor.asOf);
const roleList = z.array(ref).min(1).max(16).refine(roles => new Set(roles).size === roles.length);
const transitionRolesSchema = z.object({ accept: roleList, attend: roleList, resolve: roleList });
const openingAudit = z.object({
  reservation: TicketingOpenReservationV3Schema,
  transition: TicketTransitionV3Schema,
}).strict();
const ticketEntity = 'operations-ledger-ticket-v3';
const acceptanceAction = 'ticket.acceptance_escalation';

@Injectable()
export class TicketAcceptanceCandidates {
  constructor(
    @InjectModel(OperationsLedgerEventEntity.name) private readonly events: Model<OperationsLedgerEventEntity>,
    @InjectModel(OperationsLedgerSettingsEntity.name) private readonly settings: Model<OperationsLedgerSettingsEntity>,
    @InjectModel(OperationsTaskWorkflowEntity.name) private readonly workflows: Model<OperationsTaskWorkflowEntity>,
    @InjectModel(OperationsAuditLogEntity.name) private readonly audits: Model<OperationsAuditLogEntity>,
    private readonly domain: OperationsLedgerDomainService,
  ) {}

  async readDueCuts({ tenantId, limit, sweepAsOf }: DueSweep) {
    if (tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !timestamp.safeParse(sweepAsOf).success || sweepAsOf > Date.now()) throw new Error('TICKET_DUE_SCOPE_UNAVAILABLE');
    const source = await this.settings.findOne({ tenantId, enabled: true })
      .select('ticketV3AcceptanceCursor ticketV3AcceptanceCursorVersion').maxTimeMS(5000).lean().exec();
    if (!source) throw new Error('TICKET_DUE_CURSOR_UNAVAILABLE');
    const version = source.ticketV3AcceptanceCursorVersion;
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER))
      throw new Error('TICKET_DUE_CURSOR_UNAVAILABLE');
    const stored = source.ticketV3AcceptanceCursor;
    const parsedCursor = cursorSchema.safeParse(stored);
    if (stored !== undefined && (!parsedCursor.success || version === undefined || parsedCursor.data.asOf > sweepAsOf))
      throw new Error('TICKET_DUE_CURSOR_UNAVAILABLE');
    const cursor = parsedCursor.success ? parsedCursor.data : undefined;
    const asOf = cursor?.asOf ?? sweepAsOf;
    const rows = await this.events.find({
      tenantId, task: { $exists: false }, 'ticketV3.state': { $in: ['unclaimed', 'assigned'] },
      'ticketV3.acceptanceDueAt': { $type: 'number', $gte: 0, $lte: asOf },
      ...(cursor ? { $or: [
        { 'ticketV3.acceptanceDueAt': { $gt: cursor.dueAt } },
        { 'ticketV3.acceptanceDueAt': cursor.dueAt, id: { $gt: cursor.eventId } },
      ] } : {}),
    }).select({
      id: 1, tenantId: 1, siteId: 1, registryId: 1, areaId: 1, version: 1,
      sourceKind: 1, genericSource: 1, sourceEventIds: 1, ticketV3: 1,
    })
      .sort({ 'ticketV3.acceptanceDueAt': 1, id: 1 }).limit(limit + 1).maxTimeMS(5000).lean().exec();
    if (rows.length > limit + 1 || rows.some(row => row.tenantId !== tenantId))
      throw new Error('TICKET_DUE_PAGE_UNAVAILABLE');
    const page = rows.slice(0, limit);
    const hasNextPage = rows.length > limit;
    if (cursor || hasNextPage) {
      const last = page.at(-1);
      const position = hasNextPage ? cursorSchema.parse({
        dueAt: last?.ticketV3?.acceptanceDueAt, eventId: last?.id, asOf,
      }) : undefined;
      if (!await this.domain.advanceTicketV3AcceptanceCursor(tenantId, version, position))
        throw new Error('TICKET_DUE_CURSOR_CHANGED');
    }
    const resolved = await Promise.allSettled(page.map(row => this.readCut(row, sweepAsOf)));
    const cuts = resolved.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    return { cuts, reconciliationPending: hasNextPage || cuts.length !== page.length };
  }

  private async readCut(event: OperationsLedgerEventEntity, sweepAsOf: number) {
    const parsedTicket = OperationsLedgerTicketV3Schema.safeParse(event.ticketV3);
    if (!parsedTicket.success || !event.registryId || !Number.isSafeInteger(event.version) || event.version < 1)
      return null;
    const ticket = parsedTicket.data;
    const { acceptanceDueAt, cycleId, assignedGroupId, staffGroupRevision, workflowId, policyRevision } = ticket;
    if (acceptanceDueAt === undefined || acceptanceDueAt > sweepAsOf || !Array.isArray(event.sourceEventIds) ||
        !event.sourceEventIds.includes(ticket.sourceEventId) ||
        (ticket.state !== 'unclaimed' && ticket.state !== 'assigned')) return null;
    const { tenantId, id: eventId, version: eventVersion, siteId, registryId } = event;
    const due = { eventId, cycleId, eventVersion, acceptanceDueAt, sweepAsOf };
    const auditScope = { tenantId, entityType: ticketEntity };
    const area = await this.readArea(event, ticket);
    if (!area) return null;
    const [workflow, audits, rotation] = await Promise.all([
      this.workflows.findOne({ tenantId, workflowId, cameraIds: registryId, 'policy.revision': policyRevision })
        .select('policy.transitionRoles').maxTimeMS(5000).lean().exec(),
      this.audits.find({ ...auditScope, entityId: eventId, action: acceptanceAction,
        'commandOutcome.transition.cycleId': cycleId })
        .sort({ 'commandOutcome.transition.eventVersion': 1 }).limit(4).maxTimeMS(5000).lean().exec(),
      this.audits.findOne({ ...auditScope, action: acceptanceAction,
        'commandOutcome.transition.siteId': siteId, 'commandOutcome.transition.assignedGroupId': assignedGroupId,
        'commandOutcome.transition.staffGroupRevision': staffGroupRevision,
        'commandOutcome.decision.roundRobinAfterPrincipalId': { $type: 'string' } })
        .sort({ ticketRotationSequence: -1 }).maxTimeMS(5000).lean().exec(),
    ]);
    const roles = transitionRolesSchema.safeParse(workflow?.policy?.transitionRoles);
    if (!roles.success) return null;
    const transitionRoles = roles.data;
    const requiredRoleIds = [...new Set(Object.values(transitionRoles).flat())];
    const priorAutomaticAssigneeIds: string[] = [];
    for (const record of audits) {
      const transition = TicketTransitionV3Schema.safeParse(record.commandOutcome?.transition);
      if (!transition.success || transition.data.eventId !== eventId || transition.data.tenantId !== tenantId ||
          transition.data.cycleId !== cycleId || transition.data.eventVersion > eventVersion ||
          transition.data.action !== 'assign' || !transition.data.assigneeId) return null;
      priorAutomaticAssigneeIds.push(transition.data.assigneeId);
    }
    if (priorAutomaticAssigneeIds.length > 2 ||
        new Set(priorAutomaticAssigneeIds).size !== priorAutomaticAssigneeIds.length) return null;
    const head = TicketTransitionV3Schema.safeParse(rotation?.commandOutcome?.transition);
    if (rotation && (!head.success || head.data.action !== 'assign' || !head.data.assigneeId ||
        head.data.tenantId !== tenantId || head.data.siteId !== siteId ||
        head.data.assignedGroupId !== assignedGroupId || head.data.staffGroupRevision !== staffGroupRevision)) return null;
    const eligibility = await readTicketingDueStaffEligibility({
      due,
      eligibility: {
        tenantId, areaRevision: area.revision, expectedRevision: staffGroupRevision, transitionRoles,
        request: { siteId, areaId: area.id, registryId, groupId: assignedGroupId, workflowId, policyRevision, requiredRoleIds },
      },
    }, this.domain);
    return eligibility ? {
      tenantId, ...due, eligibility,
      history: { tenantId, eventId, cycleId, eventVersion, groupId: assignedGroupId, groupRevision: staffGroupRevision,
        priorAutomaticAssigneeIds, supervisorEscalated: false, roundRobinAfterPrincipalId: head.success ? head.data.assigneeId : null },
    } : null;
  }

  private async readArea(event: OperationsLedgerEventEntity, ticket: z.infer<typeof OperationsLedgerTicketV3Schema>) {
    const { tenantId, id, siteId, registryId, areaId } = event;
    if (!registryId) return null;
    if (event.sourceKind === 'generic_alert') {
      const audit = await this.audits.findOne({
        tenantId, entityType: ticketEntity, entityId: id, action: 'ticket.open', commandId: ticket.cycleId,
      }).maxTimeMS(5000).lean().exec();
      const parsed = openingAudit.safeParse(audit?.commandOutcome);
      if (!parsed.success || areaId !== undefined) return null;
      const { reservation, transition } = parsed.data;
      const { witness } = reservation;
      const { sourceKind, siteId: openingSite, registryId: openingCamera, ...source } = witness.opening;
      if (witness.tenantId !== tenantId || sourceKind !== 'generic_alert' || openingSite !== siteId || openingCamera !== registryId ||
          source.incidentId !== ticket.incidentId || source.sourceEventId !== ticket.sourceEventId ||
          source.openingAlertId !== ticket.openingAlertId || !isDeepStrictEqual(event.genericSource, source) ||
          witness.workflowId !== ticket.workflowId || witness.policyRevision !== ticket.policyRevision ||
          witness.groupId !== ticket.assignedGroupId || witness.groupRevision !== ticket.staffGroupRevision ||
          transition.eventId !== id || transition.cycleId !== ticket.cycleId || transition.eventVersion > event.version ||
          !parseTicketingLedgerOpenLookupResultV3(reservation, {
            status: 'committed', lookup: ticketingOpenLookupV3(reservation), transition,
          })) return null;
      return { id: witness.routing.areaId, revision: witness.routing.areaRevision };
    }
    if (!areaId) return null;
    const fact = await this.domain.readTicketingRoutingAreaFactV3({ tenantId, siteId, areaId, registryId, expectedRevision: null });
    return fact ? { id: areaId, revision: fact.revision } : null;
  }
}

// Alerts owns the authenticated effect decision. Without it the sweep stays disabled.
export const TICKET_ACCEPTANCE_SWEEP_EFFECTS_V3 = Symbol('TICKET_ACCEPTANCE_SWEEP_EFFECTS_V3');
export const ticketAcceptanceSweepAuthorityV3Provider: Provider = {
  provide: TICKET_ACCEPTANCE_SWEEP_AUTHORITY_V3,
  inject: [TicketAcceptanceCandidates, { token: TICKET_ACCEPTANCE_SWEEP_EFFECTS_V3, optional: true }],
  useFactory: (candidates: TicketAcceptanceCandidates, effects?: TicketAcceptanceSweepAuthorityV3['effects']) => ({
    enabled: process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true' && !!effects,
    candidates,
    effects,
  } satisfies TicketAcceptanceSweepAuthorityV3),
};
