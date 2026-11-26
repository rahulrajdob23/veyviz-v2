import { Controller } from '@nestjs/common';
import { Ctx, MessagePattern, Payload, type TcpContext } from '@nestjs/microservices';
import {
  OPERATIONS_LEDGER_COMMANDS,
  type OperationsLedgerCommand,
} from './contracts/operations-ledger-command-contracts';
import { OperationsLedgerTenantPurgeService } from './domain/tenant-purge.service';
import { OperationsLedgerService } from './operations-ledger.service';
import { readAlertsTicketOpeningReservation } from './services/incident-task-opening.client';
import { isLedgerTicketingTlsContext } from './ticketing-ledger-transport';

@Controller()
export class OperationsLedgerCommandController {
  static readonly commands = OPERATIONS_LEDGER_COMMANDS;

  constructor(
    private readonly operationsLedger: OperationsLedgerService,
    private readonly tenantPurge: OperationsLedgerTenantPurgeService,
  ) {}

  /**
   * Pack 06 WI-4's purge command for operations-ledger. `cmd` is a string literal on purpose --
   * `tools/contracts/generate-internal-command-catalog.mjs` resolves the catalog from the literal
   * and cannot see a bare imported constant here, same as `iam.tenant.purge`'s own comment says.
   *
   * `TenantPurgeRequest` is flat (`{tenantId, purgeId}` plus `internalToken` on the wire) --
   * `authorizeTenantPurge` runs the same guard every other command on this controller runs and
   * hands back the tenant id; `purgeId` is advisory and this handler does not need it.
   */
  @MessagePattern({ cmd: 'operations-ledger.tenant.purge' })
  purgeTenant(@Payload() payload: unknown) {
    const { tenantId } = this.operationsLedger.authorizeTenantPurge(payload);
    return this.tenantPurge.purgeTenant(tenantId);
  }

  @MessagePattern({ cmd: 'operations.ledger.events' })
  events(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.events', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.visit-follow-up.binding.read.v1' })
  readVisitFollowUpBinding(@Payload() payload:unknown) { return this.operationsLedger.readVisitFollowUpBinding(payload); }

  @MessagePattern({ cmd: 'operations.ledger.visit-follow-up.receipt.read.v1' })
  readVisitFollowUpReceipt(@Payload() payload:unknown) { return this.operationsLedger.readVisitFollowUpReceipt(payload); }

  @MessagePattern({ cmd: 'operations.ledger.visits.create.v1' })
  createVisit(@Payload() payload: unknown) { return this.delegate('operations.ledger.visits.create.v1', payload); }
  @MessagePattern({ cmd: 'operations.ledger.guest-identity-policy.read.v2' })
  readGuestIdentityPolicy(@Payload() payload: unknown) { return this.delegate('operations.ledger.guest-identity-policy.read.v2', payload); }
  @MessagePattern({ cmd: 'operations.ledger.guest-identity-policy.write.v2' })
  writeGuestIdentityPolicy(@Payload() payload: unknown) { return this.delegate('operations.ledger.guest-identity-policy.write.v2', payload); }
  @MessagePattern({ cmd: 'operations.ledger.guest-visits.create.v2' })
  createGuestVisit(@Payload() payload: unknown) { return this.delegate('operations.ledger.guest-visits.create.v2', payload); }
  @MessagePattern({ cmd: 'operations.ledger.guest-visits.list.v2' })
  listGuestVisits(@Payload() payload: unknown) { return this.delegate('operations.ledger.guest-visits.list.v2', payload); }
  @MessagePattern({ cmd: 'operations.ledger.guest-visits.arrive.v2' })
  arriveGuestVisit(@Payload() payload: unknown) { return this.delegate('operations.ledger.guest-visits.arrive.v2', payload); }

  @MessagePattern({ cmd: 'operations.ledger.visits.choices.v1' })
  visitChoices(@Payload() payload: unknown) { return this.delegate('operations.ledger.visits.choices.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.visits.list.v1' })
  listVisits(@Payload() payload: unknown) { return this.delegate('operations.ledger.visits.list.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.visits.transition.v1' })
  transitionVisit(@Payload() payload: unknown) { return this.delegate('operations.ledger.visits.transition.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.events.review' })
  reviewEvent(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.events.review', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.events.review.v2' })
  reviewEventV2(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.events.review.v2', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.exceptions.decision.v2' })
  decideExceptionV2(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.exceptions.decision.v2', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.role-queue.list.v1' })
  listRoleQueue(@Payload() payload: unknown) { return this.delegate('operations.ledger.role-queue.list.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.role-queue.ack.v1' })
  acknowledgeRoleQueue(@Payload() payload: unknown) { return this.delegate('operations.ledger.role-queue.ack.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.tasks.action.v1' })
  taskAction(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.tasks.action.v1', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.incidents.task-status.v2' })
  incidentTaskStatusV2(@Payload() payload: unknown) {return this.delegate('operations.ledger.incidents.task-status.v2',payload);}

  @MessagePattern({ cmd: 'operations.ledger.incidents.task-context.v1' })
  incidentTaskContext(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.incidents.task-context.v1', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.staff-workflow.read.v1' })
  staffWorkflow(@Payload() payload: unknown) { return this.delegate('operations.ledger.staff-workflow.read.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.staff-workflow.routing-fact.read.v3' })
  routingWorkflowFact(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    return this.operationsLedger.readTicketingRoutingWorkflowFact(payload, context);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas.routing-fact.read.v3' })
  routingAreaFact(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    return this.operationsLedger.readTicketingRoutingAreaFact(payload, context);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas.routing-fact.attest.v3' })
  routingAreaAssertion(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    return this.operationsLedger.readTicketingRoutingAreaAssertionForIam(payload, context);
  }

  @MessagePattern({ cmd: 'operations.ledger.tickets.open.lookup.v3' })
  ticketOpeningLookup(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    return this.operationsLedger.readReservedTicketV3(payload, context);
  }

  @MessagePattern({ cmd: 'operations.ledger.tickets.open.v3' })
  openTicket(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    return this.operationsLedger.openReservedTicketV3(payload, readAlertsTicketOpeningReservation, context);
  }

  @MessagePattern({ cmd: 'operations.ledger.command-tower.read.v3' })
  readCommandTower(@Payload() payload: unknown) {
    return this.operationsLedger.readCommandTowerV3(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.command-tower.read.core.v3' })
  readCommandTowerFromCore(@Payload() payload: unknown, @Ctx() context?: TcpContext) {
    if (!isLedgerTicketingTlsContext(context, process.env)) return null;
    return this.operationsLedger.readCommandTowerCoreV3(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.staff-task.assign.v1' })
  staffTaskAssign(@Payload() payload: unknown) { return this.delegate('operations.ledger.staff-task.assign.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.staff-task.assign.v2' })
  staffTaskAssignV2(@Payload() payload: unknown) { return this.delegate('operations.ledger.staff-task.assign.v2', payload); }

  @MessagePattern({ cmd: 'operations.ledger.staff-task.assignment.read.v1' })
  staffTaskAssignmentRead(@Payload() payload: unknown) { return this.delegate('operations.ledger.staff-task.assignment.read.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.staff-task.current.read.v1' })
  staffTaskCurrentRead(@Payload() payload: unknown) { return this.delegate('operations.ledger.staff-task.current.read.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.tasks.capabilities.v1' })
  taskCapabilities(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.tasks.capabilities.v1', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.task-policy.list.v1' })
  taskPolicyList(@Payload() payload: unknown) { return this.delegate('operations.ledger.task-policy.list.v1', payload); }

  @MessagePattern({ cmd: 'operations.ledger.task-policy.read.v1' })
  taskPolicyRead(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.task-policy.read.v1', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.task-policy.write.v1' })
  taskPolicyWrite(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.task-policy.write.v1', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.task-policy.write.v3' })
  taskPolicyWriteV3(@Payload() payload: unknown) {
    return this.operationsLedger.handleTaskPolicyWriteV3(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.exceptions.get' })
  getException(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.exceptions.get', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.exceptions.decision' })
  decideException(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.exceptions.decision', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas' })
  areas(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.areas', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas.upsert' })
  upsertArea(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.areas.upsert', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rules' })
  rules(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.rules', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_templates' })
  ruleTemplates(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.rule_templates', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_instances.create' })
  createRuleInstance(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.rule_instances.create', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_instances.update' })
  updateRuleInstance(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.rule_instances.update', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts' })
  contexts(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.contexts', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts.create' })
  createContext(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.contexts.create', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts.update' })
  updateContext(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.contexts.update', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.camera_capabilities' })
  cameraCapabilities(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.camera_capabilities', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.evidence_health' })
  evidenceHealth(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.evidence_health', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.camera_capabilities.update' })
  updateCameraCapability(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.camera_capabilities.update', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.area_camera_mappings' })
  areaCameraMappings(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.area_camera_mappings', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.report_data' })
  reportData(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.report_data', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.reports.create' })
  createReport(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.reports.create', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.reports.get' })
  getReport(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.reports.get', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.lpr_visit_decision.record' })
  lprVisitDecision(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.lpr_visit_decision.record', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.calibration_published' })
  calibrationPublished(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.calibration_published', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.outbox.replay' })
  replayOutbox(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.outbox.replay', payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.analytics_events.publish' })
  publishAnalyticsEvents(@Payload() payload: unknown) {
    return this.delegate('operations.ledger.analytics_events.publish', payload);
  }

  private delegate(command: OperationsLedgerCommand, payload: unknown) {
    return this.operationsLedger.handleCommand(command, payload);
  }
}
