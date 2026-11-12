import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient, type PoolConfig, type QueryResultRow } from 'pg';
import type { HealthCheckResult } from '@veyviz/contracts';
import { DEVICE_IDENTITY_DB_OWNERSHIP } from '../contracts/device-identity-command-contracts';

export interface DeviceIdentityDbOwnershipProbe {
  probeOwnership(): Promise<HealthCheckResult>;
  probeAuthoritySchema?(): Promise<HealthCheckResult>;
  probeRuntimeProjectionOutbox?(): Promise<HealthCheckResult>;
}

@Injectable()
export class DeviceIdentityPostgresService
  implements DeviceIdentityDbOwnershipProbe, OnModuleDestroy
{
  private pool?: Pool;

  async onModuleDestroy() {
    await this.pool?.end();
  }

  async probeOwnership(): Promise<HealthCheckResult> {
    if (!this.hasDbConfig()) {
      return this.result('fail', 'private-db-runtime-config-missing', {
        mode: 'runtime-read-write-owner-proof',
      });
    }

    try {
      const pool = this.getPool();
      const identity = await pool.query<{ database_name: string; user_name: string }>(
        'select current_database() as database_name, current_user as user_name',
      );
      const row = identity.rows[0];
      if (row?.database_name !== DEVICE_IDENTITY_DB_OWNERSHIP.dbName) {
        return this.result('fail', 'private-db-target-mismatch', {
          mode: 'runtime-read-write-owner-proof',
          cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
          version: 'database-name-mismatch',
        });
      }
      if (row?.user_name !== DEVICE_IDENTITY_DB_OWNERSHIP.appUser) {
        return this.result('fail', 'private-db-app-user-mismatch', {
          mode: 'runtime-read-write-owner-proof',
          cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
          version: 'app-user-mismatch',
        });
      }

      await pool.query('select 1 as ready');

      return this.result('pass', 'private-db-runtime-identity-read-proof', {
        mode: 'runtime-read-only-identity-proof',
        cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
        version: 'app-user-verified',
      });
    } catch {
      return this.result('fail', 'private-db-runtime-identity-read-proof-failed', {
        mode: 'runtime-read-only-identity-proof',
        cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
      });
    }
  }

  async probeAuthoritySchema(): Promise<HealthCheckResult> {
    if (!this.hasDbConfig()) {
      return this.result('fail', 'device-identity-authority-schema-config-missing', {
        mode: 'runtime-read-only-schema-proof',
      });
    }
    try {
      const required = [
        'device_identity_devices',
        'device_identity_runtime_projection_outbox',
        'device_identity_device_certificates',
        'device_identity_service_clients',
        'device_identity_service_client_certificates',
        'device_identity_bootstrap_tokens',
        'device_identity_certificate_authorities',
        'device_identity_revocations',
        'device_identity_integration_subscriptions',
        'device_identity_tenant_cutoffs',
        'device_identity_ai_assignment_audit',
        'device_identity_measurement_work_members',
        'device_identity_measurement_work_commands',
        'device_identity_measurement_work',
        'device_identity_measurement_plan_control',
        'device_identity_observation_grant_guards',
        'device_identity_observation_grant_cohorts',
        'device_identity_observation_grant_commands',
        'device_identity_measurement_plan_commands',
      ];
      const result = await this.getPool().query<{ table_name: string }>(
        `select table_name from information_schema.tables
         where table_schema = current_schema() and table_name = any($1::text[])`,
        [required],
      );
      const present = new Set(result.rows.map((row) => row.table_name));
      const missing = required.filter((table) => !present.has(table));
      return this.result(
        missing.length ? 'fail' : 'pass',
        missing.length
          ? 'device-identity-authority-schema-incomplete'
          : 'device-identity-authority-schema-ready',
        {
          mode: 'runtime-read-only-schema-proof',
          cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
          version: missing.length ? `missing-count-${missing.length}` : 'migration-001',
        },
      );
    } catch {
      return this.result('fail', 'device-identity-authority-schema-proof-failed', {
        mode: 'runtime-read-only-schema-proof',
        cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
      });
    }
  }

  async probeRuntimeProjectionOutbox(): Promise<HealthCheckResult> {
    if (!this.hasDbConfig()) {
      return this.outboxResult('fail', 'device-identity-runtime-projection-config-missing', {
        mode: 'runtime-read-only-outbox-proof',
      });
    }
    try {
      const result = await this.getPool().query<{
        pending_count: string;
        max_attempts: string;
        oldest_pending_seconds: string;
      }>(
        `select
           count(*) filter (where status = 'pending')::text as pending_count,
           coalesce(max(attempts) filter (where status = 'pending'), 0)::text as max_attempts,
           coalesce(extract(epoch from (now() - min(created_at) filter (where status = 'pending'))), 0)::bigint::text
             as oldest_pending_seconds
         from device_identity_runtime_projection_outbox`,
      );
      const row = result.rows[0];
      const pendingCount = Number(row?.pending_count ?? 0);
      const oldestPendingSeconds = Number(row?.oldest_pending_seconds ?? 0);
      const staleAfterSeconds = readPositiveInt(
        process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_STALE_AFTER_SECONDS,
        60,
      );
      const stale = pendingCount > 0 && oldestPendingSeconds > staleAfterSeconds;
      return this.outboxResult(
        stale ? 'fail' : pendingCount > 0 ? 'warn' : 'pass',
        stale
          ? 'device-identity-runtime-projection-stale'
          : pendingCount > 0
            ? 'device-identity-runtime-projection-pending'
            : 'device-identity-runtime-projection-current',
        {
          mode: 'runtime-read-only-outbox-proof',
          pendingCount: String(pendingCount),
          maxAttempts: String(Number(row?.max_attempts ?? 0)),
          oldestPendingSeconds: String(oldestPendingSeconds),
          staleAfterSeconds: String(staleAfterSeconds),
        },
      );
    } catch {
      return this.outboxResult('fail', 'device-identity-runtime-projection-proof-failed', {
        mode: 'runtime-read-only-outbox-proof',
      });
    }
  }

  query<TRow extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []) {
    return this.getPool().query<TRow>(text, values);
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.getPool().connect();
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  private getPool() {
    this.pool ??= new Pool(this.resolvePoolConfig());
    return this.pool;
  }

  private hasDbConfig() {
    return Boolean(
      readOptionalEnv('DEVICE_IDENTITY_DB_URL') ||
        readSecretFile(process.env.DEVICE_IDENTITY_DB_URL_FILE) ||
        (readOptionalEnv('DEVICE_IDENTITY_DB_HOST') &&
          readOptionalEnv('DEVICE_IDENTITY_DB_NAME') &&
          readOptionalEnv('DEVICE_IDENTITY_DB_USER')),
    );
  }

  private resolvePoolConfig(): PoolConfig {
    const connectionString =
      readOptionalEnv('DEVICE_IDENTITY_DB_URL') ||
      readSecretFile(process.env.DEVICE_IDENTITY_DB_URL_FILE);
    if (connectionString) {
      return {
        application_name: 'veyviz-device-identity',
        connectionString,
        connectionTimeoutMillis: readPositiveInt(
          process.env.DEVICE_IDENTITY_DB_CONNECT_TIMEOUT_MS,
          5000,
        ),
        idleTimeoutMillis: readPositiveInt(process.env.DEVICE_IDENTITY_DB_IDLE_TIMEOUT_MS, 30000),
        max: readPositiveInt(process.env.DEVICE_IDENTITY_DB_POOL_MAX, 5),
        ssl: buildSslConfig(process.env.DEVICE_IDENTITY_DB_SSLMODE),
      };
    }

    return {
      application_name: 'veyviz-device-identity',
      host: readOptionalEnv('DEVICE_IDENTITY_DB_HOST'),
      port: readPositiveInt(process.env.DEVICE_IDENTITY_DB_PORT, 5432),
      database: readOptionalEnv('DEVICE_IDENTITY_DB_NAME') || DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
      user: readOptionalEnv('DEVICE_IDENTITY_DB_USER') || DEVICE_IDENTITY_DB_OWNERSHIP.appUser,
      password:
        readOptionalEnv('DEVICE_IDENTITY_DB_PASSWORD') ||
        readSecretFile(process.env.DEVICE_IDENTITY_DB_PASSWORD_FILE),
      connectionTimeoutMillis: readPositiveInt(
        process.env.DEVICE_IDENTITY_DB_CONNECT_TIMEOUT_MS,
        5000,
      ),
      idleTimeoutMillis: readPositiveInt(process.env.DEVICE_IDENTITY_DB_IDLE_TIMEOUT_MS, 30000),
      max: readPositiveInt(process.env.DEVICE_IDENTITY_DB_POOL_MAX, 5),
      ssl: buildSslConfig(process.env.DEVICE_IDENTITY_DB_SSLMODE),
    };
  }

  private result(
    status: HealthCheckResult['status'],
    reasonCode: string,
    metadata: Record<string, string>,
  ): HealthCheckResult {
    return {
      name: 'device-identity.private-db-runtime',
      status,
      criticality: 'required',
      reasonCode,
      metadata: {
        dependency: 'device-identity-private-db',
        provider: 'postgresql',
        ...metadata,
      },
    };
  }

  private outboxResult(
    status: HealthCheckResult['status'],
    reasonCode: string,
    metadata: Record<string, string>,
  ): HealthCheckResult {
    return {
      ...this.result(status, reasonCode, metadata),
      name: 'device-identity.runtime-projection-outbox',
    };
  }
}

function readSecretFile(filePath: string | undefined) {
  const resolved = filePath?.trim();
  if (!resolved || !existsSync(resolved)) return undefined;
  return readFileSync(resolved, 'utf8').trim() || undefined;
}

function readOptionalEnv(name: string) {
  return process.env[name]?.trim() || undefined;
}

function readPositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function buildSslConfig(value: string | undefined) {
  const mode = (value?.trim().toLowerCase() || 'disable').replace(/_/g, '-');
  if (mode === 'disable' || mode === 'false' || mode === 'off' || mode === '0') {
    return undefined;
  }
  return {
    rejectUnauthorized: mode === 'verify-full' || mode === 'verify-ca',
  };
}
