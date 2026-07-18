import { createHash } from 'node:crypto';

export type RedisPublisherMigrationDocument = Record<string, unknown> & {
  _id: unknown;
  tenantId?: unknown;
  publisherId?: unknown;
  username?: unknown;
};

export type RedisPublisherMigrationCollection = {
  find: (filter: Record<string, unknown>) => {
    toArray: () => Promise<RedisPublisherMigrationDocument[]>;
  };
  findOne: (filter: Record<string, unknown>) => Promise<RedisPublisherMigrationDocument | null>;
  insertOne: (document: RedisPublisherMigrationDocument) => Promise<unknown>;
};

export type RedisPublisherMigrationProof = {
  sourceCount: number;
  insertedCount: number;
  existingCount: number;
  sourceDigest: string;
  targetReadbackDigest: string;
  tenantCount: number;
};

export async function migrateRedisPublisherAccess(
  source: RedisPublisherMigrationCollection,
  target: RedisPublisherMigrationCollection,
): Promise<RedisPublisherMigrationProof> {
  const sourceRows = await source.find({}).toArray();
  validateRows(sourceRows, 'source');
  validateUniqueUsernames(sourceRows, 'source');
  let insertedCount = 0;
  let existingCount = 0;

  for (const sourceRow of sourceRows) {
    const existing = await target.findOne({ _id: sourceRow._id });
    if (existing) {
      if (documentDigest(existing) !== documentDigest(sourceRow)) {
        throw new Error(`target row diverges for publisher ${String(sourceRow.publisherId)}`);
      }
      existingCount += 1;
      continue;
    }
    await target.insertOne(sourceRow);
    insertedCount += 1;
  }

  const readbackRows: RedisPublisherMigrationDocument[] = [];
  for (const sourceRow of sourceRows) {
    const readback = await target.findOne({ _id: sourceRow._id });
    if (!readback)
      throw new Error(`target readback missing publisher ${String(sourceRow.publisherId)}`);
    readbackRows.push(readback);
  }
  validateRows(readbackRows, 'target readback');

  const sourceDigest = collectionDigest(sourceRows);
  const targetReadbackDigest = collectionDigest(readbackRows);
  if (sourceDigest !== targetReadbackDigest) {
    throw new Error('Redis publisher migration readback digest mismatch');
  }

  return {
    sourceCount: sourceRows.length,
    insertedCount,
    existingCount,
    sourceDigest,
    targetReadbackDigest,
    tenantCount: new Set(sourceRows.map((row) => String(row.tenantId))).size,
  };
}

export function collectionDigest(rows: RedisPublisherMigrationDocument[]) {
  const documents = rows
    .map((row) => canonicalJson(row))
    .sort((left, right) => left.localeCompare(right));
  return createHash('sha256').update(documents.join('\n'), 'utf8').digest('hex');
}

function documentDigest(row: RedisPublisherMigrationDocument) {
  return createHash('sha256').update(canonicalJson(row), 'utf8').digest('hex');
}

function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function validateRows(rows: RedisPublisherMigrationDocument[], label: string) {
  for (const row of rows) {
    if (typeof row.tenantId !== 'string' || !row.tenantId.trim()) {
      throw new Error(`${label} contains a tenantless Redis publisher row`);
    }
    if (typeof row.publisherId !== 'string' || !row.publisherId.trim()) {
      throw new Error(`${label} contains a Redis publisher row without publisherId`);
    }
  }
}

function validateUniqueUsernames(rows: RedisPublisherMigrationDocument[], label: string) {
  const usernames = new Set<string>();
  for (const row of rows) {
    const username = typeof row.username === 'string' ? row.username.trim() : '';
    if (!username) throw new Error(`${label} contains a Redis publisher row without username`);
    if (usernames.has(username)) {
      throw new Error(`${label} contains duplicate global Redis ACL username ${username}`);
    }
    usernames.add(username);
  }
}
