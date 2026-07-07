import { readFileSync } from 'node:fs';
import type { RuntimeConfigTopologySnapshot } from '@veyviz/runtime-config';

export interface RuntimeConfigTopologySource {
  loadSnapshot(): Promise<RuntimeConfigTopologySnapshot>;
}

export interface RuntimeConfigMongoCursor<T> {
  toArray(): Promise<T[]>;
}

export interface RuntimeConfigMongoCollection<T = Record<string, unknown>> {
  find(
    filter?: Record<string, unknown>,
    options?: { projection?: Record<string, number> },
  ): RuntimeConfigMongoCursor<T>;
}

export interface RuntimeConfigMongoDatabase {
  collection<T = Record<string, unknown>>(name: string): RuntimeConfigMongoCollection<T>;
}

export interface RuntimeConfigMongoClient {
  db(name?: string): RuntimeConfigMongoDatabase;
  connect(): Promise<RuntimeConfigMongoClient>;
  close(): Promise<void>;
}

export interface CreateMongoRuntimeConfigTopologySourceInput {
  uri?: string;
  dbName?: string;
  env?: NodeJS.ProcessEnv;
}

export interface RuntimeConfigTopologySourceHandle {
  source: RuntimeConfigTopologySource;
  close(): Promise<void>;
}

interface MongoClientModule {
  MongoClient: new (uri: string) => RuntimeConfigMongoClient;
}

const importMongoClient = Function('return import("mongodb")') as () => Promise<MongoClientModule>;

export const DEFAULT_RUNTIME_CONFIG_MONGO_DB = 'veyviz_runtime_config';
export const DEFAULT_RUNTIME_CONFIG_MONGO_URI = `mongodb://mongo:27017/${DEFAULT_RUNTIME_CONFIG_MONGO_DB}?tls=true&directConnection=true`;

function cleanSecretValue(value: string | undefined | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function resolveMongoUriFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const filePath =
    cleanSecretValue(env.RUNTIME_CONFIG_MONGO_URI_FILE) ?? cleanSecretValue(env.MONGO_URI_FILE);
  if (filePath) {
    const fileValue = cleanSecretValue(readFileSync(filePath, 'utf8'));
    if (fileValue) {
      return fileValue;
    }
  }

  return (
    cleanSecretValue(env.RUNTIME_CONFIG_MONGO_URI) ??
    cleanSecretValue(env.MONGO_URI) ??
    DEFAULT_RUNTIME_CONFIG_MONGO_URI
  );
}

export function resolveMongoDbNameFromEnv(mongoUri: string, env: NodeJS.ProcessEnv = process.env) {
  const explicitDbName =
    cleanSecretValue(env.RUNTIME_CONFIG_MONGO_DB) ?? cleanSecretValue(env.MONGO_DB);
  if (explicitDbName) {
    return explicitDbName;
  }

  return databaseNameFromMongoUri(mongoUri) ?? DEFAULT_RUNTIME_CONFIG_MONGO_DB;
}

function databaseNameFromMongoUri(mongoUri: string) {
  try {
    const parsed = new URL(mongoUri);
    const database = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    return cleanSecretValue(database ? decodeURIComponent(database) : undefined);
  } catch {
    return undefined;
  }
}

export class EmptyRuntimeConfigTopologySource implements RuntimeConfigTopologySource {
  async loadSnapshot(): Promise<RuntimeConfigTopologySnapshot> {
    return {
      devices: [],
      agentBindings: [],
      cameraBindings: [],
      cameras: [],
    };
  }
}

export class MongoRuntimeConfigTopologySource implements RuntimeConfigTopologySource {
  constructor(private readonly db: RuntimeConfigMongoDatabase) {}

  async loadSnapshot(): Promise<RuntimeConfigTopologySnapshot> {
    const [devices, agentBindings, cameraBindings, cameras] = await Promise.all([
      this.db
        .collection('devices')
        .find(
          { status: { $ne: 'revoked' } },
          { projection: { tenantId: 1, deviceId: 1, mqttIdentityEnabled: 1 } },
        )
        .toArray(),
      this.db
        .collection('device_agent_bindings')
        .find({}, { projection: { tenantId: 1, deviceId: 1, agentId: 1 } })
        .toArray(),
      this.db
        .collection('device_camera_bindings')
        .find({}, { projection: { tenantId: 1, deviceId: 1, cameraId: 1, agentId: 1, siteId: 1 } })
        .toArray(),
      this.db
        .collection('cameras')
        .find(
          {},
          {
            projection: {
              tenantId: 1,
              id: 1,
              cameraId: 1,
              agentId: 1,
              permitted: 1,
              streamPolicy: 1,
            },
          },
        )
        .toArray(),
    ]);

    return {
      devices,
      agentBindings,
      cameraBindings,
      cameras,
    };
  }
}

export async function createMongoRuntimeConfigTopologySource({
  uri,
  dbName,
  env = process.env,
}: CreateMongoRuntimeConfigTopologySourceInput = {}): Promise<RuntimeConfigTopologySourceHandle> {
  const mongoUri = cleanSecretValue(uri) ?? resolveMongoUriFromEnv(env);
  const mongoDbName =
    cleanSecretValue(dbName) ??
    resolveMongoDbNameFromEnv(mongoUri, env) ??
    DEFAULT_RUNTIME_CONFIG_MONGO_DB;
  const { MongoClient } = await importMongoClient();
  const client = new MongoClient(mongoUri);
  await client.connect();

  return {
    source: new MongoRuntimeConfigTopologySource(client.db(mongoDbName)),
    close: () => client.close(),
  };
}
