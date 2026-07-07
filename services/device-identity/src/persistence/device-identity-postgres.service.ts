import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { Pool, type PoolConfig } from 'pg';
import type { HealthCheckResult } from '@veyviz/contracts';
import { DEVICE_IDENTITY_DB_OWNERSHIP } from '../contracts/device-identity-command-contracts';

export interface DeviceIdentityDbOwnershipProbe {
  probeOwnership(): Promise<HealthCheckResult>;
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

      const probeId = `device-identity-${Date.now()}`;
      await pool.query('begin');
      try {
        await pool.query(`
          create table if not exists device_identity_runtime_ownership_probe (
            probe_id text primary key,
            checked_at timestamptz not null default now()
          )
        `);
        await pool.query(
          'insert into device_identity_runtime_ownership_probe (probe_id) values ($1)',
          [probeId],
        );
        await pool.query(
          'delete from device_identity_runtime_ownership_probe where probe_id = $1',
          [probeId],
        );
        await pool.query('commit');
      } catch (error) {
        await pool.query('rollback');
        throw error;
      }

      return this.result('pass', 'private-db-runtime-read-write-owner-proof', {
        mode: 'runtime-read-write-owner-proof',
        cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
        version: 'app-user-verified',
      });
    } catch {
      return this.result('fail', 'private-db-runtime-read-write-owner-proof-failed', {
        mode: 'runtime-read-write-owner-proof',
        cluster: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
      });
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
