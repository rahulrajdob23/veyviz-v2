import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient, type PoolConfig, type QueryResultRow } from 'pg';
import { FORENSICS_DB_MIGRATIONS, type ForensicsMigration } from './forensics-migrations';

const MIGRATION_LOCK_ID = 420041804;
const DEFAULT_DB_HOST = '127.0.0.1';
const DEFAULT_DB_NAME = 'forensics';
const DEFAULT_DB_USER = 'forensics';
const DEFAULT_DB_PORT = 5432;
const DEFAULT_POOL_MAX = 10;
const DEFAULT_POOL_IDLE_MS = 30_000;
const DEFAULT_SSLMODE = process.env.NODE_ENV === 'test' ? 'disable' : 'verify-full';

@Injectable()
export class ForensicsDbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ForensicsDbService.name);
  private pool: Pool | null = null;

  async onModuleInit() {
    const pool = new Pool(this.buildPoolConfig());
    this.pool = pool;
    await pool.query('SELECT 1');
    if (shouldRunForensicsMigrations()) {
      await this.runMigrations();
      this.logger.log('Forensics PostgreSQL connected and migrations are current.');
      return;
    }
    this.logger.log('Forensics PostgreSQL connected; startup migrations are disabled.');
  }

  async onModuleDestroy() {
    await this.pool?.end();
    this.pool = null;
  }

  async query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
    return this.requirePool().query<T>(text, values);
  }

  async withClient<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.requirePool().connect();
    try {
      return await handler(client);
    } finally {
      client.release();
    }
  }

  async transaction<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        const result = await handler(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          this.logger.warn(
            `Forensics DB rollback failed: ${
              rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
            }`,
          );
        }
        throw error;
      }
    });
  }

  private requirePool(): Pool {
    if (!this.pool) {
      throw new Error('Forensics PostgreSQL pool is not initialized.');
    }
    return this.pool;
  }

  private buildPoolConfig(): PoolConfig {
    const host = process.env.FORENSICS_DB_HOST?.trim() || DEFAULT_DB_HOST;
    const port = readPositiveInt(process.env.FORENSICS_DB_PORT, DEFAULT_DB_PORT);
    const database = process.env.FORENSICS_DB_NAME?.trim() || DEFAULT_DB_NAME;
    const user = process.env.FORENSICS_DB_USER?.trim() || DEFAULT_DB_USER;
    const password =
      process.env.FORENSICS_DB_PASSWORD?.trim() ||
      readSecretFile(process.env.FORENSICS_DB_PASSWORD_FILE) ||
      (process.env.NODE_ENV === 'test' ? 'forensics' : '');

    if (!password) {
      throw new Error('FORENSICS_DB_PASSWORD is required.');
    }

    return {
      host,
      port,
      database,
      user,
      password,
      max: readPositiveInt(process.env.FORENSICS_DB_POOL_MAX, DEFAULT_POOL_MAX),
      idleTimeoutMillis: readPositiveInt(
        process.env.FORENSICS_DB_POOL_IDLE_MS,
        DEFAULT_POOL_IDLE_MS,
      ),
      application_name: 'veyviz-forensics-service',
      ssl: buildSslConfig(host),
    };
  }

  private async runMigrations() {
    await this.withClient(async (client) => {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
      try {
        await client.query('BEGIN');
        await client.query(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        const applied = await client.query<{ version: string }>(
          'SELECT version FROM schema_migrations',
        );
        const appliedVersions = new Set(applied.rows.map((row) => row.version));

        for (const migration of FORENSICS_DB_MIGRATIONS) {
          if (appliedVersions.has(migration.id)) {
            continue;
          }
          await this.applyMigration(client, migration);
        }

        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
      }
    });
  }

  private async applyMigration(client: PoolClient, migration: ForensicsMigration) {
    for (const statement of migration.statements) {
      await client.query(statement);
    }
    await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [migration.id]);
  }
}

function readSecretFile(path: string | undefined): string {
  const trimmedPath = path?.trim();
  if (!trimmedPath || !existsSync(trimmedPath)) {
    return '';
  }
  return readFileSync(trimmedPath, 'utf8').trim();
}

function buildSslConfig(host: string): PoolConfig['ssl'] {
  const sslMode = (process.env.FORENSICS_DB_SSLMODE?.trim() || DEFAULT_SSLMODE).toLowerCase();
  if (['disable', 'false', '0', 'off'].includes(sslMode)) {
    return undefined;
  }
  if (sslMode === 'require') {
    return { rejectUnauthorized: false };
  }

  const caPath = process.env.FORENSICS_DB_CA_CERT?.trim();
  if (!caPath) {
    throw new Error('FORENSICS_DB_CA_CERT is required when SSL verification is enabled.');
  }
  if (!existsSync(caPath)) {
    throw new Error(`FORENSICS_DB_CA_CERT does not exist: ${caPath}`);
  }

  return {
    ca: readFileSync(caPath, 'utf8'),
    rejectUnauthorized: true,
    servername: host,
  };
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.floor(parsed);
}

export function shouldRunForensicsMigrations(
  value = process.env.FORENSICS_RUN_MIGRATIONS,
): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}
