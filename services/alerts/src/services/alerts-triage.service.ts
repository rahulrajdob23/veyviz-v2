import { AppService } from '../app.service';
import { IncidentTaskOpeningSchema } from '@veyviz/contracts/dist/incident-task-context-v1';
import { TicketIncidentResolutionFactV3Schema, type TicketTransitionV3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import {
  BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import {
  ALERT_TRIAGE_EVENT, AlertTriageEventSchema, AlertTriageRequestSchema, type AlertTriageRequest, type AlertTriageReceipt,
} from '@veyviz/contracts/dist/alerts-workspace';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { AlertEntity } from '../models/alert.model';
import { AlertTriageGenerationEntity, AlertTriageReceiptEntity } from '../models/alert-triage.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';
import { normalizeId } from '../utils/normalize';
import { AlertsWorkspaceStore } from './alerts-workspace.store';

export type AlertTriageScope = {
  tenantId: string;
  actorId: string;
  allowedCameraIds: string[];
};
type Incident = AlertIncidentEntity & {
  triageStatus?: 'new' | 'acknowledged' | 'resolved';
  triageVersion?: number;
};

@Injectable()
export class AlertsTriageService {
  constructor(
    @InjectModel(AlertIncidentEntity.name) private readonly incidents: Model<AlertIncidentEntity>,
    @InjectModel(AlertTriageReceiptEntity.name) private readonly receipts: Model<AlertTriageReceiptEntity>,
    @InjectModel(AlertTriageGenerationEntity.name) private readonly generations: Model<AlertTriageGenerationEntity>,
    @InjectModel(ALERTS_OUTBOX_MODEL) private readonly outbox: Model<AlertsWorkflowOutboxEntity>,
    private readonly workspace: AlertsWorkspaceStore,
    @Optional() private readonly appService?: AppService,
  ) {}

  async transition(input: AlertTriageScope & AlertTriageRequest & { incidentId: string }): Promise<AlertTriageReceipt> {
    const tenantId = required(input.tenantId, 'tenantId');
    const actorId = required(input.actorId, 'actorId');
    const incidentId = required(input.incidentId, 'incidentId');
    const parsed = AlertTriageRequestSchema.safeParse({
      targetStatus: input.targetStatus, expectedVersion: input.expectedVersion,
      idempotencyKey: input.idempotencyKey, ...(input.note === undefined ? {} : { note: input.note }),
    });
    if (!parsed.success) throw new BadRequestException('Invalid incident triage command');
    const receipt = await this.applyTransition({ ...parsed.data, tenantId, actorId, incidentId,
      allowedCameraIds: input.allowedCameraIds });
    if (!receipt) throw new ConflictException('Incident triage was not applied');
    return receipt;
  }

  async applyCommittedTicketResolution(raw: unknown) {
    const parsed = TicketIncidentResolutionFactV3Schema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Invalid committed ticket resolution');
    const fact = parsed.data;
    await this.applyTransition({ tenantId: fact.tenantId, actorId: fact.actorId, incidentId: fact.incidentId,
      allowedCameraIds: [fact.registryId], targetStatus: 'resolved', expectedVersion: 0,
      idempotencyKey: `ticket-close:${ruleEpisodeHash([fact.tenantId, fact.eventId, fact.cycleId, fact.commandId])}` }, fact);
    return { accepted: true, bodyHash: ruleEpisodeHash(fact) };
  }

  private async applyTransition(
    { tenantId, actorId, incidentId, allowedCameraIds, ...command }: AlertTriageScope & AlertTriageRequest & { incidentId: string },
    ticket?: TicketTransitionV3,
  ) {
    const commandHash = createHash('sha256').update(JSON.stringify({
      tenantId, actorId, incidentId, ...command, ...(ticket ? { ticket } : {}),
    })).digest('hex');
    if (!ticket) await this.authorizedIncident(tenantId, incidentId, allowedCameraIds);
    const connection = this.incidents.db;
    if (!connection || [this.receipts, this.generations, this.outbox].some((model) => model.db !== connection)) {
      throw new ServiceUnavailableException('Incident triage requires one transactional owner connection');
    }
    return this.workspace.transaction(tenantId, async session => {
        const incident = await this.authorizedIncident(tenantId, incidentId, allowedCameraIds, session);
        if (ticket) {
          const opening = await connection.model<AlertEntity>(AlertEntity.name).exists({
            tenantId, incidentId, id: ticket.openingAlertId, siteId: ticket.siteId, cameraId: ticket.registryId,
          }).session(session).exec();
          if (!opening || incident.siteId !== ticket.siteId || incident.cameraId !== ticket.registryId ||
              incident.sourceEventIds?.[0] !== ticket.sourceEventId)
            throw new ConflictException('Ticket resolution does not match the incident opening');
        }
        const prior = await this.receipts.findOne({ tenantId, idempotencyKey: command.idempotencyKey })
          .session(session).lean().exec();
        if (prior) {
          return matchingReceipt(prior, commandHash);
        }
        const version = incident.triageVersion ?? 0;
        if (!ticket && version !== command.expectedVersion) throw versionConflict(version);
        const previousTriageStatus = incident.triageStatus ?? 'new';
        if (ticket && previousTriageStatus === 'resolved') return null;
        if (previousTriageStatus === 'resolved' || previousTriageStatus === command.targetStatus) {
          throw new ConflictException({ code: 'INVALID_TRANSITION', currentStatus: previousTriageStatus });
        }
        const occurredAt = Date.now();
        const triageVersion = version + 1;
        const transitionId = randomUUID();
        const updated = await this.incidents.updateOne({
          tenantId, id: incidentId,
          ...(version === 0 ? { $or: [{ triageVersion: 0 }, { triageVersion: { $exists: false } }] }
            : { triageVersion: version }),
        }, { $set: {
          triageStatus: command.targetStatus, triageVersion, triageUpdatedAt: occurredAt,
          triageUpdatedBy: actorId, lastTriageTransitionId: transitionId,
        } }, { session }).exec();
        if (updated.modifiedCount !== 1) throw versionConflict(version);
        const generation = await this.generations.findOneAndUpdate({ tenantId }, {
          $inc: { generation: 1 },
        }, { upsert: true, new: true, session, setDefaultsOnInsert: true }).lean().exec();
        if (!generation) throw new ServiceUnavailableException('Triage generation was not allocated');
        const receipt: AlertTriageReceipt = {
          incidentId, triageStatus: command.targetStatus, triageVersion, transitionId,
          updatedAt: occurredAt, updatedBy: actorId, generation: generation.generation, projectionStatus: 'pending',
        };
        let opening: Awaited<ReturnType<AppService['verifiedRuleEpisodeForTriage']>> | undefined;
        if (incident.lifecycle === 'rule_episode') {
          if (!this.appService || !incident.ruleId || !incident.episodeId || !incident.cameraId)
            throw new ServiceUnavailableException('Canonical incident opening is unavailable');
          const verified = await this.appService.verifiedRuleEpisodeForTriage({ tenantId, incidentId, ruleId: incident.ruleId,
            episodeId: incident.episodeId, registryId: incident.registryId ?? incident.cameraId }, session);
          opening = verified;
        }
        const event = AlertTriageEventSchema.parse({
          tenantId, transitionId, incidentId, triageStatus: command.targetStatus, previousTriageStatus,
          triageVersion, occurredAt, actorId, cameraId: incident.cameraId,
          ...(incident.siteId ? { siteId: incident.siteId } : {}),
          ...(incident.floorId ? { floorId: incident.floorId } : {}),
          ...(incident.zoneId ? { zoneId: incident.zoneId } : {}),
          ...(incident.ruleId ? { ruleId: incident.ruleId } : {}),
          ...(opening ? { opening: { ruleId: opening.ruleId, episodeId: opening.episodeId, registryId: opening.registryId,
            openingAlertId: opening.openingAlertId, sourceEventId: opening.sourceEventId } } : {}),
          ...(command.note ? { note: command.note } : {}),
        });
        await this.receipts.create([{
          tenantId, incidentId, idempotencyKey: command.idempotencyKey, commandHash,
          transitionId, triageVersion, receipt, event,
        }], { session });
        await this.outbox.create([{
          tenantId, eventType: ALERT_TRIAGE_EVENT, aggregateId: incidentId,
          idempotencyKey: transitionId, payload: event, status: 'pending', attemptCount: 0,
          nextAttemptAt: new Date(occurredAt),
        }], { session });
        return receipt;
    });
  }

  async resolveForLedger(input: { tenantId: string; incidentId: string; allowedCameraIds: string[] }) {
    const tenantId = required(input.tenantId, 'tenantId');
    const incidentId = required(input.incidentId, 'incidentId');
    if (!this.appService || !this.appService.ruleEpisodeSharesConnection(this.incidents.db))
      throw new ServiceUnavailableException('Canonical incident opening is unavailable');
    return this.workspace.transaction(tenantId, async session => {
      const incident = await this.authorizedIncident(tenantId, incidentId, input.allowedCameraIds, session);
      if (incident.lifecycle !== 'rule_episode' || !incident.ruleId || !incident.episodeId)
        throw new ServiceUnavailableException('Canonical incident opening is unavailable');
      const opening = await this.appService!.verifiedRuleEpisodeTaskOpening({ tenantId, incidentId,
        ruleId: incident.ruleId, episodeId: incident.episodeId, registryId: incident.registryId ?? incident.cameraId }, session);
      const fence = await this.generations.findOne({ tenantId }).session(session).lean().exec();
      if (!fence) throw new ServiceUnavailableException('Canonical incident fence is unavailable');
      return IncidentTaskOpeningSchema.parse({ ...opening, workspaceGeneration: fence.generation });
    });
  }

  async history(input: { tenantId: string; incidentId: string; allowedCameraIds: string[] }) {
    const tenantId = required(input.tenantId, 'tenantId');
    const incidentId = required(input.incidentId, 'incidentId');
    await this.workspace.generation(tenantId);
    await this.authorizedIncident(tenantId, incidentId, input.allowedCameraIds);
    const rows = await this.receipts.find({ tenantId, incidentId }).sort({ triageVersion: 1 }).lean().exec();
    if (!rows.length) { await this.workspace.generation(tenantId); return []; }
    const published = await this.outbox.find({
      tenantId, eventType: ALERT_TRIAGE_EVENT, aggregateId: incidentId, status: 'published',
      'payload.tenantId': tenantId, 'payload.incidentId': incidentId,
      $or: rows.map((row) => ({ idempotencyKey: row.transitionId, 'payload.transitionId': row.transitionId })),
    }).select({ idempotencyKey: 1 }).lean().exec();
    const projected = new Set(published.map((row) => row.idempotencyKey));
    await this.workspace.generation(tenantId);
    return rows.map((row) => ({ ...row.receipt, ...row.event,
      projectionStatus: projected.has(row.transitionId) ? 'projected' as const : 'pending' as const,
    }));
  }

  async getGeneration(tenantIdValue: string): Promise<number> {
    const tenantId = required(tenantIdValue, 'tenantId');
    return this.workspace.generation(tenantId);
  }

  private async authorizedIncident(tenantId: string, incidentId: string, allowedCameraIds: string[], session?: ClientSession): Promise<Incident> {
    if (!Array.isArray(allowedCameraIds)) throw new BadRequestException('Camera authority is required');
    const query = this.incidents.findOne({ tenantId, id: incidentId });
    const incident = await (session ? query.session(session) : query).lean().exec();
    if (!incident || !allowedCameraIds.some((camera) => normalizeId(camera) === normalizeId(incident.cameraId))) {
      throw new NotFoundException('Incident not found');
    }
    return incident;
  }
}

function required(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw new BadRequestException(`${field} is required`);
  }
  return value.trim();
}

function matchingReceipt(prior: AlertTriageReceiptEntity, commandHash: string) {
  if (prior.commandHash !== commandHash) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED' });
  return prior.receipt;
}

function versionConflict(currentVersion: number) {
  return new ConflictException({ code: 'TRIAGE_VERSION_CONFLICT', currentVersion });
}
