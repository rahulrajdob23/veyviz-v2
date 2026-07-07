import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, type PoolClient, type PoolConfig, type QueryResult } from 'pg';

@Injectable()
export class LegalPg implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LegalPg.name);
  private pool: Pool | null = null;

  async onModuleInit() {
    this.pool = new Pool(buildLegalPgConfig());
    await this.pool.query('SELECT 1');
    await runLegalMigrations(this.pool);
    this.logger.log('Legal Postgres connected and migrations applied.');
  }

  async onModuleDestroy() {
    await this.pool?.end();
    this.pool = null;
  }

  async query<T extends Record<string, unknown>>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.requirePool().query<T>(text, [...params]);
  }

  async withTransaction<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.requirePool().connect();
    try {
      await client.query('BEGIN');
      const result = await handler(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private requirePool() {
    if (!this.pool) {
      throw new Error('Legal Postgres pool is not initialized.');
    }
    return this.pool;
  }
}

export function buildLegalPgConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const config: PoolConfig = {
    application_name: 'veyviz-legal',
    max: readPositiveInt(env.LEGAL_DB_POOL_MAX, 10),
    idleTimeoutMillis: readPositiveInt(env.LEGAL_DB_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: readPositiveInt(env.LEGAL_DB_CONNECT_TIMEOUT_MS, 10_000),
    ssl: buildLegalDbSslConfig(env),
  };

  const explicitHost = env.LEGAL_DB_HOST?.trim();
  const connectionString = env.LEGAL_DB_URL?.trim();
  if (connectionString && !explicitHost) {
    config.connectionString = connectionString;
    return config;
  }

  config.host = explicitHost || '127.0.0.1';
  config.port = readPositiveInt(env.LEGAL_DB_PORT, 5432);
  config.database = env.LEGAL_DB_NAME?.trim() || 'veyviz_legal';
  config.user = env.LEGAL_DB_USER?.trim() || 'veyviz_legal_app';
  config.password = env.LEGAL_DB_PASSWORD?.trim();
  return config;
}

export async function runLegalMigrations(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS legal_documents (
      id BIGSERIAL PRIMARY KEY,
      document_type TEXT NOT NULL,
      version TEXT NOT NULL,
      locale TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      document_hash TEXT NOT NULL,
      effective_date TIMESTAMPTZ NOT NULL,
      required_for_product_access BOOLEAN NOT NULL DEFAULT TRUE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(document_type, version, locale)
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS legal_acceptances (
      id BIGSERIAL PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      principal_type TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      email TEXT,
      document_type TEXT NOT NULL,
      document_version TEXT NOT NULL,
      document_hash TEXT NOT NULL,
      accepted_at TIMESTAMPTZ NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      request_id TEXT,
      session_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(
        tenant_id,
        principal_type,
        principal_id,
        document_type,
        document_version,
        document_hash
      )
    );
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS legal_documents_current_idx
      ON legal_documents(locale, active, required_for_product_access, effective_date DESC);
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS legal_acceptances_tenant_accepted_idx
      ON legal_acceptances(tenant_id, accepted_at DESC);
  `);
}

function buildLegalDbSslConfig(env: NodeJS.ProcessEnv) {
  const mode = (env.LEGAL_DB_SSLMODE?.trim().toLowerCase() || 'disable').replace(/_/g, '-');
  if (mode === 'disable' || mode === 'false' || mode === 'off' || mode === '0') {
    return undefined;
  }
  return {
    rejectUnauthorized: mode === 'verify-full' || mode === 'verify-ca',
  };
}

function readPositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}
