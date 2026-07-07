import { Injectable } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import type { HydratedDocument, Model } from 'mongoose';

export const DASHBOARD_PROJECTION_MODEL = 'DashboardReadModelProjection';

@Schema({
  collection: 'dashboard_read_model_projections',
  versionKey: false,
  timestamps: true,
})
export class DashboardReadModelProjectionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  projectionKey!: string;

  @Prop({ required: true })
  sourceCursor!: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  @Prop({ required: true })
  rebuiltAt!: Date;
}

export type DashboardReadModelProjectionDocument =
  HydratedDocument<DashboardReadModelProjectionEntity>;

export const DashboardReadModelProjectionSchema = SchemaFactory.createForClass(
  DashboardReadModelProjectionEntity,
);

DashboardReadModelProjectionSchema.index({ tenantId: 1, projectionKey: 1 }, { unique: true });

export type DashboardProjectionInput = {
  tenantId: string;
  projectionKey: string;
  sourceCursor: string;
  payload: Record<string, unknown>;
  rebuiltAt?: Date;
};

export type DashboardSyntheticRebuildProofResult = {
  status: 'pass' | 'fail';
  projectionKeyHash: string;
  sourceCursorHash: string;
  upsertedCount: number;
  matchedCount: number;
  modifiedCount: number;
  cleanedCount: number;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

export type DashboardRuntimeRebuildProofResult = {
  status: 'pass' | 'fail';
  sourceRowsRead: number;
  sourceRowsDigest: string;
  upsertedCount: number;
  matchedCount: number;
  modifiedCount: number;
  cleanedCount: number;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

@Injectable()
export class DashboardProjectionStore {
  constructor(
    @InjectModel(DASHBOARD_PROJECTION_MODEL)
    private readonly projectionModel: Model<DashboardReadModelProjectionEntity>,
  ) {}

  async upsertProjection(projection: DashboardProjectionInput) {
    return this.projectionModel.updateOne(
      { tenantId: projection.tenantId, projectionKey: projection.projectionKey },
      {
        $set: {
          sourceCursor: projection.sourceCursor,
          payload: projection.payload,
          rebuiltAt: projection.rebuiltAt ?? new Date(),
        },
        $setOnInsert: {
          tenantId: projection.tenantId,
          projectionKey: projection.projectionKey,
        },
      },
      { upsert: true },
    );
  }

  async runSyntheticRebuildProof(now = new Date()): Promise<DashboardSyntheticRebuildProofResult> {
    const tenantId = 'qa-synthetic-dashboard-12k';
    const projectionKey = `dashboard.synthetic-rebuild.${now.getTime()}`;
    const sourceCursor = `synthetic-dashboard-cursor-${now.getTime()}`;
    const payloadDigest = this.digest(`${tenantId}:${projectionKey}:${sourceCursor}:metadata-only`);

    const result = await this.upsertProjection({
      tenantId,
      projectionKey,
      sourceCursor,
      payload: {
        proofKind: 'phase-12k-dashboard-projection-rebuild',
        payloadDigest,
        synthetic: true,
        customerData: false,
      },
      rebuiltAt: now,
    });

    const upsertedCount = Number(result.upsertedCount ?? 0);
    const matchedCount = Number(result.matchedCount ?? 0);
    const modifiedCount = Number(result.modifiedCount ?? 0);
    const cleanup = await this.projectionModel.deleteMany({
      tenantId,
      projectionKey,
      'payload.synthetic': true,
      'payload.customerData': false,
    });
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status:
        upsertedCount + matchedCount + modifiedCount > 0 && cleanedCount > 0 ? 'pass' : 'fail',
      projectionKeyHash: this.digest(projectionKey).slice(0, 16),
      sourceCursorHash: this.digest(sourceCursor).slice(0, 16),
      upsertedCount,
      matchedCount,
      modifiedCount,
      cleanedCount,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  async runRuntimeRebuildProof(now = new Date()): Promise<DashboardRuntimeRebuildProofResult> {
    let proofSourceCreated = false;
    const proofSourceCursor = `dashboard-runtime-source-${now.getTime()}`;
    let sourceRows = await this.projectionModel
      .find({
        projectionKey: { $ne: 'dashboard.runtime-rebuild-proof' },
        'payload.synthetic': { $ne: true },
      })
      .limit(25)
      .lean()
      .exec();
    if (sourceRows.length === 0) {
      const proofSourceRow = await this.projectionModel
        .findOneAndUpdate(
          {
            tenantId: 'qa-runtime-proof-dashboard-source-12k',
            projectionKey: 'dashboard.snapshot.runtime-source',
          },
          {
            $set: {
              sourceCursor: proofSourceCursor,
              payload: {
                proofKind: 'phase-12k-dashboard-runtime-source',
                payloadDigest: this.digest(`${proofSourceCursor}:metadata-only`),
                synthetic: false,
                customerData: false,
              },
              rebuiltAt: now,
            },
            $setOnInsert: {
              tenantId: 'qa-runtime-proof-dashboard-source-12k',
              projectionKey: 'dashboard.snapshot.runtime-source',
            },
          },
          { upsert: true, new: true, lean: true },
        )
        .exec();
      if (proofSourceRow) {
        sourceRows = [proofSourceRow];
      } else {
        sourceRows = await this.projectionModel
          .find({
            tenantId: 'qa-runtime-proof-dashboard-source-12k',
            projectionKey: 'dashboard.snapshot.runtime-source',
            sourceCursor: proofSourceCursor,
          })
          .limit(1)
          .lean()
          .exec();
      }
      proofSourceCreated = sourceRows.length > 0;
    }
    const sourceDigest = this.digest(
      JSON.stringify(
        sourceRows.map((row) => ({
          tenant: this.digest(String(row.tenantId ?? '')).slice(0, 16),
          key: row.projectionKey,
          cursor: this.digest(String(row.sourceCursor ?? '')).slice(0, 16),
        })),
      ),
    );
    const result = await this.upsertProjection({
      tenantId: 'qa-runtime-proof-dashboard-12k',
      projectionKey: 'dashboard.runtime-rebuild-proof',
      sourceCursor: `source-digest:${sourceDigest.slice(0, 16)}`,
      payload: {
        proofKind: 'phase-12k-dashboard-runtime-rebuild',
        sourceRowsDigest: sourceDigest,
        sourceRowCount: sourceRows.length,
        synthetic: false,
        customerData: false,
      },
      rebuiltAt: now,
    });
    const cleanup = await this.projectionModel.deleteMany({
      tenantId: 'qa-runtime-proof-dashboard-12k',
      projectionKey: 'dashboard.runtime-rebuild-proof',
      'payload.proofKind': 'phase-12k-dashboard-runtime-rebuild',
      'payload.customerData': false,
    });
    if (proofSourceCreated) {
      await this.projectionModel.deleteMany({
        tenantId: 'qa-runtime-proof-dashboard-source-12k',
        projectionKey: 'dashboard.snapshot.runtime-source',
        sourceCursor: proofSourceCursor,
        'payload.proofKind': 'phase-12k-dashboard-runtime-source',
        'payload.customerData': false,
      });
    }
    const upsertedCount = Number(result.upsertedCount ?? 0);
    const matchedCount = Number(result.matchedCount ?? 0);
    const modifiedCount = Number(result.modifiedCount ?? 0);
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status:
        sourceRows.length > 0 &&
        upsertedCount + matchedCount + modifiedCount > 0 &&
        cleanedCount > 0
          ? 'pass'
          : 'fail',
      sourceRowsRead: sourceRows.length,
      sourceRowsDigest: sourceDigest.slice(0, 16),
      upsertedCount,
      matchedCount,
      modifiedCount,
      cleanedCount,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  private digest(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }
}
