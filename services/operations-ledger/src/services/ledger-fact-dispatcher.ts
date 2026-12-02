import {LedgerTaskTransitionIdentitySchema} from '@veyviz/contracts/dist/ledger-task-transition-v1';
import {GENERIC_LEDGER_FACT_COMMAND,GenericLedgerFactSchema,GenericLedgerFactReceiptSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import { TICKET_INCIDENT_RESOLUTION_COMMAND_V3, TicketIncidentResolutionFactV3Schema, TICKET_TRANSITION_EVENT_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import {OperationsGenericAlertSourceSchema} from '@veyviz/shared/dist/domain/operations-ledger';
import { businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import { firstValueFrom, timeout } from 'rxjs';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { OperationsLedgerOutboxEventEntity } from '../models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity } from '../models/operations-alert-triage-transition.model';
import { OperationsAlertTriageTenantFenceEntity } from '../models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerEventEntity, OperationsLedgerTicketV3Schema } from '../models/operations-ledger-event.model';
import { OperationsAuditLogEntity } from '../models/operations-audit-log.model';
import { createAlertsTicketingClient, requireAlertsTicketingPort } from './incident-task-opening.client';

const TYPES = ['operations.ledger.task.transition.v1', 'operations.ledger.action.overdue.v1', 'operations.ledger.task.acceptance-overdue.v1'];
@Injectable()
export class LedgerFactDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LedgerFactDispatcher.name);
  private client?: ClientProxy;
  private ticketingClient?: ClientProxy;
  private ticketingTenant?: string;
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(@InjectModel(OperationsLedgerOutboxEventEntity.name) private readonly outbox: Model<OperationsLedgerOutboxEventEntity>,
    @InjectModel(OperationsAlertTriageTransitionEntity.name) private readonly projections: Model<OperationsAlertTriageTransitionEntity>) {}
  onModuleInit() {
    if (process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase() === 'true') {
      this.client = createInternalTcpClient({ hostEnvKeys: ['ALERTS_SERVICE_HOST'], portEnvKeys: ['ALERTS_SERVICE_PORT'],
        tlsEnabledEnvKeys: ['ALERTS_SERVICE_TLS_ENABLED'], defaultHost: 'alerts-service', defaultPort: 7001 });
    }
    const tenant = process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
    if (tenant && process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true') {
      try {
        this.ticketingClient = createAlertsTicketingClient(requireAlertsTicketingPort(tenant));
        this.ticketingTenant = tenant;
      } catch { this.logger.warn('Ticket resolution transport is unavailable'); }
    }
    if (!this.client && !this.ticketingClient) return;
    this.poller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 15000 }, async () => {
      try { return await this.dispatchOne(); } catch { this.logger.warn('Ledger fact dispatch failed'); return false; }
    });
  }
  async onModuleDestroy() { this.poller?.stop(); await Promise.all([this.client?.close(), this.ticketingClient?.close()]); }
  async dispatchOne(now = new Date()): Promise<boolean> {
    if (this.draining || (!this.client && !this.ticketingClient)) return false;
    this.draining = true;
    let row: any;
    try {
      const stale = new Date(now.getTime() - 60000);
      const enabled = process.env.LEDGER_FACT_RESERVATIONS_ENABLED?.trim().toLowerCase() === 'true';
      const eligible = [];
      if (this.client) eligible.push({ eventType: { $in: TYPES }, ...(!enabled ? { 'ledgerFactDelivery.state': 'reserved' } : {}) });
      if (this.ticketingClient) eligible.push({ tenantId: this.ticketingTenant, eventType: TICKET_TRANSITION_EVENT_V3,
        sourceService: 'operations-ledger', 'envelope.action': { $in: ['resolve', 'verify'] } });
      const typeFilter = eligible.length === 1 ? eligible[0] : { $and: [{ $or: eligible }] };
      row = await this.outbox.findOneAndUpdate({ direction: 'outbound',
        ...typeFilter,
        $or: [{ status: 'pending', availableAt: { $lte: now } }, { status: 'processing', processingStartedAt: { $lte: stale } }] },
        { $set: { status: 'processing', processingStartedAt: now }, $inc: { attempts: 1 } },
        { sort: { availableAt: 1, id: 1 }, new: true }).lean().exec();
      if (!row) return false;
      const envelope = row.envelope as Record<string, any>;
      if (!envelope || envelope.tenantId !== row.tenantId || envelope.eventId !== row.eventId || envelope.eventType !== row.eventType)
        throw new Error('ledger_fact_owner_row_mismatch');
      if (row.eventType === TICKET_TRANSITION_EVENT_V3) {
        if (!this.ticketingClient || this.ticketingTenant !== row.tenantId) throw new Error('ledger_ticket_resolution_transport_unavailable');
        return await this.dispatchTicketResolution(row, now, this.ticketingClient);
      }
      if (!this.client) throw new Error('ledger_fact_transport_unavailable');
      if(envelope.sourceKind!==undefined&&envelope.sourceKind!=='generic_alert')throw new Error('ledger_fact_owner_row_mismatch');
      const sourceIds = Array.isArray(envelope.sourceEventIds) ? envelope.sourceEventIds : [];
      const acceptance = row.eventType === 'operations.ledger.task.acceptance-overdue.v1';
      if (acceptance && row.sourceService !== 'operations-ledger') throw new Error('ledger_fact_owner_row_mismatch');
      const actorId = acceptance ? 'operations-ledger-service' : envelope.actorId;
      if (!sourceIds.length || sourceIds.length > 100 || sourceIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > 200) || !envelope.cameraId || !actorId) throw new Error('ledger_fact_link_unavailable');
      const registryId = envelope.registryId === undefined ? envelope.cameraId : envelope.registryId;
      if (typeof registryId !== 'string' || !registryId.trim() || registryId !== registryId.trim() || registryId.length > 200) throw new Error('ledger_fact_link_unavailable');
      const tokenFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
      const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : '';
      if (!internalToken) throw new Error('ledger_fact_token_unavailable');
      const body = await this.withFence(row.tenantId, async session => {
        const claimed: any = await this.outbox.findOne({ _id: row._id, status: 'processing', processingStartedAt: now }).session(session).lean().exec();
        if (!claimed) throw new Error('ledger_fact_claim_lost');
        if (claimed.ledgerFactDelivery) {
          if (claimed.ledgerFactDelivery.state !== 'reserved') throw new Error('ledger_fact_reservation_invalid');
          return claimed.ledgerFactDelivery.body;
        }
        if(envelope.sourceKind==='generic_alert'){
          const ledgerEvent=await this.outbox.db.model<OperationsLedgerEventEntity>(OperationsLedgerEventEntity.name).findOne({tenantId:row.tenantId,id:row.eventId}).session(session).lean().exec();
          if(!ledgerEvent||ledgerEvent.sourceKind!=='generic_alert')throw new Error('ledger_fact_link_unavailable');
          const source=OperationsGenericAlertSourceSchema.safeParse(ledgerEvent.genericSource);
          if(!source.success||!TYPES.includes(row.eventType)||row.sourceService!=='operations-ledger'||
            ledgerEvent.registryId!==registryId||ledgerEvent.cameraId!==registryId||!ledgerEvent.siteId||
            !sourceIds.includes(source.data.sourceEventId)||!isDeepStrictEqual(ledgerEvent.sourceEventIds,sourceIds))throw new Error('ledger_fact_link_unavailable');
          const occurredAt=envelope.occurredAt==null?NaN:new Date(envelope.occurredAt).getTime();
          const deadlineType=acceptance?'acceptance':row.eventType==='operations.ledger.action.overdue.v1'?'attendance':undefined;
          const rawDeadline=acceptance?envelope.acceptanceDueAt:envelope.dueAt,deadlineAt=deadlineType&&rawDeadline!=null?new Date(rawDeadline).getTime():undefined;
          if(deadlineType&&(!Number.isSafeInteger(deadlineAt)||deadlineAt!<0||deadlineAt!>occurredAt||typeof envelope.taskPolicyRevision!=='string'||
            !envelope.taskPolicyRevision.trim()||typeof envelope.taskCycleId!=='string'||!envelope.taskCycleId.trim()))throw new Error('ledger_deadline_evidence_unavailable');
          const clock=envelope.clockProof,clockProof=deadlineType&&clock&&businessTransitionClockBound(clock.before,clock.after,occurredAt)?clock:undefined;
          const value=GenericLedgerFactSchema.parse({tenantId:row.tenantId,factId:row.idempotencyKey,eventId:row.eventId,incidentId:source.data.incidentId,
            cameraId:registryId,registryId,opening:{sourceKind:'generic_alert',siteId:ledgerEvent.siteId,registryId,...source.data},sourceEventIds:sourceIds,
             taskVersion:envelope.taskVersion,actorId,occurredAt,eventType:row.eventType,action:deadlineType?'overdue':envelope.action,evidenceRefs:envelope.evidenceRefs??{},
             ...(deadlineType?{deadline:{kind:deadlineType,taskPolicyRevision:envelope.taskPolicyRevision,taskCycleId:envelope.taskCycleId,deadlineAt,...(clockProof?{clockProof}:{})}}:
               {taskTransition:{taskCycleId:envelope.taskCycleId,commandId:envelope.commandId}})});
          const saved=await this.outbox.updateOne({_id:row._id,status:'processing',processingStartedAt:now,ledgerFactDelivery:{$exists:false}},
            {$set:{ledgerFactDelivery:{state:'reserved',body:value}}},{session});
          if(saved.modifiedCount!==1)throw new Error('ledger_fact_claim_lost');return value;
        }
        const match = { tenantId: row.tenantId, cameraId: registryId, 'event.opening.sourceEventId': { $in: sourceIds } };
        const selected: any = await this.projections.findOne(match).session(session).maxTimeMS(5000).lean().exec();
        const opening = selected?.event?.opening;
        const openingFields = ['ruleId', 'episodeId', 'registryId', 'openingAlertId', 'sourceEventId'];
        if (!selected || typeof selected.incidentId !== 'string' || !selected.incidentId || opening?.registryId !== registryId ||
            openingFields.some(field => typeof opening?.[field] !== 'string' || !opening[field]))
          throw new Error('ledger_fact_link_unavailable');
        const conflict = await this.projections.findOne({ ...match, $or: [
          { incidentId: { $ne: selected.incidentId } },
          ...openingFields.map(field => ({ [`event.opening.${field}`]: { $ne: opening[field] } })),
        ] }).session(session).maxTimeMS(5000).lean().exec();
        if (conflict) throw new Error('ledger_fact_link_unavailable');
        const deadlineType = acceptance ? 'acceptance' : row.eventType === 'operations.ledger.action.overdue.v1' ? 'attendance' : undefined;
        const rawDeadline = acceptance ? envelope.acceptanceDueAt : envelope.dueAt;
        const deadlineAt = deadlineType && rawDeadline != null ? new Date(rawDeadline).getTime() : undefined;
        const occurredAt = envelope.occurredAt == null ? NaN : new Date(envelope.occurredAt).getTime();
        const hasDeadline = !!deadlineType && typeof envelope.taskPolicyRevision === 'string' && !!envelope.taskPolicyRevision.trim() &&
          typeof envelope.taskCycleId === 'string' && !!envelope.taskCycleId.trim() && Number.isSafeInteger(deadlineAt) &&
          Number.isSafeInteger(occurredAt) && deadlineAt! >= 0 && deadlineAt! <= occurredAt;
        if (acceptance && !hasDeadline) throw new Error('ledger_deadline_evidence_unavailable');
        const clock = envelope.clockProof;
        const clockProof = hasDeadline && clock && businessTransitionClockBound(clock.before, clock.after, occurredAt) ? clock : undefined;
        const transition=deadlineType?undefined:LedgerTaskTransitionIdentitySchema.safeParse({taskCycleId:envelope.taskCycleId,commandId:envelope.commandId});
        if(!deadlineType&&envelope.action==='verify'&&row.sourceService!=='operations-ledger')throw new Error('ledger_fact_owner_row_mismatch');
        const taskTransition=transition?.success&&row.sourceService==='operations-ledger'?transition.data:undefined;
        const value = { tenantId: row.tenantId, factId: row.idempotencyKey, incidentId: selected.incidentId,
          cameraId: envelope.cameraId, ...(envelope.registryId === undefined ? {} : { registryId }), opening, eventId: row.eventId, eventType: row.eventType,
          sourceEventIds: sourceIds, taskVersion: envelope.taskVersion, actorId, occurredAt,
          ...(hasDeadline ? { deadline: { kind: deadlineType, taskPolicyRevision: envelope.taskPolicyRevision, taskCycleId: envelope.taskCycleId, deadlineAt, ...(clockProof ? { clockProof } : {}) } } : {}),
          ...(taskTransition?{taskTransition}:{}),action: deadlineType ? 'overdue' : envelope.action,
          evidenceRefs: envelope.evidenceRefs ?? {} };
        const saved = await this.outbox.updateOne({ _id: row._id, status: 'processing', processingStartedAt: now,
          ledgerFactDelivery: { $exists: false } }, { $set: { ledgerFactDelivery: { state: 'reserved', body: value } } }, { session });
        if (saved.modifiedCount !== 1) throw new Error('ledger_fact_claim_lost');
        return value;
      });
      const generic=GenericLedgerFactSchema.safeParse(body);
      if(envelope.sourceKind==='generic_alert'&&!generic.success)throw new Error('ledger_fact_reservation_invalid');
      const receipt: any = await firstValueFrom(this.client.send({ cmd: generic.success?GENERIC_LEDGER_FACT_COMMAND:'alerts.ledger.fact.accept.v1' },
        { tenantId: row.tenantId, internalToken, body }).pipe(timeout(5000)));
      if(generic.success){const ack=GenericLedgerFactReceiptSchema.safeParse(receipt);
        if(!ack.success||ack.data.tenantId!==row.tenantId||ack.data.factId!==row.idempotencyKey||ack.data.incidentId!==generic.data.incidentId||
          ack.data.eventId!==row.eventId||ack.data.bodyHash!==ruleEpisodeHash(generic.data)||
          ('deadline' in generic.data?!ack.data.deadline||ack.data.deadline.kind!==generic.data.deadline.kind||ack.data.deadline.taskPolicyRevision!==generic.data.deadline.taskPolicyRevision||
            ack.data.deadline.taskCycleId!==generic.data.deadline.taskCycleId||ack.data.deadline.deadlineAt!==generic.data.deadline.deadlineAt:
            !ack.data.taskTransition||ack.data.taskTransition.taskCycleId!==generic.data.taskTransition.taskCycleId||ack.data.taskTransition.commandId!==generic.data.taskTransition.commandId))throw new Error('ledger_fact_invalid_receipt');
      }else if (!receipt || receipt.accepted !== true || receipt.tenantId !== row.tenantId || receipt.factId !== row.idempotencyKey ||
          receipt.incidentId !== body.incidentId || !Number.isSafeInteger(receipt.revision)) throw new Error('ledger_fact_invalid_receipt');
      await this.withFence(row.tenantId, async session => {
        const saved = await this.outbox.updateOne({ _id: row._id, status: 'processing', processingStartedAt: now,
          'ledgerFactDelivery.state': 'reserved' },
        { $set: { status: 'processed', processedAt: new Date(), 'ledgerFactDelivery.state': 'accepted' }, $unset: { processingStartedAt: 1 } }, { session });
        if (saved.modifiedCount !== 1) throw new Error('ledger_fact_claim_lost');
        return true;
      });
      return true;
    } catch {
      if (row) await this.outbox.updateOne({ _id: row._id, status: 'processing', processingStartedAt: now, attempts: row.attempts },
        { $set: { status: 'pending', availableAt: new Date(now.getTime() + 60000), lastErrorCode: 'LEDGER_FACT_PENDING' }, $unset: { processingStartedAt: 1 } });
      return false;
    } finally { this.draining = false; }
  }

  private async dispatchTicketResolution(row: OperationsLedgerOutboxEventEntity & { _id: unknown }, now: Date, client: ClientProxy) {
    const fact = TicketIncidentResolutionFactV3Schema.parse(row.envelope);
    const factId = `ticket-transition:${ruleEpisodeHash([fact.tenantId, fact.eventId, fact.cycleId, fact.commandId])}`;
    if (row.sourceService !== 'operations-ledger' || row.id !== factId || row.idempotencyKey !== factId)
      throw new Error('ledger_ticket_resolution_row_mismatch');
    const claim = { _id: row._id, status: 'processing', processingStartedAt: now, attempts: row.attempts };
    const terminal = await this.withFence(fact.tenantId, async session => {
      const event = await this.outbox.db.model<OperationsLedgerEventEntity>(OperationsLedgerEventEntity.name)
        .findOne({ tenantId: fact.tenantId, id: fact.eventId, siteId: fact.siteId, registryId: fact.registryId, cameraId: fact.registryId,
          sourceKind: 'generic_alert', sourceEventIds: fact.sourceEventId, 'genericSource.incidentId': fact.incidentId,
          'genericSource.openingAlertId': fact.openingAlertId, 'genericSource.sourceEventId': fact.sourceEventId })
        .select('+ticketV3').session(session).lean().exec();
      const audit = await this.outbox.db.model<OperationsAuditLogEntity>(OperationsAuditLogEntity.name)
        .findOne({ tenantId: fact.tenantId, entityType: 'operations-ledger-ticket-v3', entityId: fact.eventId,
          commandId: fact.commandId, action: `ticket.${fact.action}`, actorId: fact.actorId }).session(session).lean().exec();
      const ticket = OperationsLedgerTicketV3Schema.safeParse(event?.ticketV3);
      if (!event || !ticket.success || !audit || !isDeepStrictEqual(audit.commandOutcome, fact))
        throw new Error('ledger_ticket_resolution_uncommitted');
      if (event.version > fact.eventVersion) return false;
      if (event.version !== fact.eventVersion || ticket.data.cycleId !== fact.cycleId || ticket.data.state !== fact.state)
        throw new Error('ledger_ticket_resolution_state_mismatch');
      return fact.action === 'verify' || !ticket.data.verificationRequired;
    });
    if (terminal) {
      const tokenFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
      const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : '';
      if (!internalToken) throw new Error('ledger_fact_token_unavailable');
      const receipt: unknown = await firstValueFrom(client.send({ cmd: TICKET_INCIDENT_RESOLUTION_COMMAND_V3 },
        { tenantId: fact.tenantId, internalToken, body: fact }).pipe(timeout(5000)));
      if (!isDeepStrictEqual(receipt, { accepted: true, bodyHash: ruleEpisodeHash(fact) }))
        throw new Error('ledger_ticket_resolution_invalid_receipt');
    }
    const saved = await this.withFence(fact.tenantId, session => this.outbox.updateOne(claim,
      { $set: { status: 'processed', processedAt: new Date() }, $unset: { processingStartedAt: 1, lastErrorCode: 1 } }, { session }).exec());
    return saved.modifiedCount === 1;
  }

  private async withFence<T>(tenantId: string, operation: (session: import('mongoose').ClientSession) => Promise<T>): Promise<T> {
    const connection = this.outbox.db;
    if (!connection || this.projections.db !== connection) throw new Error('ledger_fact_models_require_same_mongo_connection');
    const fences = connection.model<OperationsAlertTriageTenantFenceEntity>(OperationsAlertTriageTenantFenceEntity.name);
    const session = await connection.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const fence = await fences.findOneAndUpdate({ _id: tenantId }, { $inc: { version: 1 } },
          { upsert: true, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
        if (!fence || fence.purgedAt) throw new Error('ledger_fact_tenant_purged');
        return operation(session);
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
      if (result === undefined) throw new Error('ledger_fact_transaction_no_result');
      return result;
    } finally { await session.endSession(); }
  }

}
