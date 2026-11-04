import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { ClientSession, Connection, Model } from 'mongoose';
import { SupervisionConfigurationV1Schema, SupervisionSaveV1Schema, SupervisionListRequestSchema, SupervisionReadRequestSchema, SupervisionSaveRequestSchema, type SupervisionConfigurationV1 } from '@veyviz/contracts/dist/supervision-configuration-v1';
import { requireInternalServiceToken, type InternalMessage } from '../domains/internal-auth';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { DrawingRevisionsService } from './drawing-revisions.service';
import { SupervisionConfigurationHead, SupervisionConfigurationRevision } from '../models/supervision-configuration.model';

type Request = InternalMessage & { actorId?: string; actorType?: string; permissionId?: string; allowedCameraIds?: string[] };
const cleanRef = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200 && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);

@Injectable()
export class SupervisionConfigurationService {
  constructor(@InjectConnection() private readonly connection: Connection,
    @InjectModel(SupervisionConfigurationHead.name) private readonly heads: Model<SupervisionConfigurationHead>,
    @InjectModel(SupervisionConfigurationRevision.name) private readonly revisions: Model<SupervisionConfigurationRevision>,
    @InjectModel(CameraEntity.name) private readonly cameras: Model<CameraEntity>,
    @InjectModel(SiteEntity.name) private readonly sites: Model<SiteEntity>,
    @InjectModel(CameraCalibrationEntity.name) private readonly calibrations: Model<CameraCalibrationEntity>,
    private readonly drawings: DrawingRevisionsService) {}

  private actor(request: Request, permission: 'topology.supervision.read' | 'topology.supervision.configure') {
    requireInternalServiceToken(request, 'topology service');
    if (!cleanRef(request.tenantId) || !cleanRef(request.actorId) || request.actorType !== 'user' || request.permissionId !== permission ||
      !Array.isArray(request.allowedCameraIds) || request.allowedCameraIds.length > 500 ||
      request.allowedCameraIds.some(id => !cleanRef(id)) || new Set(request.allowedCameraIds).size !== request.allowedCameraIds.length) throw new ForbiddenException('Supervision unavailable');
    return { tenantId: request.tenantId, actorId: request.actorId, allowed: new Set(request.allowedCameraIds) };
  }

  private async scope(tenantId: string, allowed: ReadonlySet<string>, config: SupervisionConfigurationV1, session: ClientSession) {
    const site = await this.sites.findOne({ tenantId, id: config.siteId, status: { $ne: 'archived' }, archivedAt: { $exists: false } }).session(session).maxTimeMS(5000).lean().exec();
    if (!site || config.cameras.some(camera => !allowed.has(camera.registryId))) throw new ForbiddenException('Supervision unavailable');
    const results = [];
    for (const reference of config.cameras) {
      const camera = await this.cameras.findOne({ tenantId, siteId: config.siteId, id: reference.registryId, permitted: { $ne: false }, siteArchived: { $ne: true } }).session(session).maxTimeMS(5000).lean().exec();
      if (!camera) throw new ForbiddenException('Supervision unavailable');
      const published = await this.calibrations.findOne({ tenantId, registryId: reference.registryId, calibrationVersion: { $exists: true } }).sort({ calibrationVersion: -1 }).session(session).maxTimeMS(5000).lean().exec();
      const revisions = published?.status === 'published' && published.siteId === config.siteId && published.cameraId === camera.cameraId && published.calibrationVersion ? await this.drawings.activeGeometriesForSupervision(camera, published.calibrationVersion, session) : [];
      results.push({ registryId: reference.registryId, geometry: revisions.includes(reference.geometryRevisionId) ? 'observed_active_at_snapshot' as const : 'unavailable' as const, observedAt: new Date().toISOString() });
    }
    return results;
  }

  private view(config: SupervisionConfigurationV1, revision: number, cameras: Array<{ registryId: string; geometry: 'observed_active_at_snapshot' | 'unavailable'; observedAt: string }>) {
    return { configuration: config, revision, state: 'draft' as const, cameras, references: { policy: 'unverified' as const, workflow: 'unverified' as const }, activation: 'unverified' as const, runtimeAvailable: false as const };
  }

  async read(request: Request & { configId: string }) {
    const actor = this.actor(request, 'topology.supervision.read'); if (!SupervisionReadRequestSchema.safeParse(request).success || !cleanRef(request.configId)) throw new ForbiddenException('Supervision unavailable');
    const session = await this.connection.startSession();
    try { return await session.withTransaction(async () => {
      const head = await this.heads.findOne({ tenantId: actor.tenantId, configId: request.configId }).session(session).maxTimeMS(5000).lean().exec();
      if (!head) throw new NotFoundException('Supervision unavailable');
      const row = await this.revisions.findOne({ tenantId: actor.tenantId, configId: request.configId, revision: head.revision }).session(session).maxTimeMS(5000).lean().exec();
      if (!row) throw new ServiceUnavailableException('Supervision unavailable');
      const config = SupervisionConfigurationV1Schema.parse(row.configuration);
      return this.view(config, row.revision, await this.scope(actor.tenantId, actor.allowed, config, session));
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 }); } finally { await session.endSession(); }
  }

  async list(request: Request & { cursor?: string; limit?: number }) {
    const actor = this.actor(request, 'topology.supervision.read');
    if (!SupervisionListRequestSchema.safeParse(request).success) throw new ForbiddenException('Supervision unavailable');
    const limit = request.limit ?? 10; const token = request.internalToken!.trim();
    const scopeHash = createHash('sha256').update(JSON.stringify([actor.tenantId, actor.actorId, [...actor.allowed].sort()])).digest('hex');
    const signature = (value: string) => createHmac('sha256', token).update('supervision-list-v1\0').update(value).digest();
    let offset = 0;
    if (request.cursor) {
      try {
        const parts = request.cursor.split('.'); if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
        const supplied = Buffer.from(parts[1], 'base64url'), expected = signature(parts[0]);
        if (supplied.toString('base64url') !== parts[1] || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error();
        const bytes = Buffer.from(parts[0], 'base64url'); if (bytes.toString('base64url') !== parts[0]) throw new Error();
        const value: unknown = JSON.parse(bytes.toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'offset,scopeHash,v') throw new Error();
        const decoded = value as { offset: unknown; scopeHash: unknown; v: unknown };
        if (decoded.v !== 1 || decoded.scopeHash !== scopeHash || !Number.isSafeInteger(decoded.offset) || (decoded.offset as number) < 1) throw new Error();
        offset = decoded.offset as number;
      } catch { throw new ForbiddenException('Supervision unavailable'); }
    }
    const session = await this.connection.startSession();
    try { return await session.withTransaction(async () => {
      const heads = await this.heads.find({ tenantId: actor.tenantId }).sort({ configId: 1 }).skip(offset).limit(limit + 1).session(session).maxTimeMS(5000).lean().exec();
      const items = [];
      for (const head of heads.slice(0, limit)) {
        const row = await this.revisions.findOne({ tenantId: actor.tenantId, configId: head.configId, revision: head.revision }).session(session).maxTimeMS(5000).lean().exec();
        if (!row) throw new ServiceUnavailableException('Supervision unavailable');
        const config = SupervisionConfigurationV1Schema.parse(row.configuration);
        try { items.push(this.view(config, row.revision, await this.scope(actor.tenantId, actor.allowed, config, session))); }
        catch (error) { if (!(error instanceof ForbiddenException)) throw error; }
      }
      let nextCursor: string | null = null;
      if (heads.length > limit) {
        const next = offset + limit; if (!Number.isSafeInteger(next)) throw new ServiceUnavailableException('Supervision unavailable');
        const encoded = Buffer.from(JSON.stringify({ v: 1, offset: next, scopeHash })).toString('base64url');
        nextCursor = `${encoded}.${signature(encoded).toString('base64url')}`;
      }
      return { items, nextCursor, runtimeAvailable: false as const };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 }); } finally { await session.endSession(); }
  }

  async save(request: Request & { body: unknown }) {
    const actor = this.actor(request, 'topology.supervision.configure'); if (!SupervisionSaveRequestSchema.safeParse(request).success) throw new ForbiddenException('Supervision unavailable'); const input = SupervisionSaveV1Schema.parse(request.body);
    const bodyHash = createHash('sha256').update(JSON.stringify([actor.actorId, input])).digest('hex');
    const session = await this.connection.startSession();
    try { return await session.withTransaction(async () => {
      const fence = await this.sites.updateOne({ tenantId: actor.tenantId, id: input.configuration.siteId, status: { $ne: 'archived' } }, { $inc: { activityVersion: 1 } }, { session, timestamps: false, maxTimeMS: 5000 });
      if (fence.matchedCount !== 1) throw new ForbiddenException('Supervision unavailable');
      const currentScope = await this.scope(actor.tenantId, actor.allowed, input.configuration, session);
      if (currentScope.some(item => item.geometry !== 'observed_active_at_snapshot')) throw new ForbiddenException('Supervision unavailable');
      const receipt = await this.revisions.findOne({ tenantId: actor.tenantId, commandId: input.commandId }).session(session).maxTimeMS(5000).lean().exec();
      if (receipt) {
        if (receipt.bodyHash !== bodyHash || receipt.configId !== input.configuration.configId || receipt.actorId !== actor.actorId) throw new ConflictException('Supervision conflict');
        return this.view(input.configuration, receipt.revision, currentScope);
      }
      const head = await this.heads.findOne({ tenantId: actor.tenantId, configId: input.configuration.configId }).session(session).maxTimeMS(5000).lean().exec();
      if ((head?.revision ?? 0) !== input.expectedRevision) throw new ConflictException('Supervision conflict');
      if (head) {
        const previous = await this.revisions.findOne({ tenantId: actor.tenantId, configId: head.configId, revision: head.revision }).session(session).maxTimeMS(5000).lean().exec();
        if (!previous) throw new ServiceUnavailableException('Supervision unavailable');
        const previousConfig = SupervisionConfigurationV1Schema.parse(previous.configuration);
        if (previousConfig.siteId !== input.configuration.siteId) throw new ConflictException('Supervision conflict');
        await this.scope(actor.tenantId, actor.allowed, previousConfig, session);
      }
      const revision = input.expectedRevision + 1; if (!Number.isSafeInteger(revision)) throw new ConflictException('Supervision conflict');
      await this.revisions.create([{ tenantId: actor.tenantId, configId: input.configuration.configId, revision, commandId: input.commandId, actorId: actor.actorId, bodyHash, configuration: input.configuration, createdAt: new Date() }], { session });
      if (head) { const result = await this.heads.updateOne({ tenantId: actor.tenantId, configId: head.configId, revision: head.revision }, { $set: { revision } }, { session, maxTimeMS: 5000 }); if (result.modifiedCount !== 1) throw new ConflictException('Supervision conflict'); }
      else await this.heads.create([{ tenantId: actor.tenantId, configId: input.configuration.configId, revision }], { session });
      return this.view(input.configuration, revision, currentScope);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 }); } finally { await session.endSession(); }
  }
}
