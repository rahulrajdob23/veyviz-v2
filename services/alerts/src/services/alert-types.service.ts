import {withAlertTypeCatalogMutation} from '../notification-decisions/alert-type-catalog-fence';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { TaxonomyOperationService } from './taxonomy-operation.service';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AlertTypeDefinitionSchema,
  DEFAULT_ALERT_TYPES,
} from '@veyviz/shared/dist/domain/alert-type';
// Same rule, one implementation: other services raising an alert resolve per-site configuration
// through this exact function instead of guessing at whichever row came back first.
import { selectAlertTypeForScope } from '@veyviz/shared/dist/domain/alert-type-scope';
import {canonicalCatalogContext,selectUniqueCatalogType,typeSemanticRevision,type CatalogSelectionContext} from '../response-policy/alert-type-catalog-selection';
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

const AlertTypePresentationSchema = AlertTypeDefinitionSchema.pick({
  shortName: true,
  iconKey: true,
});

@Injectable()
export class AlertTypesService {
  private readonly logger = new Logger(AlertTypesService.name);

  constructor(
    @InjectModel(AlertTypeEntity.name)
    private readonly model: Model<AlertTypeDocument>,
    private readonly taxonomyOperations: TaxonomyOperationService = undefined!,
  ) {}

  async loadDefaults(
    tenantId: string,
    requestedCategory: AlertTypeDefaultsCategory = 'all',
  ) {
    const category = this.normalizeDefaultsCategory(requestedCategory);
    const defaults = DEFAULT_ALERT_TYPES.filter(
      (entry) => category === 'all' || entry.category === category,
    );

    const {inserted,existing}=await withAlertTypeCatalogMutation(this.model.db,tenantId,async session=>{
      let inserted=0,existing=0;
      for (const entry of defaults) {
        const {key,...insertableDefaults}=entry;
        const result=await this.model.updateOne({tenantId,key},
          {$setOnInsert:{...insertableDefaults,enabled:true}},{upsert:true,session}).exec();
        if(result.upsertedCount)inserted+=1;else existing+=1;
      }
      return {inserted,existing};
    });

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
    if (input.tenantId !== undefined && input.tenantId !== tenantId) {
      throw new BadRequestException('Alert type tenant does not match the authenticated tenant');
    }
    const presentation = this.parsePresentation(input);
    if (input.key) {
      await this.assertTaxonomyMutationAllowed({ tenantId, key: input.key });
    }
    const saved=await withAlertTypeCatalogMutation(this.model.db,tenantId,async session=>{
      // Construct inside the callback: the Mongo driver may retry an aborted transaction.
      const doc=new this.model({...input,...presentation,tenantId});
      await doc.save({session});return doc.toObject();
    });
    return this.serialize(saved);
  }

  async update(
    id: string,
    patch: Partial<AlertTypeDefinition>,
    tenantId: string,
  ) {
    const { tenantId: requestedTenantId, ...changes } = {
      ...patch,
      ...this.parsePresentation(patch),
    };
    if (requestedTenantId !== undefined && requestedTenantId !== tenantId) {
      throw new BadRequestException('Alert type tenant cannot be changed');
    }
    const query = this.buildIdQuery(id, tenantId);
    await this.assertTaxonomyMutationAllowed(query);
    if (changes.enabled === false || changes.key !== undefined || changes.scope !== undefined) {
      const existing = await this.model.findOne(query).lean().exec();
      if (!existing) throw new NotFoundException(`Alert type ${id} not found`);
      if (!this.taxonomyOperations) throw new ServiceUnavailableException('Taxonomy mutation authority unavailable');
      const result = await this.taxonomyOperations.mutate(tenantId, existing, 'update', changes as Record<string, unknown>);
      return this.serialize(result as unknown as AlertTypeEntity);
    }
    const updated = await withAlertTypeCatalogMutation(this.model.db,tenantId,session=>this.model
      .findOneAndUpdate(query, { $set: changes }, { new: true, session })
      .lean().exec());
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
    const policy = { ...input.policy, ...this.parsePresentation(input.policy) };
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
      .findOne({ tenantId: input.tenantId, key: policy.key })
      .lean()
      .exec();
    if (existing?.policyOwner && existing.policyOwner !== owner) {
      throw new BadRequestException(
        `Alert type ${policy.key} is owned by ${existing.policyOwner}`,
      );
    }
    if (existing && (existing.policyRevision ?? 0) >= input.revision) {
      return this.serialize(existing);
    }

    if (existing && (
      policy.enabled === false || policy.scope !== undefined
    )) {
      if (!this.taxonomyOperations) throw new ServiceUnavailableException('Taxonomy mutation authority unavailable');
      const result = await this.taxonomyOperations.mutate(input.tenantId, existing, 'update', {
        ...policy, tenantId: input.tenantId, policyOwner: owner,
        policyRevision: input.revision, policyIdempotencyKey: idempotencyKey,
      });
      return this.serialize(result as unknown as AlertTypeEntity);
    }

    const updated = await withAlertTypeCatalogMutation(this.model.db,input.tenantId,session=>this.model
      .findOneAndUpdate(
        {
          tenantId: input.tenantId,
          key: policy.key,
          $or: [
            { policyRevision: { $exists: false } },
            { policyRevision: { $lt: input.revision } },
          ],
        },
        {
          $set: {
            ...policy,
            tenantId: input.tenantId,
            policyOwner: owner,
            policyRevision: input.revision,
            policyIdempotencyKey: idempotencyKey,
          },
        },
        { new: true, upsert: !existing, setDefaultsOnInsert: true, session },
      )
      .lean()
      .exec());

    if (updated) {
      return this.serialize(updated);
    }
    const current = await this.model
      .findOne({ tenantId: input.tenantId, key: policy.key })
      .lean()
      .exec();
    if (!current) {
      throw new NotFoundException(
        `Alert type ${policy.key} was not projected`,
      );
    }
    return this.serialize(current);
  }

  async delete(id: string, tenantId: string) {
    const query = this.buildIdQuery(id, tenantId);
    await this.assertTaxonomyMutationAllowed(query);
    const existing = await this.model.findOne(query).lean().exec();
    if (!existing) {
      throw new NotFoundException(`Alert type ${id} not found`);
    }
    if (!this.taxonomyOperations) throw new ServiceUnavailableException('Taxonomy mutation authority unavailable');
    await this.taxonomyOperations.mutate(tenantId, existing, 'delete');
    return { id, deleted: true };
  }

  async purgeTaxonomyOperations(tenantId: string) {
    if (!this.taxonomyOperations) throw new ServiceUnavailableException('Taxonomy mutation authority unavailable');
    return this.taxonomyOperations.purgeTenant(tenantId);
  }

  async taxonomyOperationStatus(tenantId: string, operationId: string) {
    if (!this.taxonomyOperations) throw new ServiceUnavailableException('Taxonomy mutation authority unavailable');
    return this.taxonomyOperations.status(tenantId, operationId);
  }

  async resolve(
    tenantId: string,
    key: string,
    ctx: AlertTypeContext,
  ): Promise<AlertTypeDefinition | null> {
    const rows = await this.model
      .find({ tenantId, key, enabled: { $ne: false } })
      .lean();
    const selected = selectAlertTypeForScope(rows, ctx);
    return selected ? this.serialize(selected) : null;
  }

  async resolveCatalogSelection(tenantId:string,key:string,context:CatalogSelectionContext) {
    context=canonicalCatalogContext(context);
    const rows=await this.model.find({tenantId,key}).limit(1001).maxTimeMS(3000).lean().exec();
    const selected=selectUniqueCatalogType(rows,tenantId,key,context);
    return selected?{definition:this.serialize(selected),revision:typeSemanticRevision(selected),context}:null;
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
    const thresholds = rest.thresholds;
    // This retired default used dwell seconds where severity scores belong.
    const legacyDwellThresholds =
      rest.key === 'ai_rule_dwell_threshold' &&
      thresholds?.low === 0 &&
      thresholds.medium === 60 &&
      thresholds.high === 300 &&
      Object.keys(thresholds).length === 3;
    return {
      id: id ?? _id?.toString?.(),
      tenantId: rest.tenantId,
      key: rest.key,
      alertTypeKey: rest.alertTypeKey ?? undefined,
      label: rest.label,
      ...(rest.shortName != null ? { shortName: rest.shortName } : {}),
      ...(rest.iconKey != null ? { iconKey: rest.iconKey } : {}),
      category: this.resolveCategory(rest.key, rest.category),
      description: rest.description ?? undefined,
      thresholds: legacyDwellThresholds ? undefined : thresholds ?? undefined,
      defaultSeverity:
        (rest.defaultSeverity as AlertTypeDefinition['defaultSeverity']) ??
        'medium',
      isDefault: rest.isDefault ?? false,
      scope: (rest.scope ?? undefined) as AlertTypeScope | undefined,
      schedule: rest.schedule ?? undefined,
      alertTags: rest.alertTags ?? undefined,
      enabled: rest.enabled ?? true,
      notifications: rest.notifications ?? undefined,
    };
  }

  private buildIdQuery(id: string, tenantId: string) {
    if (Types.ObjectId.isValid(id)) {
      return { _id: new Types.ObjectId(id), tenantId };
    }
    return { tenantId, $or: [{ id }, { key: id }] };
  }

  private parsePresentation(input: Partial<AlertTypeDefinition>) {
    const result = AlertTypePresentationSchema.safeParse(input);
    if (!result.success) {
      throw new BadRequestException(result.error.message);
    }
    return result.data;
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
}
