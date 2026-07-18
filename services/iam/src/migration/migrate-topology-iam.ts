import { createHash } from 'node:crypto';
import {
  MongoClient,
  type Document,
  type IndexDescription,
  type IndexDescriptionInfo,
} from 'mongodb';

export const IAM_AUTHORITY_COLLECTIONS = [
  'iam_permissions',
  'iam_roles',
  'iam_role_permissions',
  'iam_principal_bindings',
  'session_revocations',
] as const;

type CollectionProof = {
  collection: string;
  sourceCount: number;
  targetCount: number;
  sourceDigest: string;
  targetDigest: string;
  matched: boolean;
};

export async function migrateTopologyIamAuthority(env: NodeJS.ProcessEnv = process.env) {
  const sourceUri = required(env.TOPOLOGY_MONGO_URI, 'TOPOLOGY_MONGO_URI');
  const targetUri = required(env.IAM_MONGO_URI, 'IAM_MONGO_URI');
  const sourceDbName = env.TOPOLOGY_MONGO_DB?.trim() || 'veyviz_prod_topology';
  const targetDbName = env.IAM_MONGO_DB?.trim() || 'veyviz_iam';
  if (sourceUri === targetUri && sourceDbName === targetDbName) {
    throw new Error('IAM migration source and target authorities must be distinct.');
  }

  const sourceClient = new MongoClient(sourceUri);
  const targetClient = new MongoClient(targetUri);
  await Promise.all([sourceClient.connect(), targetClient.connect()]);
  try {
    const source = sourceClient.db(sourceDbName);
    const target = targetClient.db(targetDbName);
    const proofs: CollectionProof[] = [];
    for (const collectionName of IAM_AUTHORITY_COLLECTIONS) {
      const sourceCollection = source.collection(collectionName);
      const targetCollection = target.collection(collectionName);
      const sourceRows = await sourceCollection.find({}).sort({ _id: 1 }).toArray();

      if (sourceRows.length) {
        await targetCollection.bulkWrite(
          sourceRows.map((row) => {
            const filter = toAuthorityNaturalFilter(collectionName, row);
            return {
              replaceOne: {
                filter,
                replacement: '_id' in filter ? row : withoutMongoId(row),
                upsert: true,
              },
            };
          }),
          { ordered: false },
        );
      }
      const sourceFilters = sourceRows.map((row) => toAuthorityNaturalFilter(collectionName, row));
      await targetCollection.deleteMany(sourceFilters.length ? { $nor: sourceFilters } : {});
      const sourceIndexes = await sourceCollection.indexes();
      const portableIndexes = sourceIndexes
        .filter((index) => index.name !== '_id_')
        .map(toPortableIndex);
      if (portableIndexes.length) await targetCollection.createIndexes(portableIndexes);

      const targetRows = await targetCollection.find({}).sort({ _id: 1 }).toArray();
      const sourceDigest = digest(sourceRows);
      const targetDigest = digest(targetRows);
      proofs.push({
        collection: collectionName,
        sourceCount: sourceRows.length,
        targetCount: targetRows.length,
        sourceDigest,
        targetDigest,
        matched: sourceRows.length === targetRows.length && sourceDigest === targetDigest,
      });
    }
    if (proofs.some((proof) => !proof.matched)) {
      throw new Error(`IAM authority readback mismatch: ${JSON.stringify(proofs)}`);
    }
    return { sourceDbName, targetDbName, collections: proofs };
  } finally {
    await Promise.all([sourceClient.close(), targetClient.close()]);
  }
}

export function toPortableIndex(index: IndexDescriptionInfo): IndexDescription {
  const portable: IndexDescription = { key: index.key, name: index.name };
  if (typeof index.unique === 'boolean') portable.unique = index.unique;
  if (typeof index.sparse === 'boolean') portable.sparse = index.sparse;
  if (typeof index.expireAfterSeconds === 'number') {
    portable.expireAfterSeconds = index.expireAfterSeconds;
  }
  if (index.partialFilterExpression && typeof index.partialFilterExpression === 'object') {
    portable.partialFilterExpression = index.partialFilterExpression;
  }
  return portable;
}

export function toAuthorityNaturalFilter(collectionName: string, row: Document): Document {
  switch (collectionName) {
    case 'iam_permissions':
      return { key: requiredRowValue(row, 'key', collectionName) };
    case 'iam_roles':
      return {
        tenantId: requiredRowValue(row, 'tenantId', collectionName),
        id: requiredRowValue(row, 'id', collectionName),
      };
    case 'iam_role_permissions':
      return {
        tenantId: requiredRowValue(row, 'tenantId', collectionName),
        roleId: requiredRowValue(row, 'roleId', collectionName),
        permissionId: requiredRowValue(row, 'permissionId', collectionName),
      };
    case 'iam_principal_bindings':
      return {
        tenantId: requiredRowValue(row, 'tenantId', collectionName),
        id: requiredRowValue(row, 'id', collectionName),
      };
    case 'session_revocations':
      return { _id: requiredRowValue(row, '_id', collectionName) };
    default:
      throw new Error(`Unsupported IAM authority collection: ${collectionName}`);
  }
}

function withoutMongoId(row: Document) {
  const { _id: _ignored, ...replacement } = row;
  return replacement;
}

function requiredRowValue(row: Document, field: string, collectionName: string) {
  const value = row[field];
  if (value === undefined || value === null || value === '') {
    throw new Error(`${collectionName} migration row is missing ${field}.`);
  }
  return value;
}

function digest(rows: Document[]) {
  const hash = createHash('sha256');
  const semanticRows = rows
    .map(withoutMongoId)
    .map(stableStringify)
    .sort((left, right) => left.localeCompare(right));
  for (const row of semanticRows) hash.update(row);
  return hash.digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(',')}}`;
}

function required(value: string | undefined, name: string) {
  const normalized = value?.trim();
  if (!normalized) throw new Error(`${name} is required for IAM authority migration.`);
  return normalized;
}

if (require.main === module) {
  void migrateTopologyIamAuthority()
    .then((proof) =>
      console.log(JSON.stringify({ event: 'iam_authority_migration_complete', ...proof })),
    )
    .catch((error) => {
      console.error(
        JSON.stringify({
          event: 'iam_authority_migration_failed',
          message: (error as Error).message,
        }),
      );
      process.exitCode = 1;
    });
}
