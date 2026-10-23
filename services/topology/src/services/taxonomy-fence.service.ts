import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { readFileSync } from 'node:fs';
import type { ClientSession, Model } from 'mongoose';
import { TaxonomyFenceEntity } from '../models/taxonomy-fence.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { DrawingRuleRevisionEntity } from '../models/drawing-revisions.model';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { resolvePolicyAuditTlsOptions } from './policy-audit.service';
import type { ResolvedAlertType } from './drawing-revisions.service';

export type TaxonomyMutation = { tenantId: string; operationId: string; keys: string[] };

export function calibrationAlertTypeKeys(calibration: Pick<CameraCalibrationEntity, 'entranceLines' | 'perimeterPolygons' | 'drawingRuleSet'>) {
  return [...new Set([
    ...(calibration.entranceLines ?? []).map((row) => row.rule?.alertTypeKey),
    ...(calibration.perimeterPolygons ?? []).map((row) => row.rule?.alertTypeKey),
    ...(calibration.drawingRuleSet?.rules ?? []).map((row: { alertTypeKey?: string }) => row.alertTypeKey),
  ].filter((key): key is string => typeof key === 'string' && key.length > 0))];
}

@Injectable()
export class TaxonomyFenceService implements OnModuleDestroy {
  private client?: ClientProxy;
  constructor(
    @InjectModel(TaxonomyFenceEntity.name) private readonly fences: Model<TaxonomyFenceEntity>,
    @InjectModel(CameraCalibrationEntity.name) private readonly calibrations: Model<CameraCalibrationEntity>,
    @InjectModel(DrawingRuleRevisionEntity.name) private readonly rules: Model<DrawingRuleRevisionEntity>,
    @InjectModel(AiRuleCriteriaEntity.name) private readonly criteria: Model<AiRuleCriteriaEntity>,
    private readonly outbox: TopologySyncOutboxService,
  ) {}

  async onModuleDestroy() { await this.client?.close(); }

  /** The write, not merely a snapshot read, serializes mapping commits with reservation/release. */
  async resolve(session: ClientSession | null, tenantId: string, keys: string[]) {
    keys = [...new Set(keys.filter(Boolean))].sort();
    if (!keys.length) return {} as Record<string, ResolvedAlertType | null>;
    if (!session) throw new ServiceUnavailableException('Mapped Drawing writes require transactions');
    for (const key of keys) {
      const row = await this.fences.findOneAndUpdate(
        { _id: this.keyId(tenantId, key), pendingOperationId: { $exists: false } },
        { $setOnInsert: { tenantId }, $inc: { revision: 1 } },
        { upsert: true, new: true, session },
      ).lean().exec().catch((error) => {
        if (error?.code === 11000) throw new ConflictException('Alert Type mutation is pending; retry after it completes');
        throw error;
      });
      if (!row) throw new ConflictException('Alert Type mutation is pending');
    }
    // Intentionally inside every transaction attempt; caller-supplied snapshots are not authority.
    const rows = await this.sendAlerts<ResolvedAlertType[]>('alert-types.list', { tenantId });
    if (!Array.isArray(rows)) throw new ServiceUnavailableException('Taxonomy owner response unavailable');
    return Object.fromEntries(keys.map((key) => [key, rows.find((row) => row.key === key) ?? null]));
  }

  private async sendAlerts<T>(command: string, payload: Record<string, unknown>): Promise<T> {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new ServiceUnavailableException('Taxonomy owner authentication unavailable');
    const host = process.env.ALERTS_SERVICE_HOST?.trim() || process.env.ALERTS_HOST?.trim() || 'alerts-service';
    const tls = process.env.ALERTS_SERVICE_TLS_ENABLED ?? process.env.ALERTS_TLS_ENABLED ?? process.env.INTERNAL_SERVICE_TLS_ENABLED;
    this.client ??= ClientProxyFactory.create({ transport: Transport.TCP, options: {
      host, port: Number(process.env.ALERTS_SERVICE_PORT || process.env.ALERTS_PORT || 7001),
      tlsOptions: resolvePolicyAuditTlsOptions({ ...process.env, INTERNAL_SERVICE_TLS_ENABLED: tls }, host),
    } });
    return firstValueFrom(this.client.send<T>(
      { cmd: command }, { ...payload, internalToken },
    ).pipe(timeout(5000)));
  }

  async reserve(input: TaxonomyMutation) {
    const keys = this.validate(input);
    return this.outbox.withTransaction('taxonomy mutation reservation', async (session) => {
      if (!session) throw new ServiceUnavailableException('Taxonomy mutation requires transactions');
      const _id = this.operationId(input);
      const old = await this.fences.findById(_id).session(session).lean().exec();
      if (old) {
        if (JSON.stringify(old.keys) !== JSON.stringify(keys)) throw new ConflictException('Taxonomy operation identity reused');
        return { operationId: input.operationId, status: old.status, keys };
      }
      let refused = false;
      for (const key of keys) {
        const fence = await this.fences.findById(this.keyId(input.tenantId, key)).session(session).lean().exec();
        if (fence?.pendingOperationId || (await this.references(input.tenantId, key, session)).data.length) refused = true;
      }
      if (!refused) for (const key of keys) await this.fences.updateOne(
        { _id: this.keyId(input.tenantId, key) },
        { $set: { tenantId: input.tenantId, pendingOperationId: input.operationId }, $inc: { revision: 1 } },
        { upsert: true, session },
      ).exec();
      const status = refused ? 'rejected' : 'reserved';
      await this.fences.create([{ _id, tenantId: input.tenantId, operationId: input.operationId, keys, status }], { session });
      return { operationId: input.operationId, status, keys };
    });
  }

  async finish(input: TaxonomyMutation) {
    const keys = this.validate(input);
    // Read-only receipt RPC cannot wait for the fence. Alerts commits the terminal receipt before
    // sending finish; uncertainty here leaves the fence held for its durable recovery poller.
    const receipt = await this.sendAlerts<{ tenantId: string; operationId: string; keys: string[]; status: string } | null>(
      'taxonomy.mutation.status', { tenantId: input.tenantId, operationId: input.operationId },
    );
    if (!receipt || receipt.tenantId !== input.tenantId || receipt.operationId !== input.operationId ||
      JSON.stringify(receipt.keys) !== JSON.stringify(keys) || !['applied', 'rejected'].includes(receipt.status))
      throw new ConflictException('Taxonomy owner has no matching terminal mutation receipt');
    return this.outbox.withTransaction('taxonomy mutation completion', async (session) => {
      if (!session) throw new ServiceUnavailableException('Taxonomy mutation requires transactions');
      const _id = this.operationId(input);
      const operation = await this.fences.findById(_id).session(session).lean().exec();
      if (!operation || JSON.stringify(operation.keys) !== JSON.stringify(keys)) throw new ConflictException('Taxonomy reservation missing or mismatched');
      if (operation.status === 'reserved') {
        for (const key of keys) {
          const result = await this.fences.updateOne(
            { _id: this.keyId(input.tenantId, key), pendingOperationId: input.operationId },
            { $unset: { pendingOperationId: 1 }, $inc: { revision: 1 } }, { session },
          ).exec();
          if (result.matchedCount !== 1) throw new ConflictException('Taxonomy reservation changed');
        }
        await this.fences.updateOne({ _id, status: 'reserved' }, { $set: { status: 'finished' } }, { session }).exec();
      }
      return { operationId: input.operationId, keys, status: operation.status === 'rejected' ? 'rejected' : 'finished' };
    });
  }

  async references(tenantId: string, key: string, session: ClientSession | null = null) {
    const rules = await this.rules.find({ tenantId, active: true, withdrawn: false }).session(session).lean().exec();
    const criteria = await this.criteria.find({ tenantId, active: true }).session(session).lean().exec();
    const calibrations = await this.calibrations.find({ tenantId, status: { $in: ['draft', 'published', 'deleted'] } }).session(session).lean().exec();
    const latest = new Map<string, CameraCalibrationEntity>();
    for (const row of calibrations.filter((row) => row.status !== 'draft')) {
      if ((row.calibrationVersion ?? 0) > (latest.get(row.registryId)?.calibrationVersion ?? -1)) latest.set(row.registryId, row);
    }
    const data = [
      ...rules.filter((row) => row.rule?.alertTypeKey === key).map((row) => ({ ruleId: row.ruleId, ruleRevisionId: row.ruleRevisionId, registryId: row.registryId, name: row.rule.name })),
      ...criteria.filter((row) => row.criteria?.alertTypeKey === key).map((row) => ({ ruleId: row.ruleId, ruleRevisionId: row.criteriaRevisionId, registryId: row.registryId, name: row.criteria.ruleName ?? row.ruleId })),
      // Canonical live rows above own V2 publication references; historical publication snapshots
      // must not keep deactivated rules alive. Drafts remain conservative, including disabled rules.
      ...[...calibrations.filter((row) => row.status === 'draft'), ...[...latest.values()].filter((row) => row.status === 'published' && !row.drawingRuleSet)].flatMap((row) => [
        ...[...(row.entranceLines ?? []), ...(row.perimeterPolygons ?? [])].filter((geometry) => geometry.rule?.alertTypeKey === key).map((geometry) => ({ ruleId: geometry.rule!.ruleId, ruleRevisionId: `${row.id}:v${row.calibrationVersion ?? 'draft'}`, registryId: row.registryId, name: geometry.name ?? geometry.id, status: row.status })),
        ...(row.drawingRuleSet?.rules ?? [])
          .filter((rule: { alertTypeKey?: string }) => rule.alertTypeKey === key)
          .map((rule: { ruleId: string; name?: string }) => ({ ruleId: rule.ruleId, ruleRevisionId: `${row.id}:v${row.calibrationVersion ?? 'draft'}`, registryId: row.registryId, name: rule.name, status: row.status })),
      ]),
    ];
    return { data: [...new Map(data.map((row) => [JSON.stringify([row.registryId, row.ruleId, row.ruleRevisionId]), row])).values()] };
  }

  private validate(input: TaxonomyMutation) {
    if (!input.tenantId?.trim() || !input.operationId?.trim() || input.operationId.length > 200 || !Array.isArray(input.keys) || !input.keys.length || input.keys.length > 2 || input.keys.some((key) => typeof key !== 'string' || !key.trim() || key.length > 200)) throw new BadRequestException('Invalid taxonomy mutation identity');
    return [...new Set(input.keys)].sort();
  }
  private keyId(tenantId: string, key: string) { return JSON.stringify(['key', tenantId, key]); }
  private operationId(input: TaxonomyMutation) { return JSON.stringify(['operation', input.tenantId, input.operationId]); }
}
