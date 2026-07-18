import { existsSync, readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import {
  DeviceIdentityMigrationError,
  migrateDeviceIdentity,
  type JsonRecord,
  type MigrationMode,
  type MigrationRecord,
  type MigrationSource,
  type MigrationTarget,
  type SourceCollection,
  type TargetTable,
} from './device-identity-migration';

class MongoMigrationSource implements MigrationSource {
  constructor(
    private readonly client: MongoClient,
    private readonly database: string,
  ) {}

  async readCollection(name: SourceCollection) {
    return (await this.client
      .db(this.database)
      .collection(name)
      .find({})
      .toArray()) as JsonRecord[];
  }
}

class PostgresMigrationTarget implements MigrationTarget {
  constructor(private readonly pool: Pool) {}

  async upsertBatch(table: TargetTable, records: MigrationRecord[]) {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      for (const record of records) await upsertRecord(client, table, record);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async readTenantTable(tenantId: string, table: TargetTable) {
    const result = await this.pool.query<QueryResultRow>(readbackSql(table), [tenantId]);
    return result.rows.map((row) => ({
      tenantId,
      table,
      values: readbackValues(table, row),
    }));
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mongoUri = readCredentialFile(args.sourceMongoUriFile);
  const postgresUrl = readCredentialFile(args.targetPostgresUrlFile);
  const mongo = new MongoClient(mongoUri, { appName: 'veyviz-device-identity-migration' });
  const postgres = new Pool({
    connectionString: postgresUrl,
    application_name: 'veyviz-device-identity-migration',
    max: 2,
  });
  try {
    await mongo.connect();
    const proof = await migrateDeviceIdentity({
      mode: args.mode,
      source: new MongoMigrationSource(mongo, args.sourceMongoDatabase),
      target: new PostgresMigrationTarget(postgres),
    });
    process.stdout.write(`${JSON.stringify(proof)}\n`);
  } finally {
    await Promise.allSettled([mongo.close(), postgres.end()]);
  }
}

function parseArgs(argv: string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || !value) throw new Error('INVALID_MIGRATION_ARGUMENTS');
    values.set(key, value);
  }
  const mode = values.get('--mode') as MigrationMode | undefined;
  const sourceMongoUriFile = values.get('--source-mongo-uri-file');
  const sourceMongoDatabase = values.get('--source-mongo-database');
  const targetPostgresUrlFile = values.get('--target-postgres-url-file');
  if (
    (mode !== 'dry-run' && mode !== 'apply') ||
    !sourceMongoUriFile ||
    !sourceMongoDatabase ||
    !targetPostgresUrlFile
  ) {
    throw new Error('INVALID_MIGRATION_ARGUMENTS');
  }
  return { mode, sourceMongoUriFile, sourceMongoDatabase, targetPostgresUrlFile };
}

function readCredentialFile(path: string) {
  if (!existsSync(path)) throw new Error('MIGRATION_CREDENTIAL_FILE_MISSING');
  const value = readFileSync(path, 'utf8').trim();
  if (!value) throw new Error('MIGRATION_CREDENTIAL_FILE_EMPTY');
  return value;
}

async function upsertRecord(client: PoolClient, table: TargetTable, record: MigrationRecord) {
  const value = record.values;
  switch (table) {
    case 'device_identity_devices':
      return client.query(
        `insert into device_identity_devices (tenant_id, device_id, document)
         values ($1, $2, $3::jsonb) on conflict (tenant_id, device_id) do update
         set document = excluded.document, updated_at = now()`,
        [record.tenantId, value.deviceId, JSON.stringify(value.document)],
      );
    case 'device_identity_service_clients':
      return client.query(
        `insert into device_identity_service_clients (tenant_id, client_id, document)
         values ($1, $2, $3::jsonb) on conflict (tenant_id, client_id) do update
         set document = excluded.document, updated_at = now()`,
        [record.tenantId, value.clientId, JSON.stringify(value.document)],
      );
    case 'device_identity_device_certificates':
      return client.query(
        `insert into device_identity_device_certificates
         (tenant_id, device_id, serial, document, revoked_at) values ($1, $2, $3, $4::jsonb, $5)
         on conflict (tenant_id, serial) do update set device_id = excluded.device_id,
         document = excluded.document, revoked_at = excluded.revoked_at`,
        [
          record.tenantId,
          value.deviceId,
          value.serial,
          JSON.stringify(value.document),
          value.revokedAt,
        ],
      );
    case 'device_identity_service_client_certificates':
      return client.query(
        `insert into device_identity_service_client_certificates
         (tenant_id, client_id, serial, document, revoked_at) values ($1, $2, $3, $4::jsonb, $5)
         on conflict (tenant_id, serial) do update set client_id = excluded.client_id,
         document = excluded.document, revoked_at = excluded.revoked_at`,
        [
          record.tenantId,
          value.clientId,
          value.serial,
          JSON.stringify(value.document),
          value.revokedAt,
        ],
      );
    case 'device_identity_bootstrap_tokens':
      return client.query(
        `insert into device_identity_bootstrap_tokens
         (tenant_id, subject_kind, subject_id, token_hash, expires_at, used_at)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (tenant_id, subject_kind, subject_id, token_hash) do update
         set expires_at = excluded.expires_at, used_at = excluded.used_at`,
        [
          record.tenantId,
          value.subjectKind,
          value.subjectId,
          value.tokenHash,
          value.expiresAt,
          value.usedAt,
        ],
      );
    case 'device_identity_certificate_authorities':
      return client.query(
        `insert into device_identity_certificate_authorities
         (tenant_id, subject_kind, cert_pem, key_pem, issuer_common_name)
         values ($1, $2, $3, $4, $5) on conflict (tenant_id, subject_kind) do update
         set cert_pem = excluded.cert_pem, key_pem = excluded.key_pem,
         issuer_common_name = excluded.issuer_common_name`,
        [record.tenantId, value.subjectKind, value.certPem, value.keyPem, value.issuerCommonName],
      );
    case 'device_identity_revocations':
      return client.query(
        `insert into device_identity_revocations
         (tenant_id, subject_kind, subject_id, serial, reason, actor_id, revoked_at)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (tenant_id, subject_kind, serial) do update
         set subject_id = excluded.subject_id, reason = excluded.reason,
         actor_id = excluded.actor_id, revoked_at = excluded.revoked_at`,
        [
          record.tenantId,
          value.subjectKind,
          value.subjectId,
          value.serial,
          value.reason,
          value.actorId,
          value.revokedAt,
        ],
      );
    case 'device_identity_integration_subscriptions':
      return client.query(
        `insert into device_identity_integration_subscriptions
         (tenant_id, client_id, domain, enabled, document)
         values ($1, $2, $3, $4, $5::jsonb)
         on conflict (tenant_id, client_id, domain) do update
         set enabled = excluded.enabled, document = excluded.document, updated_at = now()`,
        [
          record.tenantId,
          value.clientId,
          value.domain,
          value.enabled,
          JSON.stringify(value.document),
        ],
      );
  }
}

function readbackSql(table: TargetTable) {
  const columns: Record<TargetTable, string> = {
    device_identity_devices: 'device_id, document',
    device_identity_device_certificates: 'device_id, serial, document, revoked_at',
    device_identity_service_clients: 'client_id, document',
    device_identity_service_client_certificates: 'client_id, serial, document, revoked_at',
    device_identity_bootstrap_tokens: 'subject_kind, subject_id, token_hash, expires_at, used_at',
    device_identity_certificate_authorities: 'subject_kind, cert_pem, key_pem, issuer_common_name',
    device_identity_revocations: 'subject_kind, subject_id, serial, reason, actor_id, revoked_at',
    device_identity_integration_subscriptions: 'client_id, domain, enabled, document',
  };
  return `select ${columns[table]} from ${table} where tenant_id = $1`;
}

function readbackValues(table: TargetTable, row: QueryResultRow): JsonRecord {
  const iso = (value: unknown) => (value ? new Date(value as string | Date).toISOString() : null);
  switch (table) {
    case 'device_identity_devices':
      return { deviceId: row.device_id, document: row.document };
    case 'device_identity_device_certificates':
      return {
        deviceId: row.device_id,
        serial: row.serial,
        document: row.document,
        revokedAt: iso(row.revoked_at),
      };
    case 'device_identity_service_clients':
      return { clientId: row.client_id, document: row.document };
    case 'device_identity_service_client_certificates':
      return {
        clientId: row.client_id,
        serial: row.serial,
        document: row.document,
        revokedAt: iso(row.revoked_at),
      };
    case 'device_identity_bootstrap_tokens':
      return {
        subjectKind: row.subject_kind,
        subjectId: row.subject_id,
        tokenHash: row.token_hash,
        expiresAt: iso(row.expires_at),
        usedAt: iso(row.used_at),
      };
    case 'device_identity_certificate_authorities':
      return {
        subjectKind: row.subject_kind,
        certPem: row.cert_pem,
        keyPem: row.key_pem,
        issuerCommonName: row.issuer_common_name,
      };
    case 'device_identity_revocations':
      return {
        subjectKind: row.subject_kind,
        subjectId: row.subject_id,
        serial: row.serial,
        reason: row.reason,
        actorId: row.actor_id,
        revokedAt: iso(row.revoked_at),
      };
    case 'device_identity_integration_subscriptions':
      return {
        clientId: row.client_id,
        domain: row.domain,
        enabled: row.enabled,
        document: row.document,
      };
  }
}

main().catch((error: unknown) => {
  const code =
    error instanceof DeviceIdentityMigrationError
      ? error.code
      : error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'DEVICE_IDENTITY_MIGRATION_FAILED';
  process.stderr.write(`${JSON.stringify({ status: 'failed', code })}\n`);
  process.exitCode = 1;
});
