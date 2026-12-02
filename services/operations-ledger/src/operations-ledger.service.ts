import {IncidentTaskContextOwnerBodySchema,IncidentTaskStatusV2OwnerBodySchema,IncidentTaskStatusV2ResultSchema,IncidentTaskContextResultSchema,ResolveLedgerOpeningBodySchema} from '@veyviz/contracts/dist/incident-task-context-v1';
import {VisitFollowUpReceiptReadSchema,VisitFollowUpReceiptResultSchema,VisitFollowUpSavedBindingReadSchema,VisitFollowUpBindingResultSchema} from '@veyviz/contracts/dist/visit-follow-up-v1';
import { GuestIdentityPolicyOwnerWriteV2Schema, GuestIdentityPolicyResultV2Schema, GuestIdentityOwnerCreateBodyV2Schema, GuestIdentityListV2Schema, GuestIdentityOwnerReadV2Schema, GuestArrivalOwnerV2Schema } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import { ManualGuestOwnerChoicesBodySchema, ManualGuestOwnerCreateBodySchema, ManualGuestOwnerListBodySchema, ManualGuestOwnerTransitionBodySchema } from '@veyviz/contracts/dist/manual-guest-v1';
import { StaffWorkflowReadPayloadSchema, StaffWorkflowReadResultSchema, StaffTaskAssignPayloadSchema, StaffTaskAssignResultSchema, StaffTaskAssignV2PayloadSchema, StaffTaskAssignmentReadPayloadSchema, StaffTaskAssignmentReadResultSchema,StaffTaskCurrentReadPayloadSchema,StaffTaskCurrentReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { Inject, Injectable, Logger, OnModuleInit, OnModuleDestroy, Optional } from '@nestjs/common';
import { RpcException, type TcpContext } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  TICKETING_LEDGER_ADMISSION_V3, TicketingLedgerRoutingAreaResultV3Schema, TicketingLedgerRoutingWorkflowResultV3Schema,
  type TicketingLedgerAdmissionRequestV3,
} from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import { parseTicketingOpenReservationReadV3, usesTicketingNativeOpeningV3, type TicketingOpenLookupV3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { readAlertsTicketingGenericOpening, readAlertsTicketingNativeOpening } from './services/incident-task-opening.client';
import { readTicketingLedgerAdmissionV3, readTicketingLedgerOpenLookupV3, signTicketingLedgerRoutingAreaForIam } from './services/ticketing-ledger-admission.server';
import type { OperationsLedgerCommand } from './contracts/operations-ledger-command-contracts';
import {
  OperationsLedgerDomainService, TICKET_ACCEPTANCE_SWEEP_AUTHORITY_V3, type TicketAcceptanceSweepAuthorityV3,
} from './domain/operations-ledger-domain.service';
import { COMMAND_TOWER_READ_AUTHORITY_V3, readAuthorizedCommandTowerCoreV3, readAuthorizedCommandTowerV3,
  type CommandTowerCoreOwnerReadDependencies, type CommandTowerOwnerReadDependencies } from './domain/command-tower-authorized-read';
import { COMMAND_TOWER_CORE_LEDGER_AUTHORITY_V3 } from './domain/command-tower-ledger-core.provider';
import { OperationsLedgerReviewV2PayloadSchema, OperationsLedgerDecisionV2PayloadSchema,
  OperationsLedgerTaskActionPayloadSchema, OperationsLedgerTaskCapabilitiesPayloadSchema,
  OperationsLedgerRoleQueueListPayloadSchema, OperationsLedgerRoleQueueAckPayloadSchema,
  OperationsLedgerTaskPolicyReadPayloadSchema, OperationsLedgerTaskPolicyWritePayloadSchema, OperationsLedgerTaskPolicyWriteV3PayloadSchema,
  OperationsLedgerTaskPolicyListPayloadSchema } from '@veyviz/contracts';

type AuthorizedOperationsLedgerPayload = Record<string, unknown> & {
  tenantId: string;
};

// A review status or exception decision is written straight onto the stored event, so the owner
// checks the vocabulary itself rather than trusting whoever called it.
const REVIEW_STATUSES = [
  'reviewing',
  'authorized',
  'escalated',
  'resolved',
  'false_positive',
] as const;

const EXCEPTION_DECISIONS = [
  'assigned_action',
  'authorized',
  'resolved',
  'false_alert',
  'incident_locked',
] as const;

const exactRoutingScopeId = z.string().trim().min(1).max(160).refine(id => !/[*?]/.test(id) && !/^(all|any)$/i.test(id));
const routingAreaCreateBody = z.object({
  mode: z.literal('ticketing-routing-create'), id: exactRoutingScopeId, siteId: exactRoutingScopeId,
  name: z.string().trim().min(1).max(160), cameraIds: z.tuple([exactRoutingScopeId]),
  actorId: z.string().trim().min(1).max(200), actorRole: z.string().trim().min(1).max(200),
  requestId: z.string().trim().min(1).max(200).optional(),
}).strict();

const routingAreaReadScope = z.object({
  tenantId: exactRoutingScopeId, internalToken: z.string(),
  siteId: exactRoutingScopeId, ticketingRoutingCameraId: exactRoutingScopeId,
  allowedCameraIds: z.array(exactRoutingScopeId).min(1).max(500),
}).strict();

@Injectable()
export class OperationsLedgerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OperationsLedgerService.name);
  private dueTimer?: ReturnType<typeof setInterval>;
  private dueRun?: Promise<void>;
  private dueAfterTenantId?: string;
  private stopped = false;
  constructor(
    private readonly domain: OperationsLedgerDomainService,
    @Optional() @Inject(TICKET_ACCEPTANCE_SWEEP_AUTHORITY_V3)
    private readonly ticketAcceptanceAuthorityV3?: TicketAcceptanceSweepAuthorityV3,
    @Optional() @Inject(COMMAND_TOWER_READ_AUTHORITY_V3)
    private readonly commandTowerReadAuthority?: CommandTowerOwnerReadDependencies,
    @Optional() @Inject(COMMAND_TOWER_CORE_LEDGER_AUTHORITY_V3)
    private readonly commandTowerCoreAuthority?: CommandTowerCoreOwnerReadDependencies,
  ) {}

  async readCommandTowerV3(payload: unknown) {
    this.requireAuthorizedPayload(payload);
    return readAuthorizedCommandTowerV3(this.domain, payload, this.commandTowerReadAuthority);
  }

  async readCommandTowerCoreV3(payload: unknown) {
    const input = this.requireAuthorizedPayload(payload);
    if (!input.body || typeof input.body !== 'object' ||
        (input.body as Record<string, unknown>).tenantId !== input.tenantId) return null;
    return readAuthorizedCommandTowerCoreV3(this.domain, input.body, this.commandTowerCoreAuthority, phase =>
      this.logger.warn(`Command Tower owner read refused (${phase})`));
  }

  onModuleInit() {
    if (this.dueTimer || this.stopped) return;
    this.dueTimer = setInterval(() => { void this.runDueBatch(); }, 5000);
    this.dueTimer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.dueTimer) clearInterval(this.dueTimer);
    await this.dueRun;
  }

  async readVisitFollowUpBinding(payload:unknown) {
    const parsed=VisitFollowUpSavedBindingReadSchema.parse(payload);this.requireAuthorizedPayload(parsed);
    return VisitFollowUpBindingResultSchema.parse(await this.domain.readVisitFollowUpBinding({tenantId:parsed.tenantId,allowedCameraIds:parsed.allowedCameraIds,...parsed.body}));
  }

  async readVisitFollowUpReceipt(payload:unknown) {
    const parsed=VisitFollowUpReceiptReadSchema.parse(payload);
    this.requireAuthorizedPayload(parsed);
    return VisitFollowUpReceiptResultSchema.parse(await this.domain.readVisitFollowUpReceipt(parsed.tenantId,parsed.factId));
  }

  async readReservedTicketV3(payload: unknown, context?: TcpContext) {
    const lookup = readTicketingLedgerOpenLookupV3(payload, context);
    if (!lookup) throw new RpcException({ statusCode: 403, error: 'TICKETING_OPEN_LOOKUP_DENIED' });
    return await this.domain.readReservedGenericTicketOpeningV3(lookup) ?? { status: 'unavailable' as const, lookup };
  }

  /** The reverse reader must authenticate the Alerts owner for the reservation-read purpose. */
  async openReservedTicketV3(payload: unknown, readVerifiedReservation: (lookup: TicketingOpenLookupV3) => Promise<unknown>, context?: TcpContext) {
    const command = TICKETING_LEDGER_ADMISSION_V3.open;
    const request = readTicketingLedgerAdmissionV3(payload, command, context);
    if (request?.command !== command) throw new RpcException({ statusCode: 403, error: 'TICKETING_OPEN_ADMISSION_DENIED' });
    const lookup = { tenantId: request.tenantId, ...request.body };
    const unavailable = { status: 'unavailable' as const, lookup };
    const previous = await this.domain.readReservedGenericTicketOpeningV3(lookup);
    if (!previous) return unavailable;
    if (previous.status !== 'absent') return previous;

    try {
      const retained = parseTicketingOpenReservationReadV3(lookup, await readVerifiedReservation(lookup));
      if (retained?.status === 'conflict') return { status: 'conflict' as const, lookup };
      if (retained?.status !== 'reserved') return unavailable;
      const source = usesTicketingNativeOpeningV3(lookup)
        ? await readAlertsTicketingNativeOpening(lookup)
        : await readAlertsTicketingGenericOpening(lookup.tenantId, {
          incidentId: lookup.incidentId, sourceActionableId: lookup.sourceActionableId, allowedCameraIds: [lookup.registryId],
        });
      return await this.domain.openReservedGenericTicketV3(lookup, retained, source) ?? unavailable;
    } catch {
      return unavailable;
    }
  }

  async readTicketingRoutingWorkflowFact(payload: unknown, context?: TcpContext) {
    const command = TICKETING_LEDGER_ADMISSION_V3.routingWorkflow;
    const request = readTicketingLedgerAdmissionV3(payload, command, context);
    if (request?.command !== command) throw new RpcException({ statusCode: 403, error: 'TICKETING_WORKFLOW_ADMISSION_DENIED' });
    const { body, tenantId } = request;
    const fact = await this.domain.readTicketingRoutingWorkflowFactV3({ tenantId, ...body });
    if (!fact || fact.tenantId !== tenantId || fact.siteId !== body.siteId ||
        fact.id !== body.workflowId || fact.revision !== body.workflowRevision) return { available: false as const };
    return TicketingLedgerRoutingWorkflowResultV3Schema.parse({
      available: true, ...fact, areaId: body.areaId, registryIds: body.registryIds,
    });
  }

  async readTicketingRoutingAreaFact(payload: unknown, context?: TcpContext) {
    const command = TICKETING_LEDGER_ADMISSION_V3.routingArea;
    const request = readTicketingLedgerAdmissionV3(payload, command, context);
    if (request?.command !== command) throw new RpcException({ statusCode: 403, error: 'TICKETING_AREA_ADMISSION_DENIED' });
    return this.readAuthorizedTicketingRoutingArea(request);
  }

  /** The assertion is an additive owner result; the existing area RPC never discloses it. */
  async readTicketingRoutingAreaAssertionForIam(payload: unknown, context?: TcpContext) {
    const command = TICKETING_LEDGER_ADMISSION_V3.routingAreaAssertion;
    const request = readTicketingLedgerAdmissionV3(payload, command, context);
    if (request?.command !== command) throw new RpcException({ statusCode: 403, error: 'TICKETING_AREA_ASSERTION_ADMISSION_DENIED' });
    if (request.body.expectedRevision === null || process.env.TICKETING_LEDGER_IAM_ROUTING_AREA_ASSERTION_ENABLED !== 'true' ||
        request.tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID || !process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE?.trim())
      return { available: false as const };
    const result = await this.readAuthorizedTicketingRoutingArea(request);
    const ledgerArea = signTicketingLedgerRoutingAreaForIam(result, context);
    return ledgerArea ? { available: true as const, ledgerArea } : { available: false as const };
  }

  private async readAuthorizedTicketingRoutingArea(request: Pick<Extract<TicketingLedgerAdmissionRequestV3,
    { command: typeof TICKETING_LEDGER_ADMISSION_V3.routingArea }>, 'tenantId' | 'body'>) {
    const { body, tenantId } = request;
    const fact = await this.domain.readTicketingRoutingAreaFactV3({ tenantId, ...body });
    if (!fact || fact.tenantId !== tenantId || fact.siteId !== body.siteId || fact.areaId !== body.areaId ||
        fact.registryId !== body.registryId || (body.expectedRevision !== null && body.expectedRevision !== fact.revision))
      return { available: false as const };
    return TicketingLedgerRoutingAreaResultV3Schema.parse({ available: true, ...fact });
  }

  private runDueBatch(): Promise<void> {
    if (this.dueRun) return this.dueRun;
    if (this.stopped) return Promise.resolve();
    // One ordered tenant page bounds both task and Visit work without excluding Visit-only customers.
    this.dueRun = (async () => {
      const tenants = await this.domain.listDueTenants({ afterTenantId: this.dueAfterTenantId, limit: 10 });
      if (tenants.length > 10) throw new Error('LEDGER_DUE_TENANT_BOUND_EXCEEDED');
      for (const { tenantId, taskEligible, visitEligible } of tenants) {
        if (this.stopped) return;
        this.dueAfterTenantId = tenantId;
        if (taskEligible) {
          try { await this.domain.runDueTasks({ tenantId, limit: 10 }); }
          catch { this.logger.warn('Ledger due facts remain pending for an eligible tenant'); }
          try {
            const result = await this.domain.runAcceptanceDueTasks({
              tenantId, limit: 10,
              ...(this.ticketAcceptanceAuthorityV3 ? { ticketV3: this.ticketAcceptanceAuthorityV3 } : {}),
            });
            if (('reconciliationPending' in result && result.reconciliationPending) ||
                ('ticketV3' in result && result.ticketV3?.reconciliationPending)) {
              this.logger.warn('Ledger acceptance facts remain pending for an eligible tenant');
            }
          }
          catch { this.logger.warn('Ledger acceptance facts remain pending for an eligible tenant'); }
        }
        if (visitEligible && process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED === 'true') {
          try { await this.domain.runDueVisitFollowUps({ tenantId, limit: 10 }); }
          catch { this.logger.warn('Visit arrival facts remain pending for an eligible tenant'); }
        }
      }
      if (tenants.length < 10) this.dueAfterTenantId = undefined;
    })().catch(() => { this.logger.warn('Ledger due tenant scan unavailable'); })
      .finally(() => { this.dueRun = undefined; });
    return this.dueRun;
  }

  handleTaskPolicyWriteV3(payload: unknown) {
    const input = this.requireAuthorizedPayload(payload);
    const parsed = OperationsLedgerTaskPolicyWriteV3PayloadSchema.safeParse(input);
    if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
    const { tenantId, body } = parsed.data;
    const allowedCameraIds = this.cameraScope(parsed.data.allowedCameraIds);
    if (!allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
    return this.domain.writeTaskPolicy({ tenantId, ...body, allowedCameraIds });
  }

  handleCommand(command: OperationsLedgerCommand, payload: unknown) {
    let input = this.requireAuthorizedPayload(payload);
    if (command === 'operations.ledger.staff-task.assign.v2') {
      const parsed=StaffTaskAssignV2PayloadSchema.parse(input);
      return this.domain.assignStaffTaskV2(parsed.tenantId,parsed.body).then(value=>StaffTaskAssignResultSchema.parse(value));
    }
    if (command === 'operations.ledger.staff-task.assignment.read.v1') {
      const parsed=StaffTaskAssignmentReadPayloadSchema.parse(input);
      return this.domain.readStaffAssignment(parsed.tenantId,parsed.body).then(value=>StaffTaskAssignmentReadResultSchema.parse(value));
    }
    if (command === 'operations.ledger.staff-task.current.read.v1') {
      const parsed=StaffTaskCurrentReadPayloadSchema.parse(input);
      return this.domain.readCurrentStaffTask(parsed.tenantId,parsed.body).then(value=>StaffTaskCurrentReadResultSchema.parse(value));
    }
    if (command === 'operations.ledger.incidents.task-status.v2') {
      if(Object.keys(input).sort().join(',')!=='allowedCameraIds,body,internalToken,tenantId')this.invalidCommand('INVALID_LEDGER_COMMAND');
      const body=IncidentTaskStatusV2OwnerBodySchema.safeParse(input.body);
      if(!body.success)this.invalidCommand('INVALID_LEDGER_COMMAND');
      const scope=ResolveLedgerOpeningBodySchema.safeParse({incidentId:body.data.incidentId,allowedCameraIds:input.allowedCameraIds});
      if(!scope.success)this.invalidCommand('INVALID_CAMERA_SCOPE');
      return this.domain.resolveIncidentTaskStatusV2({tenantId:input.tenantId,allowedCameraIds:scope.data.allowedCameraIds,body:body.data}).then(value=>IncidentTaskStatusV2ResultSchema.parse(value));
    }
    if (command === 'operations.ledger.incidents.task-context.v1') {
      if(Object.keys(input).sort().join(',')!=='allowedCameraIds,body,internalToken,tenantId')this.invalidCommand('INVALID_LEDGER_COMMAND');
      const body=IncidentTaskContextOwnerBodySchema.safeParse(input.body);
      if(!body.success)this.invalidCommand('INVALID_LEDGER_COMMAND');
      const scope=ResolveLedgerOpeningBodySchema.safeParse({incidentId:body.data.incidentId,allowedCameraIds:input.allowedCameraIds});
      if(!scope.success)this.invalidCommand('INVALID_CAMERA_SCOPE');
      return this.domain.resolveCommittedIncidentTaskContext({tenantId:input.tenantId,...scope.data}).then(value=>IncidentTaskContextResultSchema.parse(value));
    }
    if (command === 'operations.ledger.staff-workflow.read.v1') {
      const parsed = StaffWorkflowReadPayloadSchema.parse(input);
      return this.domain.readStaffWorkflow(parsed.tenantId, parsed.body).then(result => StaffWorkflowReadResultSchema.parse(result));
    }
    if (command === 'operations.ledger.staff-task.assign.v1') {
      const parsed = StaffTaskAssignPayloadSchema.parse(input);
      return this.domain.assignStaffTask(parsed.tenantId, parsed.body).then(result => StaffTaskAssignResultSchema.parse(result));
    }
    const schema = command === 'operations.ledger.events.review.v2' ? OperationsLedgerReviewV2PayloadSchema :
      command === 'operations.ledger.exceptions.decision.v2' ? OperationsLedgerDecisionV2PayloadSchema :
        command === 'operations.ledger.tasks.action.v1' ? OperationsLedgerTaskActionPayloadSchema :
          command === 'operations.ledger.tasks.capabilities.v1' ? OperationsLedgerTaskCapabilitiesPayloadSchema :
            command === 'operations.ledger.role-queue.list.v1' ? OperationsLedgerRoleQueueListPayloadSchema :
              command === 'operations.ledger.role-queue.ack.v1' ? OperationsLedgerRoleQueueAckPayloadSchema :
            command === 'operations.ledger.task-policy.list.v1' ? OperationsLedgerTaskPolicyListPayloadSchema :
            command === 'operations.ledger.task-policy.read.v1' ? OperationsLedgerTaskPolicyReadPayloadSchema :
              command === 'operations.ledger.task-policy.write.v1' ? OperationsLedgerTaskPolicyWritePayloadSchema : undefined;
    if (schema) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
      input = parsed.data;
    }
    const allowedCameraIds = this.cameraScope(input.allowedCameraIds);

    switch (command) {
      case 'operations.ledger.guest-identity-policy.read.v2':
        return this.domain.readGuestIdentityPolicy(input.tenantId).then(result => GuestIdentityPolicyResultV2Schema.parse(result));
      case 'operations.ledger.guest-identity-policy.write.v2': {
        const body = GuestIdentityPolicyOwnerWriteV2Schema.parse(input.body);
        return this.domain.writeGuestIdentityPolicy({ tenantId: input.tenantId, ...body }).then(result => GuestIdentityPolicyResultV2Schema.parse(result));
      }
      case 'operations.ledger.guest-visits.create.v2': {
        if (!allowedCameraIds?.length) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const { actorId, actorRole, request } = GuestIdentityOwnerCreateBodyV2Schema.parse(input.body);
        return this.domain.writeVisit({ tenantId: input.tenantId, allowedCameraIds, actorId, actorRole,
          siteId: request.siteId, areaId: request.areaId, commandId: request.commandId, expectedVersion: 0, action: 'create',
          visitRef: request.visitRef, hostRef: null, expectedFrom: request.expectedFrom, expectedUntil: request.expectedUntil, guestV2: request.particulars });
      }
      case 'operations.ledger.guest-visits.list.v2': {
        if (!allowedCameraIds?.length) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const body = GuestIdentityListV2Schema.parse(input.body);
        return this.domain.listGuestIdentities({ tenantId: input.tenantId, allowedCameraIds, ...body }).then(result => GuestIdentityOwnerReadV2Schema.array().max(body.limit).parse(result));
      }
      case 'operations.ledger.guest-visits.arrive.v2': {
        if (!allowedCameraIds?.length) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const { packagePresent, ...body } = GuestArrivalOwnerV2Schema.parse(input.body);
        return this.domain.writeVisit({ tenantId: input.tenantId, allowedCameraIds, ...body, action: 'arrive', guestPackagePresentAtArrival: packagePresent });
      }
      case 'operations.ledger.visits.choices.v1': {
        if (!allowedCameraIds?.length) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const parsed = ManualGuestOwnerChoicesBodySchema.safeParse(input.body);
        if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
        return this.domain.visitChoices({ tenantId: input.tenantId, siteId: parsed.data.siteId,
          allowedCameraIds, limit: parsed.data.limit });
      }
      case 'operations.ledger.visits.create.v1':
      case 'operations.ledger.visits.list.v1':
      case 'operations.ledger.visits.transition.v1': {
        if (!allowedCameraIds?.length) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        if (command === 'operations.ledger.visits.create.v1') {
          const parsed = ManualGuestOwnerCreateBodySchema.safeParse(input.body);
          if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
          return this.domain.writeVisit({ tenantId: input.tenantId, allowedCameraIds, ...parsed.data, action: 'create' });
        }
        if (command === 'operations.ledger.visits.list.v1') {
          const parsed = ManualGuestOwnerListBodySchema.safeParse(input.body);
          if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
          return this.domain.listVisits({ tenantId: input.tenantId, allowedCameraIds, ...parsed.data });
        }
        const parsed = ManualGuestOwnerTransitionBodySchema.safeParse(input.body);
        if (!parsed.success) this.invalidCommand('INVALID_LEDGER_COMMAND');
        return this.domain.writeVisit({ tenantId: input.tenantId, allowedCameraIds, ...parsed.data });
      }
      case 'operations.ledger.role-queue.list.v1': {
        if (!allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        return this.domain.listRoleEscalations({ tenantId: input.tenantId, roleId: this.requireString(input, 'roleId'), workflowId: typeof input.workflowId === 'string' ? input.workflowId : undefined, allowedCameraIds });
      }
      case 'operations.ledger.role-queue.ack.v1': {
        if (!allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const body = this.requireBody(input, ['actorId', 'roleId']);
        const identity = this.commandIdentity(body, true);
        return this.domain.acknowledgeRoleEscalation({ tenantId: input.tenantId, escalationId: this.requireString(input, 'escalationId'),
          eventId: this.requireString(input, 'eventId'), actorId: body.actorId, roleId: body.roleId,
          commandId: identity.commandId!, expectedVersion: identity.expectedVersion!, allowedCameraIds });
      }

      case 'operations.ledger.events':
        return this.domain.listEvents({
          ...this.listScope(input, allowedCameraIds),
          status: this.optionalString(input.status),
          from: this.optionalString(input.from),
          to: this.optionalString(input.to),
          limit: this.optionalString(input.limit),
        });
      case 'operations.ledger.events.review':
      case 'operations.ledger.events.review.v2': {
        const body = this.requireBody(input, ['status', 'actorId', 'actorRole']);
        const identity = this.commandIdentity(body, command.endsWith('.v2'));
        if (command.endsWith('.v2') && !allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        return this.domain.reviewEvent({
          tenantId: input.tenantId,
          eventId: this.requireString(input, 'eventId'),
          status: this.requireEnum(body, 'status', REVIEW_STATUSES),
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          requestId: body.requestId,
          allowedCameraIds,
          ...identity,
        });
      }
      case 'operations.ledger.exceptions.get':
        return this.domain.getException({
          tenantId: input.tenantId,
          exceptionId: this.requireString(input, 'exceptionId'),
          allowedCameraIds,
        });
      case 'operations.ledger.exceptions.decision':
      case 'operations.ledger.exceptions.decision.v2': {
        const body = this.requireBody(input, ['decision', 'actorId', 'actorRole']);
        const identity = this.commandIdentity(body, command.endsWith('.v2'));
        if (command.endsWith('.v2') && !allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        return this.domain.decideException({
          tenantId: input.tenantId,
          exceptionId: this.requireString(input, 'exceptionId'),
          decision: this.requireEnum(body, 'decision', EXCEPTION_DECISIONS),
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          assignToUserId: body.assignToUserId,
          requestId: body.requestId,
          allowedCameraIds,
          ...identity,
        });
      }
      case 'operations.ledger.task-policy.list.v1': {
        const parsed = OperationsLedgerTaskPolicyListPayloadSchema.parse(input);
        return this.domain.listTaskPolicies({ tenantId: input.tenantId, actorId: parsed.body.actorId, allowedCameraIds: parsed.allowedCameraIds, internalToken: String(input.internalToken), cursor: parsed.body.cursor, limit: parsed.body.limit });
      }
      case 'operations.ledger.task-policy.read.v1': {
        const parsed = OperationsLedgerTaskPolicyReadPayloadSchema.parse(input);
        return this.domain.readTaskPolicy(input.tenantId, parsed.body.workflowId, allowedCameraIds, parsed.body.eventId, parsed.body.scopedQueue);
      }
      case 'operations.ledger.task-policy.write.v1': {
        const body = this.requireBody(input, ['actorId', 'actorRole', 'commandId']);
        const parsed = OperationsLedgerTaskPolicyWritePayloadSchema.parse(input);
        return this.domain.writeTaskPolicy({ tenantId: input.tenantId, actorId: body.actorId, actorRole: body.actorRole,
          commandId: body.commandId, expectedRevision: parsed.body.expectedRevision, policy: parsed.body.policy, workflowId: parsed.body.workflowId, name: parsed.body.name, cameraIds: parsed.body.cameraIds, allowedCameraIds });
      }
      case 'operations.ledger.tasks.capabilities.v1': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        if (!allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        return this.domain.taskCapabilities({ tenantId: input.tenantId, eventId: this.requireString(input, 'eventId'),
          actorId: body.actorId, actorRole: body.actorRole, allowedCameraIds, workflowId: body.workflowId as string | undefined });
      }
      case 'operations.ledger.tasks.action.v1': {
        const body = this.requireBody(input, ['action', 'actorId', 'actorRole']);
        const identity = this.commandIdentity(body, true);
        if (!allowedCameraIds) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        const evidence = body.evidenceRefs;
        if (evidence !== undefined && (!evidence || typeof evidence !== 'object' || Array.isArray(evidence) ||
          Object.entries(evidence).some(([key, value]) => !['snapshotObjectId', 'clipObjectId', 'recordingId'].includes(key) ||
            typeof value !== 'string' || !value.trim() || value.length > 512))) this.invalidCommand('INVALID_LEDGER_TASK_EVIDENCE');
        if (body.assigneeId !== undefined && (typeof body.assigneeId !== 'string' || !body.assigneeId.trim() || body.assigneeId.length > 200))
          this.invalidCommand('INVALID_LEDGER_TASK_ASSIGNEE');
        return this.domain.taskAction({ tenantId: input.tenantId, eventId: this.requireString(input, 'eventId'),
          commandId: identity.commandId!, expectedVersion: identity.expectedVersion!,
          action: this.requireEnum(body, 'action', ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']),
          actorId: body.actorId, actorRole: body.actorRole, allowedCameraIds,
          assigneeId: body.assigneeId as string | undefined, workflowId: body.workflowId as string | undefined, expectedPolicyRevision: body.expectedPolicyRevision as string | undefined, evidenceRefs: evidence as Record<string, string> | undefined });
      }
      case 'operations.ledger.areas': {
        if (!('ticketingRoutingCameraId' in input)) return this.domain.listAreas(this.listScope(input, allowedCameraIds));
        const parsed = routingAreaReadScope.safeParse(input);
        if (!parsed.success) this.invalidCommand('INVALID_ROUTING_AREA_READ');
        const { tenantId, siteId, ticketingRoutingCameraId: registryId, allowedCameraIds: cameraScope } = parsed.data;
        if (!cameraScope.includes(registryId)) this.invalidCommand('CAMERA_SCOPE_REQUIRED');
        return this.domain.listTicketingRoutingAreasV3({ tenantId, siteId, registryId, allowedCameraIds: cameraScope });
      }
      case 'operations.ledger.areas.upsert': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        if (body.mode !== undefined) {
          const parsed = routingAreaCreateBody.safeParse(body);
          if (!parsed.success) this.invalidCommand('INVALID_ROUTING_AREA_CREATE');
          const { id, siteId, name, cameraIds: [registryId], actorId, actorRole, requestId } = parsed.data;
          if (allowedCameraIds?.length !== 1 || allowedCameraIds[0] !== registryId)
            this.invalidCommand('CAMERA_SCOPE_REQUIRED');
          return this.domain.createTicketingRoutingAreaV3({
            tenantId: input.tenantId, id, siteId, name, registryId, actorId, actorRole, requestId,
          });
        }
        return this.domain.upsertArea({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.rules':
        return this.domain.listRules(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.rule_templates':
        return this.domain.listRuleTemplates(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.rule_instances.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createRuleInstance({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.rule_instances.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateRuleInstance({
          tenantId: input.tenantId,
          ruleId: this.requireString(input, 'ruleId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.contexts':
        return this.domain.listContexts(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.contexts.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createContext({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.contexts.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateContext({
          tenantId: input.tenantId,
          contextId: this.requireString(input, 'contextId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.camera_capabilities':
        return this.domain.listCameraCapabilities(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.evidence_health':
        return this.domain.listEvidenceHealth(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.camera_capabilities.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateCameraCapability({
          tenantId: input.tenantId,
          cameraId: this.requireString(input, 'cameraId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.area_camera_mappings':
        return this.domain.listAreaCameraMappings(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.report_data':
        return this.domain.getReportData({
          ...this.listScope(input, allowedCameraIds),
          section: this.optionalString(input.section),
          from: this.optionalString(input.from), to: this.optionalString(input.to),
          cursor: this.optionalString(input.cursor),
          limit: input.limit === undefined ? undefined : Number(input.limit),
        });
      case 'operations.ledger.reports.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createReport({
          tenantId: input.tenantId,
          // Unlike every other body on this boundary, createReport declares a
          // structured body (siteId/from/to/sections) and none of it is checked
          // here. siteId is still caught downstream by getSettingsOrThrow; the
          // date range and section list are not checked anywhere. The cast is
          // narrowed to this one field so the rest of the call stays typed.
          body: body as unknown as Parameters<
            OperationsLedgerDomainService['createReport']
          >[0]['body'],
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.reports.get':
        return this.domain.getReport({
          tenantId: input.tenantId,
          reportId: this.requireString(input, 'reportId'),
          allowedCameraIds,
        });
      case 'operations.ledger.lpr_visit_decision.record':
        return this.domain.publishLprVisitDecision(this.omitInternalToken(input) as never);
      case 'operations.ledger.calibration_published':
        return this.domain.publishDrawingCalibrationEvent(this.omitInternalToken(input) as never);
      case 'operations.ledger.outbox.replay':
        return this.domain.replayOperationsLedgerOutbox({
          tenantId: input.tenantId,
          limit: this.optionalNumber(input.limit),
          eventIds: Array.isArray(input.eventIds) ? input.eventIds.map(String) : undefined,
          includeDeadLettered: input.includeDeadLettered === true,
        });
      case 'operations.ledger.analytics_events.publish':
        if (Array.isArray(input.auditEvents)) {
          return this.domain.publishAuditEvents(
            input.tenantId,
            input.auditEvents as Array<Record<string, unknown>>,
          );
        }
        if (!Array.isArray(input.events)) {
          throw new RpcException({ statusCode: 400, error: 'EVENTS_REQUIRED' });
        }
        return this.domain.publishAnalyticsEvents(
          input.tenantId,
          input.events as Array<Record<string, unknown>>,
        );
    }
  }

  /**
   * Public seam for `operations-ledger.tenant.purge`, which is a flat `{tenantId, purgeId,
   * internalToken}` cross-service contract (`TenantPurgeRequest` in `@veyviz/contracts`) rather
   * than one of this service's own enveloped commands -- it does not go through `handleCommand`'s
   * switch. Reuses the same tenant/token guard every other command here already runs, so the purge
   * handler cannot be authorized more loosely than the rest of this service.
   */
  authorizeTenantPurge(payload: unknown): { tenantId: string } {
    const { tenantId } = this.requireAuthorizedPayload(payload);
    return { tenantId };
  }

  private requireAuthorizedPayload(payload: unknown): AuthorizedOperationsLedgerPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new RpcException({ statusCode: 400, error: 'INVALID_OPERATIONS_LEDGER_PAYLOAD' });
    }
    const input = payload as Record<string, unknown>;
    const tenantId = this.readString(input.tenantId).trim();
    if (!tenantId) {
      throw new RpcException({ statusCode: 400, error: 'TENANT_REQUIRED' });
    }
    const suppliedToken = this.readString(input.internalToken).trim();
    if (!suppliedToken || suppliedToken !== this.readInternalServiceToken()) {
      throw new RpcException({ statusCode: 403, error: 'INVALID_INTERNAL_TOKEN' });
    }
    return { ...input, tenantId };
  }

  // Generic over the field names so the caller gets `string` back for the fields it
  // asked for. Declaring `fields: string[]` widened every one of them to `unknown`,
  // which is why every call site used to erase its whole argument with `as never` --
  // and an argument typed `never` also stops the compiler noticing a misspelled or
  // missing field on the way to the domain service.
  private requireBody<Field extends string>(
    input: AuthorizedOperationsLedgerPayload,
    fields: readonly Field[],
  ) {
    if (!input.body || typeof input.body !== 'object' || Array.isArray(input.body)) {
      throw new RpcException({ statusCode: 400, error: 'BODY_REQUIRED' });
    }
    const body = input.body as Record<string, unknown>;
    for (const field of fields) this.requireString(body, field);
    // The loop above proves the named fields are non-empty strings. The three below
    // are not checked by anything; they are forwarded exactly as they arrived, which
    // is what this boundary has always done with them.
    return body as Record<string, unknown> &
      Record<Field, string> & { note?: string; assignToUserId?: string; requestId?: string };
  }

  private requireString(input: Record<string, unknown>, field: string) {
    const value = this.readString(input[field]).trim();
    if (!value) {
      throw new RpcException({ statusCode: 400, error: 'FIELD_REQUIRED', field });
    }
    return value;
  }

  private invalidCommand(error: string): never {
    throw new RpcException({ statusCode: 400, error });
  }

  private commandIdentity(body: Record<string, unknown>, required: boolean) {
    if (!required && body.commandId === undefined && body.expectedVersion === undefined) return {};
    if (typeof body.commandId !== 'string' || !body.commandId.trim() || body.commandId.length > 200 ||
      !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 0)
      this.invalidCommand('INVALID_LEDGER_COMMAND');
    return { commandId: body.commandId.trim(), expectedVersion: body.expectedVersion as number };
  }

  private cameraScope(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 500 || value.some(id => typeof id !== 'string' || !id.trim() || id.length > 1000))
      this.invalidCommand('INVALID_CAMERA_SCOPE');
    return value.map(id => id.trim());
  }

  private readInternalServiceToken(): string {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (tokenFile) {
      const token = readFileSync(tokenFile, 'utf8').trim();
      if (!token) {
        throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_FILE_EMPTY' });
      }
      return token;
    }
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_REQUIRED' });
    }
    return token;
  }

  private omitInternalToken(payload: AuthorizedOperationsLedgerPayload) {
    const { internalToken: _internalToken, ...safePayload } = payload;
    return safePayload;
  }

  private optionalNumber(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  private optionalString(value: unknown) {
    const text = this.readString(value).trim();
    return text || undefined;
  }

  private requireEnum<T extends string>(
    input: Record<string, unknown>,
    field: string,
    allowed: readonly T[],
  ): T {
    const value = this.requireString(input, field);
    if (!allowed.includes(value as T)) {
      throw new RpcException({ statusCode: 400, error: 'FIELD_INVALID', field });
    }
    return value as T;
  }

  // The optional scope superset the list commands accept; each one reads only the fields it
  // declares. Building it explicitly keeps the internal service token — and anything else the
  // caller sent — out of the domain layer.
  private listScope(
    input: AuthorizedOperationsLedgerPayload,
    allowedCameraIds: string[] | undefined,
  ) {
    return {
      tenantId: input.tenantId,
      siteId: this.optionalString(input.siteId),
      areaId: this.optionalString(input.areaId),
      allowedCameraIds,
    };
  }

  private readString(value: unknown) {
    return typeof value === 'string' ? value : '';
  }
}
