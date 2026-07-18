import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { LiveStateEntity } from '../models/livestate.model';

type IndexKey = Record<string, 1>;
type CollectionIndex = {
  name?: string;
  key: Record<string, unknown>;
  unique?: boolean;
};
type IndexedModel = {
  collection: {
    indexes(): Promise<CollectionIndex[]>;
    createIndex(key: IndexKey, options: { unique: true; name: string }): Promise<unknown>;
    dropIndex(name: string): Promise<unknown>;
  };
};

@Injectable()
export class TenantIndexMaintenanceService implements OnModuleInit {
  private readonly logger = new Logger(TenantIndexMaintenanceService.name);

  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
  ) {}

  async onModuleInit(): Promise<void> {
    await Promise.all([
      this.ensureTenantScopedIndex(
        this.agentModel,
        'agents',
        'id',
        { tenantId: 1, id: 1 },
        'tenantId_1_id_1_unique',
      ),
      this.ensureTenantScopedIndex(
        this.liveStateModel,
        'live_states',
        'cameraId',
        { tenantId: 1, cameraId: 1 },
        'tenantId_1_cameraId_1_unique',
      ),
    ]);
    this.logger.log('Reports tenant-scoped projection indexes are ready');
  }

  private async ensureTenantScopedIndex(
    model: IndexedModel,
    collectionName: string,
    legacyFieldName: string,
    key: IndexKey,
    name: string,
  ): Promise<void> {
    await this.dropLegacySingleFieldIndex(model, collectionName, legacyFieldName);
    await this.createUniqueIndexIfMissing(model, key, name);
  }

  private async createUniqueIndexIfMissing(
    model: IndexedModel,
    key: IndexKey,
    name: string,
  ): Promise<void> {
    const indexes = await this.listIndexes(model);
    if (indexes.some((index) => index.unique === true && this.sameKey(index.key, key))) {
      return;
    }
    await model.collection.createIndex(key, { unique: true, name });
  }

  private async dropLegacySingleFieldIndex(
    model: IndexedModel,
    collectionName: string,
    fieldName: string,
  ): Promise<void> {
    const indexes = await this.listIndexes(model);
    for (const index of indexes) {
      const indexName = index.name;
      if (!indexName || indexName === '_id_') {
        continue;
      }
      const key = index.key as Record<string, unknown>;
      const keyNames = Object.keys(key);
      if (keyNames.length === 1 && key[fieldName] === 1) {
        await model.collection.dropIndex(indexName);
        this.logger.warn(`Dropped legacy global ${collectionName}.${fieldName} index ${indexName}`);
      }
    }
  }

  private async listIndexes(model: IndexedModel): Promise<CollectionIndex[]> {
    try {
      return await model.collection.indexes();
    } catch (error) {
      const mongoError = error as { code?: number; codeName?: string };
      if (mongoError.code === 26 || mongoError.codeName === 'NamespaceNotFound') {
        return [];
      }
      throw error;
    }
  }

  private sameKey(actual: Record<string, unknown>, expected: IndexKey): boolean {
    const actualKeys = Object.keys(actual);
    const expectedKeys = Object.keys(expected);
    return (
      actualKeys.length === expectedKeys.length &&
      expectedKeys.every((key) => actual[key] === expected[key])
    );
  }
}
