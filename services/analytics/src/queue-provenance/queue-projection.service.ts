import { Injectable, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, PipelineStage } from 'mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { QueueIncidentCursorEntity, QueueIncidentDetectionEntity } from './queue-projection.model';

const reference = z.string().trim().min(1).max(200);
const provenance = z.object({
  version: z.literal(1), classification: z.enum(['verified_queue', 'unknown']), reason: reference,
  evidenceSource: z.enum(['legacy_marker', 'matched_predicate']).optional(),
  ruleId: reference.optional(), ruleRevisionId: reference.optional(), geometryId: reference.optional(),
  measurementBindingId: reference.optional(), measurementKind: reference.optional(),
  value: z.number().finite().nonnegative().optional(), ruleName: reference.optional(), intent: reference.optional(),
  calibrationVersion: z.number().int().nonnegative().optional(),
}).refine(row => row.classification !== 'verified_queue' || row.evidenceSource !== undefined,
  'Verified queue facts require an owner proof source')
  .refine(row => row.classification !== 'verified_queue' || row.evidenceSource !== 'matched_predicate' ||
    Boolean(row.ruleId && row.ruleRevisionId && row.geometryId && row.measurementBindingId &&
      ['queue_depth', 'queue_wait'].includes(row.measurementKind ?? '') && row.value !== undefined),
  'Matched queue facts require the exact qualifying predicate');
const detection = z.object({
  sourceEventId: reference, sourceKind: z.literal('manual').optional(), incidentId: reference, occurredAt: z.number().finite(), cameraId: reference,
  siteId: reference.optional(), floorId: reference.optional(), floorName: reference.optional(),
  zoneId: reference.optional(), zoneName: reference.optional(), type: reference, severity: reference,
  category: reference.optional(), testReplay: z.boolean().optional(), status: reference.optional(),
  receivedAt: z.number().finite().optional(), cameraName: reference.optional(), agentId: reference.optional(),
  originalEventType: reference.optional(),
  incidentFirstSeenAt: z.number().finite().optional(),
  queueProvenance: provenance.optional(),
});
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const queueContractVersion = 'alerts.incidents.queue.v1' as const;
const originalFields = ['sourceEventId', 'incidentId', 'occurredAt', 'cameraId', 'siteId', 'floorId', 'floorName',
  'zoneId', 'zoneName', 'type', 'category', 'severity', 'testReplay'] as const;
const page = z.object({
  sourceContractVersion: z.literal('alerts.incidents.changes.page.v2'), afterRevision: revision,
  queueContractVersion: z.literal(queueContractVersion),
  nextCursor: revision, highWatermark: revision, resetRequired: z.boolean(), hasMore: z.boolean(),
  events: z.array(z.object({ tenantId: reference, revision, sourceEventId: reference,
    operation: z.enum(['create', 'correct', 'reassign', 'delete']), before: detection.nullable(), after: detection.nullable(),
    queueContractVersion: z.literal(queueContractVersion).optional(),
    queueOperation: z.enum(['detection', 'incident_status', 'no_queue_change']).optional(),
    queueBefore: detection.nullable().optional(), queueAfter: detection.nullable().optional(),
  })).max(250),
});
const snapshot = z.object({
  sourceContractVersion: z.literal('alerts.incidents.changes.page.v2'), tenantId: reference,
  queueContractVersion: z.literal(queueContractVersion),
  throughRevision: revision, capturedAt: z.string().datetime(), queueDetections: z.array(detection).max(250),
  baselineComplete: z.boolean(), resetRequired: z.boolean(), overflow: z.boolean(), hasMore: z.boolean(),
  nextCursor: z.string().regex(/^[a-f0-9]{24}$/i).nullable(),
});

export function queueProjectionRow(input: unknown) {
  const fact = detection.parse(input);
  const proof = fact.queueProvenance;
  return {
    ...fact, id: fact.sourceEventId, ts: fact.occurredAt,
    status: fact.status ?? 'unknown',
    queueProvenance: proof ?? { version: 1, classification: 'unknown', reason: 'queue_provenance_unavailable' },
    payload: { aiRule: {
      ruleId: proof?.ruleId, ruleVersion: proof?.ruleRevisionId, ruleName: proof?.ruleName,
      intent: proof?.intent, geometryId: proof?.geometryId, calibrationVersion: proof?.calibrationVersion,
      metrics: proof?.measurementKind === 'queue_depth' ? { queueDepth: proof.value } : {},
    } },
  };
}

/** Analytics owns this projection; all source reads use the authenticated Alerts owner feed. */
@Injectable()
export class QueueIncidentProjectionService implements OnModuleDestroy, OnModuleInit {
  private client?: ClientProxy;
  private readonly inFlight = new Map<string, Promise<{ generation: string; revision: number }>>();

  constructor(
    @InjectModel(QueueIncidentDetectionEntity.name) readonly detections: Model<QueueIncidentDetectionEntity>,
    @InjectModel(QueueIncidentCursorEntity.name) private readonly cursors: Model<QueueIncidentCursorEntity>,
  ) {}

  async onModuleInit() { await Promise.all([this.detections.createIndexes(), this.cursors.createIndexes()]); }

  async onModuleDestroy() { await this.client?.close(); }

  async purgeTenant(tenantId: string) {
    const [detections, cursors] = await Promise.all([
      this.detections.deleteMany({ tenantId }).exec(), this.cursors.deleteMany({ tenantId }).exec(),
    ]);
    return { analyticsQueueIncidentDetections: detections.deletedCount, analyticsQueueIncidentCursors: cursors.deletedCount };
  }

  async read<T>(tenantId: string, pipeline: (state: QueueIncidentCursorEntity) => PipelineStage[]) {
    await this.synchronize(tenantId);
    const session = await this.detections.db.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const state = await this.cursors.findOne({ tenantId, ready: true, queueContractVersion }).session(session).lean().exec();
        if (!state) throw new ServiceUnavailableException('Queue projection is rebuilding');
        const rows = await this.detections.aggregate<T>(pipeline(state)).session(session).exec();
        return { rows, revision: state.revision };
      }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
      if (!result) throw new ServiceUnavailableException('Queue projection read was not committed');
      return result;
    } finally { await session.endSession(); }
  }

  synchronize(tenantId: string) {
    reference.parse(tenantId);
    const current = this.inFlight.get(tenantId);
    if (current) return current;
    const pending = this.catchUp(tenantId).finally(() => this.inFlight.delete(tenantId));
    this.inFlight.set(tenantId, pending);
    return pending;
  }

  private async catchUp(tenantId: string) {
    await this.cursors.updateOne({ tenantId }, { $setOnInsert: {
      tenantId, generation: randomUUID(), revision: 0, ready: false, queueContractVersion,
    } }, { upsert: true }).exec();
    let watermark: number | undefined;
    for (let batch = 0; batch < 4; batch++) {
      const state = await this.cursors.findOne({ tenantId }).lean().exec();
      if (!state) throw new ServiceUnavailableException('Queue projection cursor unavailable');
      if (state.queueContractVersion !== queueContractVersion) { await this.reset(state); continue; }
      if (!state.ready) {
        let raw: unknown;
        try {
          raw = await this.send('alerts.incidents.changes.snapshot.page.v2', {
            tenantId, limit: 250, ...(state.afterId ? { afterId: state.afterId,
              throughRevision: state.throughRevision, capturedAt: state.capturedAt } : {}),
          });
        } catch (error) {
          if (String((error as { message?: unknown })?.message).includes('snapshot changed')) await this.reset(state);
          throw error;
        }
        const parsed = snapshot.safeParse(raw);
        if (!parsed.success) throw new ServiceUnavailableException('Queue snapshot contract is unavailable');
        const result = parsed.data;
        if (result.tenantId !== tenantId || !result.baselineComplete || result.overflow || result.resetRequired ||
          (state.throughRevision !== undefined && result.throughRevision !== state.throughRevision) ||
          (state.capturedAt !== undefined && result.capturedAt !== state.capturedAt) ||
          (result.hasMore && (!result.nextCursor || result.nextCursor <= (state.afterId ?? ''))))
          throw new ServiceUnavailableException('Queue source snapshot is incomplete or changed');
        await this.apply(state, result.queueDetections.map(fact => ({ sourceEventId: fact.sourceEventId, after: fact })), {
          ready: !result.hasMore, revision: result.throughRevision, throughRevision: result.throughRevision,
          capturedAt: result.capturedAt, afterId: result.nextCursor ?? undefined,
        });
        continue;
      }
      const parsed = page.safeParse(await this.send('alerts.incidents.changes.page.v2', {
        tenantId, afterRevision: state.revision, limit: 250,
        ...(watermark === undefined ? {} : { throughRevision: watermark }),
      }));
      if (!parsed.success) throw new ServiceUnavailableException('Queue change contract is unavailable');
      const result = parsed.data;
      if (result.resetRequired) { await this.reset(state); continue; }
      if (result.events.some(event => event.queueContractVersion !== queueContractVersion ||
        !event.queueOperation || event.queueBefore === undefined || event.queueAfter === undefined)) {
        await this.reset(state); watermark = undefined; continue;
      }
      watermark ??= result.highWatermark;
      if (result.afterRevision !== state.revision || result.highWatermark < state.revision ||
        result.highWatermark !== watermark ||
        result.nextCursor !== (result.events.at(-1)?.revision ?? state.revision) ||
        result.nextCursor > result.highWatermark || (!result.hasMore && result.nextCursor !== result.highWatermark) ||
        (result.hasMore && !result.events.length) || result.events.some((event, index) =>
          event.tenantId !== tenantId || event.revision !== state.revision + index + 1 ||
          (event.before && event.before.sourceEventId !== event.sourceEventId) ||
          (event.after && event.after.sourceEventId !== event.sourceEventId) ||
          (event.queueBefore && event.queueBefore.sourceEventId !== event.sourceEventId) ||
          (event.queueAfter && event.queueAfter.sourceEventId !== event.sourceEventId) ||
          (event.queueOperation === 'no_queue_change'
            ? event.operation === 'reassign' || [event.before, event.after].some(fact => fact && (fact.sourceKind !== 'manual' || fact.type !== 'manual_incident')) || event.queueBefore !== null || event.queueAfter !== null
            : event.before?.sourceKind === 'manual' || event.after?.sourceKind === 'manual' || event.queueBefore?.sourceKind === 'manual' || event.queueAfter?.sourceKind === 'manual' ||
              Boolean(event.before) !== Boolean(event.queueBefore) || Boolean(event.after) !== Boolean(event.queueAfter) ||
              originalFields.some(key => event.before?.[key] !== event.queueBefore?.[key] || event.after?.[key] !== event.queueAfter?.[key])) ||
          (event.queueOperation === 'incident_status' && (!event.queueBefore || !event.queueAfter ||
            event.queueBefore.incidentId !== event.queueAfter.incidentId ||
            event.queueBefore.cameraId !== event.queueAfter.cameraId ||
            !['active', 'closed'].includes(event.queueAfter.status ?? ''))) ||
          (event.operation === 'create' && (event.before !== null || event.after === null)) ||
          (event.operation === 'delete' && (event.before === null || event.after !== null)) ||
          (['correct', 'reassign'].includes(event.operation) && (!event.before || !event.after))))
        throw new ServiceUnavailableException('Queue source revision gap or invalid mutation');
      await this.apply(state, result.events.filter(event => event.queueOperation !== 'no_queue_change').map(event => ({ sourceEventId: event.sourceEventId,
        before: event.queueBefore!, after: event.queueAfter! })), { revision: result.nextCursor });
      if (!result.hasMore) return { generation: state.generation, revision: result.nextCursor };
    }
    throw new ServiceUnavailableException('Queue projection catch-up pending; retry the unchanged query');
  }

  private async apply(state: QueueIncidentCursorEntity,
    events: Array<{ sourceEventId: string; before?: z.infer<typeof detection> | null; after: z.infer<typeof detection> | null }>,
    update: Partial<QueueIncidentCursorEntity>) {
    const session = await this.detections.db.startSession();
    try {
      await session.withTransaction(async () => {
        const fence = await this.cursors.updateOne({ tenantId: state.tenantId, generation: state.generation,
          revision: state.revision, ready: state.ready, afterId: state.afterId ?? null }, { $set: update }, { session }).exec();
        if (fence.matchedCount !== 1) throw new ServiceUnavailableException('Queue projection changed; retry');
        for (const event of events) {
          const key = { tenantId: state.tenantId, generation: state.generation, id: event.sourceEventId };
          if (!event.after) {
            if (!event.before) throw new ServiceUnavailableException('Queue deletion lacks source facts');
            await this.detections.replaceOne(key, { ...queueProjectionRow(event.before), ...key, deleted: true },
              { upsert: true, session }).exec();
            continue;
          }
          const row = queueProjectionRow(event.after);
          await this.detections.replaceOne(key, { ...row, ...key }, { upsert: true, session }).exec();
          if (event.after.status) await this.detections.updateMany({ tenantId: state.tenantId,
            generation: state.generation, incidentId: event.after.incidentId },
          { $set: { status: event.after.status } }, { session }).exec();
        }
      });
    } finally { await session.endSession(); }
  }

  private async reset(state: QueueIncidentCursorEntity) {
    await this.cursors.updateOne({ tenantId: state.tenantId, generation: state.generation, revision: state.revision },
      { $set: { generation: randomUUID(), revision: 0, ready: false, queueContractVersion },
        $unset: { afterId: 1, capturedAt: 1, throughRevision: 1 } }).exec();
  }

  private async send(command: string, payload: Record<string, unknown>): Promise<unknown> {
    const internalToken = resolveSecretEnvValue({ valueKeys: ['INTERNAL_SERVICE_TOKEN'],
      fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], readFile: path => readFileSync(path, 'utf8') });
    if (!internalToken) throw new ServiceUnavailableException('Queue source authentication unavailable');
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['ALERTS_SERVICE_HOST'], portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: 'alerts-service', defaultPort: 7001 });
    return firstValueFrom(this.client.send({ cmd: command }, { ...payload, internalToken }).pipe(timeout(4000)));
  }
}
