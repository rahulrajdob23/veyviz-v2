import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient, type PoolConfig, type QueryResult } from 'pg';
import { FORENSICS_MIGRATIONS_TABLE, getForensicsMigrations } from './forensics-migrations';

type Queryable = {
  query: (
    text: string,
    params?: readonly unknown[],
  ) => Promise<QueryResult<Record<string, unknown>>>;
};

@Injectable()
export class ForensicsPg implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ForensicsPg.name);
  private pool: Pool | null = null;

  async onModuleInit() {
    this.pool = new Pool(buildForensicsPgConfig());
    await this.pool.query('SELECT 1');
    await runForensicsMigrations(this.pool);
    this.logger.log('Forensics Postgres connected and migrations applied.');
  }

  async onModuleDestroy() {
    await this.pool?.end();
    this.pool = null;
  }

  async query<T extends Record<string, unknown>>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.requirePool().query(text, params) as Promise<QueryResult<T>>;
  }

  async withClient<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.requirePool().connect();
    try {
      return await handler(client);
    } finally {
      client.release();
    }
  }

  async withTransaction<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        const result = await handler(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
  }

  private requirePool(): Pool {
    if (!this.pool) {
      throw new Error('Forensics Postgres pool is not initialized.');
    }
    return this.pool;
  }
}

export function buildForensicsPgConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const connectionString = env.FORENSICS_DB_URL?.trim();
  const ssl = buildForensicsDbSslConfig(env);
  const config: PoolConfig = {
    application_name: 'veyviz-forensics',
    max: readPositiveInt(env.FORENSICS_DB_POOL_MAX, 10),
    idleTimeoutMillis: readPositiveInt(env.FORENSICS_DB_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: readPositiveInt(env.FORENSICS_DB_CONNECT_TIMEOUT_MS, 10_000),
    ssl,
  };

  if (connectionString) {
    config.connectionString = connectionString;
    return config;
  }

  config.host = env.FORENSICS_DB_HOST?.trim() || '127.0.0.1';
  config.port = readPositiveInt(env.FORENSICS_DB_PORT, 5432);
  config.database = env.FORENSICS_DB_NAME?.trim() || 'forensics';
  config.user = env.FORENSICS_DB_USER?.trim() || env.FORENSICS_DB_USERNAME?.trim() || 'forensics';
  config.password =
    env.FORENSICS_DB_PASSWORD?.trim() || readSecretFile(env.FORENSICS_DB_PASSWORD_FILE);
  return config;
}

function readSecretFile(path: string | undefined): string | undefined {
  const trimmedPath = path?.trim();
  if (!trimmedPath || !existsSync(trimmedPath)) {
    return undefined;
  }
  return readFileSync(trimmedPath, 'utf8').trim();
}

export async function runForensicsMigrations(pool: Pool) {
  await ensureMigrationsTable(pool);
  const appliedRows = await pool.query<{ id: string }>(
    `SELECT id FROM ${FORENSICS_MIGRATIONS_TABLE} ORDER BY id ASC`,
  );
  const applied = new Set(appliedRows.rows.map((row) => row.id));

  for (const migration of getForensicsMigrations()) {
    if (applied.has(migration.id)) {
      continue;
    }

    await withMigrationTransaction(pool, async (client) => {
      await client.query(migration.up);
      await client.query(
        `INSERT INTO ${FORENSICS_MIGRATIONS_TABLE} (id, name, checksum, applied_at)
         VALUES ($1, $2, $3, NOW())`,
        [migration.id, migration.name, migration.checksum],
      );
    });
  }
}

async function ensureMigrationsTable(executor: Queryable) {
  await executor.query(`
    CREATE TABLE IF NOT EXISTS ${FORENSICS_MIGRATIONS_TABLE} (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL
    );
  `);
}

async function withMigrationTransaction(
  pool: Pool,
  handler: (client: PoolClient) => Promise<void>,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await handler(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function buildForensicsDbSslConfig(env: NodeJS.ProcessEnv) {
  const mode = (env.FORENSICS_DB_SSLMODE?.trim().toLowerCase() || 'disable').replace(/_/g, '-');
  if (mode === 'disable' || mode === 'false' || mode === 'off' || mode === '0') {
    return undefined;
  }

  const caPath = env.FORENSICS_DB_CA_CERT?.trim();
  const ca = caPath && existsSync(caPath) ? readFileSync(caPath, 'utf8') : undefined;

  return {
    ca,
    rejectUnauthorized: mode === 'verify-full' || mode === 'verify-ca',
  };
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.floor(parsed);
}
