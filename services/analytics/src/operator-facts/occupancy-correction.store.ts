import { createHash } from 'node:crypto';
import type { mongo } from 'mongoose';
import type { OperatorFactCurrentRequest } from '@veyviz/contracts/dist/operator-facts';

export type CorrectionTarget = OperatorFactCurrentRequest & { boundarySetId: string };
export type OccupancyCorrectionInput = CorrectionTarget & {
  correctionId: string;
  expectedRevision: number;
  configurationVersion: string;
  value: number;
  effectiveAt: string;
  actor: string;
  reason: string;
  evidence: string;
};
export type OccupancyCorrection = Omit<
  OccupancyCorrectionInput,
  'allowedCameraIds' | 'expectedRevision'
> & {
  revision: number;
  recordedAt: string;
  previousBalance: number | null;
};
type Row = OccupancyCorrection & { _id: string; requestDigest: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const correctionConfigurationHash = hash;
export class OccupancyCorrectionError extends Error {
  constructor(
    readonly code:
      | 'revision_conflict'
      | 'correction_conflict'
      | 'invalid_input'
      | 'persistence_unavailable',
  ) {
    super(code);
  }
}

/** Immutable revisions; the built-in unique _id index is the compare-and-swap arbiter. */
export class MongoOccupancyCorrectionStore {
  constructor(
    private readonly collection: mongo.Collection<Row>,
    private readonly clock = () => new Date(),
  ) {}

  private scope(target: CorrectionTarget) {
    return hash([target.tenantId, target.siteId, target.boundarySetId]) + ':';
  }

  async latest(target: CorrectionTarget): Promise<OccupancyCorrection | null> {
    const prefix = this.scope(target);
    const row = await this.collection.findOne(
      { _id: { $gte: prefix, $lt: prefix + '\uffff' } },
      {
        sort: { _id: -1 },
        maxTimeMS: 3000,
        readConcern: { level: 'majority' },
        readPreference: 'primary',
      },
    );
    return row ? this.public(row) : null;
  }

  async append(
    input: OccupancyCorrectionInput,
    previousBalance: number | null,
  ): Promise<OccupancyCorrection> {
    const prefix = this.scope(input);
    const requestDigest = hash([
      input.tenantId,
      input.siteId,
      input.boundarySetId,
      input.correctionId,
      input.expectedRevision,
      input.configurationVersion,
      input.value,
      input.effectiveAt,
      input.actor,
      input.reason,
      input.evidence,
    ]);
    const replay = async () => {
      const row = await this.collection.findOne(
        { _id: { $gte: prefix, $lt: prefix + '\uffff' }, correctionId: input.correctionId },
        {
          maxTimeMS: 3000,
          readConcern: { level: 'majority' },
          readPreference: 'primary',
        },
      );
      if (!row) return null;
      if (row.requestDigest !== requestDigest)
        throw new OccupancyCorrectionError('correction_conflict');
      return this.public(row);
    };
    const existing = await replay();
    if (existing) return existing;
    const latest = await this.latest(input);
    if ((latest?.revision ?? 0) !== input.expectedRevision)
      throw new OccupancyCorrectionError('revision_conflict');
    if (latest && Date.parse(input.effectiveAt) < Date.parse(latest.effectiveAt))
      throw new OccupancyCorrectionError('invalid_input');
    const revision = input.expectedRevision + 1;
    if (!Number.isSafeInteger(revision) || revision <= 0 || revision > 999999999999)
      throw new OccupancyCorrectionError('invalid_input');
    const { expectedRevision: _, allowedCameraIds: __, ...fields } = input;
    const row: Row = {
      ...fields,
      revision,
      previousBalance,
      recordedAt: this.clock().toISOString(),
      _id: prefix + String(revision).padStart(12, '0'),
      requestDigest,
    };
    try {
      const result = await this.collection.insertOne(row, {
        writeConcern: { w: 'majority', j: true },
      });
      if (!result.acknowledged) throw new OccupancyCorrectionError('persistence_unavailable');
      return this.public(row);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        const duplicate = await replay();
        if (duplicate) return duplicate;
        throw new OccupancyCorrectionError('revision_conflict');
      }
      throw error;
    }
  }

  private public(row: Row): OccupancyCorrection {
    const { _id: _, requestDigest: __, ...result } = row;
    return result;
  }
}
