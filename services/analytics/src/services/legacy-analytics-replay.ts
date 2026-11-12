import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ClientSession, Connection } from 'mongoose';
import { z } from 'zod';
import { touchMeasurementTenant } from './measurement-tenant-fence';

export const LEGACY_ANALYTICS_REPLAY_COLLECTION = 'analytics_legacy_replay';
const reference = z.string().trim().min(1).max(256);
const redisId = z.string().max(41).regex(/^(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/);
const scopeSchema = z.object({ tenantId: reference, stream: reference, kind: z.literal('footfall'),
  startId: redisId, group: z.string().regex(/^veyviz-legacy-[a-z0-9][a-z0-9._-]{0,95}$/),
  state: z.enum(['fenced', 'active']), approvalDigest: z.string().regex(/^[a-f0-9]{64}$/),
  reconciliationDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type LegacyReplayScope = z.infer<typeof scopeSchema>;
export function loadLegacyReplayScopes(env: NodeJS.ProcessEnv): LegacyReplayScope[] {
  const file = env.ANALYTICS_LEGACY_REPLAY_CONFIG_FILE?.trim();
  if (!file) return [];
  const bytes = readFileSync(file);
  if (bytes.length > 65_536) throw new Error('Legacy cutover configuration is oversized');
  const config = z.object({ version: z.literal(1), scopes: z.array(scopeSchema).max(128) }).strict().parse(JSON.parse(bytes.toString('utf8')));
  const identities = new Set<string>(), groups = new Set<string>();
  for (const scope of config.scopes) {
    const identity = JSON.stringify([scope.tenantId, scope.stream]);
    const group = JSON.stringify([scope.stream, scope.group]);
    if (identities.has(identity) || groups.has(group)) throw new Error('Legacy cutover scopes overlap');
    identities.add(identity); groups.add(group);
  }
  return config.scopes;
}
export function afterLegacyBoundary(id: string, boundary: string): boolean {
  if (!redisId.safeParse(id).success || !redisId.safeParse(boundary).success) throw new Error('Invalid legacy cutover ID');
  const [ms, seq] = id.split('-').map(BigInt), [startMs, startSeq] = boundary.split('-').map(BigInt);
  return ms > startMs || ms === startMs && seq > startSeq;
}
export function legacyDigest(value: unknown): string {
  const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().filter(key => item[key] !== undefined).map(key => [key, canonical(item[key])])) : item;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
export type LegacyEffect = { tenantId: string; event: Record<string, unknown>; ledger: Record<string, unknown>[] };
type Receipt = { _id: string; tenantId: string; source: unknown; payloadHash: string; committedAt: Date;
  effect: LegacyEffect; status: 'pending' | 'sending' | 'delivered'; nextAttemptAt: number; claim?: string; claimUntil?: number };
type Gap = { _id: string; tenantId: string; kind: 'retained_payload_missing'; stream: string; sourceMessageId: string; recordedAt: Date };
async function retryUniqueRace<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; return work(); }
}

/** Receipts and the dependent projection/history/outbox commit in the same Analytics transaction. */
export class LegacyAnalyticsReplayStore {
  private ready?: Promise<void>;
  constructor(private readonly connection: Connection) {}
  private collection() {
    if (!this.connection.db) throw new Error('Legacy replay owner is unavailable');
    return this.connection.db.collection<Receipt>(LEGACY_ANALYTICS_REPLAY_COLLECTION);
  }
  async verifyReadiness() {
    if (!this.ready) this.ready = (async () => {
      const indexes = await this.collection().listIndexes().toArray();
      if (!indexes.some(index => index.name === '_id_' && JSON.stringify(index.key) === '{"_id":1}') ||
        indexes.some(index => index.expireAfterSeconds !== undefined)) throw new Error('Legacy receipt retention/index readiness is unavailable');
    })().catch(error => { this.ready = undefined; throw error; });
    return this.ready;
  }
  async recordGap(tenantId: string, stream: string, sourceMessageId: string) {
    await this.verifyReadiness();
    const session = await this.connection.startSession();
    try {
      await retryUniqueRace(() => session.withTransaction(async () => {
        await touchMeasurementTenant(this.connection, session, tenantId);
        await this.connection.db!.collection<Gap>(LEGACY_ANALYTICS_REPLAY_COLLECTION).updateOne(
          { _id: `gap:${legacyDigest([tenantId, stream, sourceMessageId])}` },
          { $setOnInsert: { tenantId, stream, sourceMessageId, kind: 'retained_payload_missing', recordedAt: new Date() } }, { upsert: true, session });
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
    } finally { await session.endSession(); }
  }
  async hasGap(tenantId: string, session?: ClientSession) {
    await this.verifyReadiness();
    return await this.connection.db!.collection<Gap>(LEGACY_ANALYTICS_REPLAY_COLLECTION)
      .countDocuments({ tenantId, kind: 'retained_payload_missing' }, { limit: 1, session }) > 0;
  }
  async accept(tenantId: string, source: unknown, content: unknown,
    write: (session: ClientSession, receiptId: string) => Promise<LegacyEffect>): Promise<'accepted' | 'duplicate'> {
    await this.verifyReadiness();
    const receipts = this.collection(), _id = legacyDigest([tenantId, source]), payloadHash = legacyDigest(content);
    const session = await this.connection.startSession();
    let result: 'accepted' | 'duplicate' = 'accepted';
    try {
      await retryUniqueRace(() => session.withTransaction(async () => {
        await touchMeasurementTenant(this.connection, session, tenantId);
        const original = await receipts.findOne({ _id }, { session });
        if (original) {
          if (original.payloadHash !== payloadHash || original.tenantId !== tenantId) throw new Error('Legacy immutable source conflict');
          result = 'duplicate'; return;
        }
        if (await this.hasGap(tenantId, session)) throw new Error('Legacy crossing coverage is incomplete');
        const effect = await write(session, _id);
        await receipts.insertOne({ _id, tenantId, source, payloadHash, committedAt: new Date(), effect,
          status: 'pending', nextAttemptAt: 0 }, { session });
        result = 'accepted';
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
      return result;
    } finally { await session.endSession(); }
  }
  async drain(send: (effect: LegacyEffect) => Promise<void>, now = Date.now()): Promise<boolean> {
    await this.verifyReadiness();
    const receipts = this.collection(), claim = randomUUID();
    const row = await receipts.findOneAndUpdate({ $or: [{ status: 'pending', nextAttemptAt: { $lte: now } },
      { status: 'sending', claimUntil: { $lte: now } }] }, { $set: { status: 'sending', claim, claimUntil: now + 30_000 } },
    { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: 'after', includeResultMetadata: false });
    if (!row) return false;
    try {
      await send(row.effect);
      await receipts.updateOne({ _id: row._id, claim }, { $set: { status: 'delivered' }, $unset: { claim: '', claimUntil: '' } });
      return true;
    } catch {
      await receipts.updateOne({ _id: row._id, claim }, { $set: { status: 'pending', nextAttemptAt: now + 5000 }, $unset: { claim: '', claimUntil: '' } });
      return false;
    }
  }
}
