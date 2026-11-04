import { Schema, type Connection, type Model } from 'mongoose';
import { CaseState, PolicyStore, PolicyTransaction, policyHash, ref } from './response-policy.contract';
import type { RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';

export type ResponsePolicyRecord<T=Record<string,any>> = { tenantId: string; policyId: string; kind: string; key: string; data: T; fence?: number };
type RecordRow=ResponsePolicyRecord<unknown>;
/** Publication and candidate selection contend on the same tenant-owned catalog record. */
export function policyCatalogFenceScope(tenantId:string){
  ref.parse(tenantId);
  return {tenantId,policyId:`i4-policy-catalog:${policyHash(tenantId)}`,kind:'catalog-fence',key:'head'};
}
export const RESPONSE_POLICY_MODEL = 'AlertsResponsePolicyRecord';
export const RESPONSE_POLICY_COLLECTION = 'alerts_response_policy_records';
export const ResponsePolicyRecordSchema = new Schema<RecordRow>({
  tenantId: { type: String, required: true }, policyId: { type: String, required: true },
  kind: { type: String, required: true }, key: { type: String, required: true },
  data: { type: Schema.Types.Mixed, required: true }, fence: Number,
}, { collection: RESPONSE_POLICY_COLLECTION, versionKey: false });
ResponsePolicyRecordSchema.index({ tenantId: 1, policyId: 1, kind: 1, key: 1 }, { unique: true, name: 'response_policy_record_identity' });
ResponsePolicyRecordSchema.index({ tenantId: 1, policyId: 1, kind: 1, 'data.status': 1, 'data.dueAt': 1, key: 1 }, { name: 'response_policy_due' });
ResponsePolicyRecordSchema.index({ tenantId: 1, policyId: 1, kind: 1, 'data.locationKey': 1, 'data.openedAt': -1 }, { name: 'response_policy_case_location' });
ResponsePolicyRecordSchema.index({ tenantId: 1, policyId: 1, kind: 1, 'data.status': 1, key: 1 }, { name: 'response_policy_held' });

/** Internal candidates only: callers must authorize every policy before returning it. */
export class MongoResponsePolicyCatalog {
  private readonly model: Model<RecordRow>;
  constructor(connection: Connection) { this.model = connection.model<RecordRow>(RESPONSE_POLICY_MODEL); }

  async listCandidates(tenantId: string) {
    ref.parse(tenantId);
    const rows = await this.model.find({ tenantId, kind: 'head', key: 'head' }).sort({ policyId: 1 })
      .limit(1001).select({ _id: 0, policyId: 1 }).lean().exec();
    if (rows.length > 1000) throw new Error('response_policy_unavailable');
    return rows.map(row => ref.parse(row.policyId));
  }
}

/** Same owner connection as incident history; root registers this schema and purge authority. */
export class MongoResponsePolicyStore implements PolicyStore {
  private readonly model: Model<RecordRow>;
  constructor(connection: Connection) { this.model = connection.model<RecordRow>(RESPONSE_POLICY_MODEL); }

  async transaction<T>(tenantId: string, policyId: string, work: (tx: PolicyTransaction) => Promise<T>): Promise<T> {
    await this.model.init();
    for (let attempt = 0; attempt < 3; attempt++) {
    const session = await this.model.db.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const scope = { tenantId, policyId };
        await this.model.updateOne(policyCatalogFenceScope(tenantId),
          {$inc:{fence:1},$setOnInsert:{data:{}}},{upsert:true,session}).exec();
        // A write fence serializes publication, withdrawal, source updates and timer claims.
        await this.model.updateOne({ ...scope, kind: 'fence', key: 'fence' },
          { $inc: { fence: 1 }, $setOnInsert: { data: {} } }, { upsert: true, session }).exec();
        const tx: PolicyTransaction = {
          session,
          get: async <V>(kind: string, key: string) => {
            const row = await this.model.findOne({ ...scope, kind, key }).session(session).lean().exec();
            return row ? row.data as V : null;
          },
          put: async (kind, key, data) => {
            if (Buffer.byteLength(JSON.stringify(data)) > 512 * 1024) throw new Error('response_policy_record_too_large');
            await this.model.updateOne({ ...scope, kind, key }, { $set: { data } }, { upsert: true, session, ignoreUndefined: true }).exec();
          },
          append: async (kind, key, data) => {
            const existing = await tx.get<unknown>(kind, key);
            if (existing !== null) {
              if (policyHash(existing) !== policyHash(data)) throw new Error('response_policy_immutable_conflict');
              return;
            }
            await tx.put(kind, key, data);
          },
          latestCase: async locationKey => {
            const row = await this.model.findOne({ ...scope, kind: 'case', 'data.locationKey': locationKey })
              .sort({ 'data.openedAt': -1, key: -1 }).session(session).lean().exec();
            return row ? row.data as CaseState : null;
          },
          activeCases: async limit => {
            const rows = await this.model.find({ ...scope, kind: 'case', 'data.status': 'active' }).sort({ key: 1 }).limit(limit).session(session).lean().exec();
            return rows.map(row => row.data as CaseState);
          },
          dueCases: async (now, limit) => {
            const rows = await this.model.find({ ...scope, kind: 'case', 'data.status': 'active', 'data.dueAt': { $lte: now } })
              .sort({ 'data.dueAt': 1, key: 1 }).limit(limit).session(session).lean().exec();
            return rows.map(row => row.data as CaseState);
          },
          heldInputs: async (afterId, limit) => {
            const rows = await this.model.find({ ...scope, kind: 'receipt', 'data.status': 'held', key: { $gt: afterId } })
              .sort({ key: 1 }).limit(limit).session(session).lean().exec();
            const values: RuleMilestoneV1[] = [];
            for (const row of rows) {
              const input = await tx.get<RuleMilestoneV1>('evidence', row.key);
              if (input) values.push(input);
            }
            return values;
          },
        };
        const value = await work(tx);
        return { value, completedInTransaction: session.inTransaction() };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10_000 });
      if (result === undefined) throw new Error('response_policy_transaction_unconfirmed');
      if (!result.completedInTransaction) throw new Error('response_policy_transaction_ended_by_callback');
      return result.value;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000 || attempt === 2) throw error;
    } finally { await session.endSession(); }
    }
    throw new Error('response_policy_transaction_conflict');
  }
}
