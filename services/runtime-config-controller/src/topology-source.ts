import { readFileSync } from 'node:fs';
import type { Db } from 'mongodb';
import type { RuntimeConfigTopologySnapshot } from '@veyviz/runtime-config';
import { MongoRuntimeConfigAuthorityStore } from './authority-store';

export interface RuntimeConfigTopologySource {
  loadSnapshot(): Promise<RuntimeConfigTopologySnapshot>;
}

export interface RuntimeConfigMongoClient {
  db(name?: string): Db;
  connect(): Promise<RuntimeConfigMongoClient>;
  close(): Promise<void>;
}

export interface CreateMongoRuntimeConfigTopologySourceInput {
  uri?: string;
  dbName?: string;
  env?: NodeJS.ProcessEnv;
  /** See `RuntimeConfigSdDemandConfig.seedNewCamerasOnDemand`. Resolved by the
   * caller because it is only safe when the demand controller is also running,
   * and this function cannot see that. */
  seedSdOnDemand?: boolean;
}

export interface RuntimeConfigTopologySourceHandle {
  source: RuntimeConfigTopologySource;
  authority: MongoRuntimeConfigAuthorityStore;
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
  const filePath = cleanSecretValue(env.RUNTIME_CONFIG_MONGO_URI_FILE);
  if (filePath) {
    const fileValue = cleanSecretValue(readFileSync(filePath, 'utf8'));
    if (fileValue) {
      return fileValue;
    }
  }

  const inlineUri = cleanSecretValue(env.RUNTIME_CONFIG_MONGO_URI);
  if (inlineUri) {
    return inlineUri;
  }
  if (cleanSecretValue(env.NODE_ENV)?.toLowerCase() === 'production') {
    throw new Error(
      'Runtime Config Mongo authority is missing. Set RUNTIME_CONFIG_MONGO_URI_FILE or RUNTIME_CONFIG_MONGO_URI. Generic Mongo fallback is forbidden in production.',
    );
  }
  return DEFAULT_RUNTIME_CONFIG_MONGO_URI;
}

export function resolveMongoDbNameFromEnv(mongoUri: string, env: NodeJS.ProcessEnv = process.env) {
  const explicitDbName = cleanSecretValue(env.RUNTIME_CONFIG_MONGO_DB);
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
  private readonly authority: MongoRuntimeConfigAuthorityStore;

  constructor(db: Db) {
    this.authority = new MongoRuntimeConfigAuthorityStore(db);
  }

  async loadSnapshot(): Promise<RuntimeConfigTopologySnapshot> {
    return this.authority.loadSnapshot();
  }
}

export async function createMongoRuntimeConfigTopologySource({
  uri,
  dbName,
  env = process.env,
  seedSdOnDemand,
}: CreateMongoRuntimeConfigTopologySourceInput = {}): Promise<RuntimeConfigTopologySourceHandle> {
  const mongoUri = cleanSecretValue(uri) ?? resolveMongoUriFromEnv(env);
  const mongoDbName =
    cleanSecretValue(dbName) ??
    resolveMongoDbNameFromEnv(mongoUri, env) ??
    DEFAULT_RUNTIME_CONFIG_MONGO_DB;
  const { MongoClient } = await importMongoClient();
  const client = new MongoClient(mongoUri);
  await client.connect();
  const db = client.db(mongoDbName);
  const authority = new MongoRuntimeConfigAuthorityStore(db, { seedSdOnDemand });
  await authority.initialize();

  return {
    source: authority,
    authority,
    close: () => client.close(),
  };
}
