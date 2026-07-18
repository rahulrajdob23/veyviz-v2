import { MongoClient } from 'mongodb';
import { readFileSync } from 'node:fs';
import { REDIS_PUBLISHER_LIFECYCLE_DB } from '../config/redis-publisher-mongo.module';
import { migrateRedisPublisherAccess } from './redis-publisher-migration';

const COLLECTION = 'redis_publisher_access';

async function main() {
  const config = resolveRedisPublisherMigrationConfig();
  const sourceClient = new MongoClient(config.sourceUri);
  const targetClient = new MongoClient(config.targetUri);
  try {
    await Promise.all([sourceClient.connect(), targetClient.connect()]);
    const proof = await migrateRedisPublisherAccess(
      sourceClient.db(config.sourceDb).collection(COLLECTION) as never,
      targetClient.db(config.targetDb).collection(COLLECTION) as never,
    );
    console.log(
      JSON.stringify({ event: 'redis_publisher_lifecycle_migration_verified', ...proof }),
    );
  } finally {
    await Promise.allSettled([sourceClient.close(), targetClient.close()]);
  }
}

export function resolveRedisPublisherMigrationConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (filePath: string) => string = (filePath) => readFileSync(filePath, 'utf8'),
) {
  const sourceUri = readRequiredSecret('REDIS_PUBLISHER_MIGRATION_SOURCE_URI', env, readFile);
  const targetUri = readRequiredSecret('REDIS_PUBLISHER_LIFECYCLE_MONGO_URI', env, readFile);
  const sourceDb = env.REDIS_PUBLISHER_MIGRATION_SOURCE_DB?.trim() || 'veyviz_topology';
  const targetDb = env.REDIS_PUBLISHER_LIFECYCLE_MONGO_DB?.trim() || REDIS_PUBLISHER_LIFECYCLE_DB;
  if (sourceUri === targetUri && sourceDb === targetDb) {
    throw new Error('Redis publisher migration source and target authorities must be distinct.');
  }
  return { sourceUri, sourceDb, targetUri, targetDb };
}

function readRequiredSecret(
  key: string,
  env: NodeJS.ProcessEnv,
  readFile: (filePath: string) => string,
) {
  const file = env[`${key}_FILE`]?.trim();
  const value = file ? readFile(file).trim() : env[key]?.trim();
  if (!value) throw new Error(`${key}_FILE or ${key} is required`);
  return value;
}

if (require.main === module) void main();
