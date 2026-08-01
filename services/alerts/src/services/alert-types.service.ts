import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { DEFAULT_ALERT_TYPES } from '@veyviz/shared/dist/domain/alert-type';
// Type-only, so it is erased at emit and costs nothing at runtime.
import type {
  AlertCategory,
  AlertThresholds,
  AlertTypeDefinition,
} from '@veyviz/shared';

import {
  AlertTypeDocument,
  AlertTypeEntity,
  AlertTypeScope,
} from '../models/alert-type.model';

export type AlertTypeContext = {
  cameraId?: string;
  agentId?: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
};

export type AlertTypeDefaultsCategory = AlertCategory | 'all';

const ALERT_DEFAULTS_CATEGORIES = new Set<AlertTypeDefaultsCategory>([
  'all',
  'operational',
  'suspicious',
]);

@Injectable()
export class AlertTypesService {
  private readonly logger = new Logger(AlertTypesService.name);

  constructor(
    @InjectModel(AlertTypeEntity.name)
    private readonly model: Model<AlertTypeDocument>,
  ) {}

  async loadDefaults(
    tenantId: string,
    requestedCategory: AlertTypeDefaultsCategory = 'all',
  ) {
    const category = this.normalizeDefaultsCategory(requestedCategory);
    const defaults = DEFAULT_ALERT_TYPES.filter(
      (entry) => category === 'all' || entry.category === category,
    );

    let inserted = 0;
    let existing = 0;

    for (const entry of defaults) {
      const { key, ...insertableDefaults } = entry;
      const result = await this.model.updateOne(
        { tenantId, key },
        { $setOnInsert: { ...insertableDefaults, enabled: true } },
        { upsert: true },
      );

      if ((result as { upsertedCount?: number }).upsertedCount) {
        inserted += 1;
      } else {
        existing += 1;
      }
    }

    this.logger.log(
      `Alert taxonomy defaults loaded for tenant=${tenantId}, category=${category}, inserted=${inserted}, existing=${existing}`,
    );

    return {
      data: await this.list(tenantId),
      meta: {
        category,
        inserted,
        existing,
      },
    };
  }

  async list(tenantId: string): Promise<AlertTypeDefinition[]> {
    const rows = await this.model
      .find({ tenantId })
      .sort({ category: 1, key: 1 })
      .lean();
    return rows.map((row) => this.serialize(row));
  }

  async create(input: Partial<AlertTypeDefinition>, tenantId: string) {
    if (input.key) {
      await this.assertTaxonomyMutationAllowed({ tenantId, key: input.key });
    }
    const doc = new this.model({
      ...input,
      tenantId,
    });
    await doc.save();
    return this.serialize(doc.toObject());
  }

  async update(
    id: string,
    patch: Partial<AlertTypeDefinition>,
    tenantId: string,
  ) {
    const query = this.buildIdQuery(id, tenantId);
    await this.assertTaxonomyMutationAllowed(query);
    const updated = await this.model
      .findOneAndUpdate(query, { $set: patch }, { new: true })
      .lean();
    if (!updated) {
      throw new NotFoundException(`Alert type ${id} not found`);
    }
    return this.serialize(updated);
  }

  async upsertOwnedPolicy(input: {
    tenantId: string;
    owner: string;
    revision: number;
    idempotencyKey: string;
    policy: Partial<AlertTypeDefinition> & { key: string };
  }) {
    const owner = input.owner.trim();
    const idempotencyKey = input.idempotencyKey.trim();
    if (
      !owner ||
      !idempotencyKey ||
      !Number.isInteger(input.revision) ||
      input.revision < 1
    ) {
      throw new BadRequestException(
        'owner, positive revision, and idempotencyKey are required',
      );
    }

    const existing = await this.model
      .findOne({ tenantId: input.tenantId, key: input.policy.key })
      .lean()
      .exec();
    if (existing?.policyOwner && existing.policyOwner !== owner) {
      throw new BadRequestException(
        `Alert type ${input.policy.key} is owned by ${existing.policyOwner}`,
      );
    }
    if (existing && (existing.policyRevision ?? 0) >= input.revision) {
      return this.serialize(existing);
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          tenantId: input.tenantId,
          key: input.policy.key,
          $or: [
            { policyRevision: { $exists: false } },
            { policyRevision: { $lt: input.revision } },
          ],
        },
        {
          $set: {
            ...input.policy,
            tenantId: input.tenantId,
            policyOwner: owner,
            policyRevision: input.revision,
            policyIdempotencyKey: idempotencyKey,
          },
        },
        { new: true, upsert: !existing, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();

    if (updated) {
      return this.serialize(updated);
    }
    const current = await this.model
      .findOne({ tenantId: input.tenantId, key: input.policy.key })
      .lean()
      .exec();
    if (!current) {
      throw new NotFoundException(
        `Alert type ${input.policy.key} was not projected`,
      );
    }
    return this.serialize(current);
  }

  async delete(id: string, tenantId: string) {
    const query = this.buildIdQuery(id, tenantId);
    await this.assertTaxonomyMutationAllowed(query);
    const res = await this.model.findOneAndDelete(query);
    if (!res) {
      throw new NotFoundException(`Alert type ${id} not found`);
    }
    return {
      id,
      deleted: true,
    };
  }

  async resolve(
    tenantId: string,
    key: string,
    ctx: AlertTypeContext,
  ): Promise<AlertTypeDefinition | null> {
    const rows = await this.model
      .find({ tenantId, key, enabled: { $ne: false } })
      .lean();
    const scored = rows
      .map((row) => ({ row, score: this.scoreMatch(row.scope ?? {}, ctx) }))
      .filter(({ score }) => score >= 0)
      .sort((a, b) => b.score - a.score);
    if (!scored.length) {
      return null;
    }
    return this.serialize(scored[0].row);
  }

  resolveSeverity(
    thresholds: AlertThresholds | undefined,
    providedSeverity: string | undefined,
    payload: Record<string, unknown>,
    defaultSeverity = 'medium',
  ) {
    const normalizedProvided = providedSeverity?.trim().toLowerCase();
    if (
      normalizedProvided === 'low' ||
      normalizedProvided === 'medium' ||
      normalizedProvided === 'high' ||
      normalizedProvided === 'critical'
    ) {
      return normalizedProvided;
    }

    const rawScore =
      Number(
        payload.score ??
          payload.similarity ??
          payload.confidence ??
          payload.occupancyPct,
      ) || 0;
    const score = rawScore <= 1 ? rawScore * 100 : rawScore;
    const ref = thresholds ?? { low: 0, medium: 50, high: 80 };

    if (score >= ref.high) return 'high';
    if (score >= ref.medium) return 'medium';
    const normalizedDefault = defaultSeverity.trim().toLowerCase();
    if (
      normalizedDefault === 'low' ||
      normalizedDefault === 'medium' ||
      normalizedDefault === 'high' ||
      normalizedDefault === 'critical'
    ) {
      return normalizedDefault;
    }
    return 'low';
  }

  private serialize(row: AlertTypeEntity): AlertTypeDefinition {
    const { _id, id, ...rest } = row as AlertTypeEntity & {
      _id?: { toString(): string };
    };
    return {
      id: id ?? _id?.toString?.(),
      key: rest.key,
      alertTypeKey: rest.alertTypeKey,
      label: rest.label,
      category: this.resolveCategory(rest.key, rest.category),
      description: rest.description,
      thresholds: rest.thresholds,
      defaultSeverity:
        (rest.defaultSeverity as AlertTypeDefinition['defaultSeverity']) ??
        'medium',
      isDefault: rest.isDefault ?? false,
      scope: rest.scope as AlertTypeScope | undefined,
      schedule: rest.schedule,
      alertTags: rest.alertTags,
      enabled: rest.enabled ?? true,
      notifications: rest.notifications,
    };
  }

  private buildIdQuery(id: string, tenantId: string) {
    if (Types.ObjectId.isValid(id)) {
      return { _id: new Types.ObjectId(id), tenantId };
    }
    return { tenantId, $or: [{ id }, { key: id }] };
  }

  private async assertTaxonomyMutationAllowed(query: Record<string, unknown>) {
    const existing = await this.model.findOne(query).lean().exec();
    if (existing?.policyOwner) {
      throw new BadRequestException(
        `Alert type ${existing.key} is owned by ${existing.policyOwner}`,
      );
    }
  }

  private resolveCategory(
    key: string,
    category?: string,
  ): AlertTypeDefinition['category'] {
    if (category === 'operational' || category === 'suspicious') {
      return category;
    }
    return (
      DEFAULT_ALERT_TYPES.find((entry) => entry.key === key)?.category ??
      'operational'
    );
  }

  private normalizeDefaultsCategory(
    requestedCategory: AlertTypeDefaultsCategory,
  ): AlertTypeDefaultsCategory {
    const normalized =
      typeof requestedCategory === 'string'
        ? requestedCategory.trim().toLowerCase()
        : '';
    if (
      normalized &&
      ALERT_DEFAULTS_CATEGORIES.has(normalized as AlertTypeDefaultsCategory)
    ) {
      return normalized as AlertTypeDefaultsCategory;
    }
    throw new BadRequestException(
      `Unsupported alert defaults category "${requestedCategory}"`,
    );
  }

  private scoreMatch(scope: AlertTypeScope, ctx: AlertTypeContext) {
    let score = 0;

    const matchList = (list?: string[], value?: string) =>
      !list ||
      list.length === 0 ||
      (value !== undefined && list.includes(value));

    if (!matchList(scope.cameraIds, ctx.cameraId)) return -1;
    if (!matchList(scope.zoneIds, ctx.zoneId)) return -1;
    if (!matchList(scope.floorIds, ctx.floorId)) return -1;
    if (!matchList(scope.agentIds, ctx.agentId)) return -1;
    if (!matchList(scope.siteIds, ctx.siteId)) return -1;

    // scoring prefers narrower scopes
    if (scope.cameraIds?.length) score += 16;
    if (scope.zoneIds?.length) score += 8;
    if (scope.floorIds?.length) score += 4;
    if (scope.agentIds?.length) score += 2;
    if (scope.siteIds?.length) score += 1;
    return score;
  }
}
