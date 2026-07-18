import { createHash } from 'node:crypto';

export const SOURCE_COLLECTIONS = [
  'devices',
  'device_certificates',
  'device_bootstrap_tokens',
  'device_certificate_authorities',
  'service_client_registry',
  'service_clients',
  'service_client_certificates',
  'service_client_bootstrap_tokens',
  'service_client_certificate_authorities',
  'certificate_revocations',
  'integration_subscriptions',
] as const;

export const TARGET_TABLES = [
  'device_identity_devices',
  'device_identity_device_certificates',
  'device_identity_service_clients',
  'device_identity_service_client_certificates',
  'device_identity_bootstrap_tokens',
  'device_identity_certificate_authorities',
  'device_identity_revocations',
  'device_identity_integration_subscriptions',
] as const;

export type SourceCollection = (typeof SOURCE_COLLECTIONS)[number];
export type TargetTable = (typeof TARGET_TABLES)[number];
export type MigrationMode = 'dry-run' | 'apply';
export type JsonRecord = Record<string, unknown>;

export interface MigrationRecord {
  tenantId: string;
  table: TargetTable;
  values: JsonRecord;
}

export interface MigrationSource {
  readCollection(name: SourceCollection): Promise<JsonRecord[]>;
}

export interface MigrationTarget {
  upsertBatch(table: TargetTable, records: MigrationRecord[]): Promise<void>;
  readTenantTable(tenantId: string, table: TargetTable): Promise<MigrationRecord[]>;
}

export interface MigrationProofRow {
  tenantDigest: string;
  table: TargetTable;
  sourceCount: number;
  targetCount: number | null;
  sourceDigest: string;
  targetDigest: string | null;
  verified: boolean;
}

export interface MigrationProof {
  version: 1;
  mode: MigrationMode;
  status: 'dry_run_ready' | 'applied_and_verified';
  sourceCollections: number;
  tenants: number;
  records: number;
  rejectedTenantless: 0;
  rejectedMalformed: 0;
  proof: MigrationProofRow[];
}

export class DeviceIdentityMigrationError extends Error {
  constructor(
    public readonly code: 'TENANTLESS_SOURCE_ROWS' | 'MALFORMED_SOURCE_ROWS' | 'READBACK_MISMATCH',
    message: string,
  ) {
    super(message);
    this.name = 'DeviceIdentityMigrationError';
  }
}

export async function migrateDeviceIdentity(input: {
  mode: MigrationMode;
  source: MigrationSource;
  target: MigrationTarget;
}): Promise<MigrationProof> {
  const collections = new Map<SourceCollection, JsonRecord[]>();
  await Promise.all(
    SOURCE_COLLECTIONS.map(async (name) => {
      collections.set(name, await input.source.readCollection(name));
    }),
  );

  const normalized = normalizeSource(collections);
  if (normalized.tenantless > 0) {
    throw new DeviceIdentityMigrationError(
      'TENANTLESS_SOURCE_ROWS',
      `Migration rejected ${normalized.tenantless} tenantless source row(s).`,
    );
  }
  if (normalized.malformed > 0) {
    throw new DeviceIdentityMigrationError(
      'MALFORMED_SOURCE_ROWS',
      `Migration rejected ${normalized.malformed} malformed source row(s).`,
    );
  }

  const grouped = groupRecords(normalized.records);
  const proof: MigrationProofRow[] = [];

  for (const group of grouped) {
    const sourceDigest = aggregateDigest(group.records);
    if (input.mode === 'dry-run') {
      proof.push({
        tenantDigest: tenantDigest(group.tenantId),
        table: group.table,
        sourceCount: group.records.length,
        targetCount: null,
        sourceDigest,
        targetDigest: null,
        verified: false,
      });
      continue;
    }

    await input.target.upsertBatch(group.table, group.records);
    const targetRecords = await input.target.readTenantTable(group.tenantId, group.table);
    const targetDigest = aggregateDigest(targetRecords);
    const verified = targetRecords.length === group.records.length && targetDigest === sourceDigest;
    proof.push({
      tenantDigest: tenantDigest(group.tenantId),
      table: group.table,
      sourceCount: group.records.length,
      targetCount: targetRecords.length,
      sourceDigest,
      targetDigest,
      verified,
    });
    if (!verified) {
      throw new DeviceIdentityMigrationError(
        'READBACK_MISMATCH',
        `Readback verification failed for ${group.table}.`,
      );
    }
  }

  return {
    version: 1,
    mode: input.mode,
    status: input.mode === 'apply' ? 'applied_and_verified' : 'dry_run_ready',
    sourceCollections: SOURCE_COLLECTIONS.length,
    tenants: new Set(normalized.records.map((record) => record.tenantId)).size,
    records: normalized.records.length,
    rejectedTenantless: 0,
    rejectedMalformed: 0,
    proof,
  };
}

function normalizeSource(collections: Map<SourceCollection, JsonRecord[]>) {
  const records: MigrationRecord[] = [];
  let tenantless = 0;
  let malformed = 0;

  const accept = (
    row: JsonRecord,
    table: TargetTable,
    required: string[],
    values: (document: JsonRecord) => JsonRecord,
  ) => {
    const tenantId = stringValue(row.tenantId);
    if (!tenantId) {
      tenantless += 1;
      return;
    }
    if (required.some((field) => !stringValue(row[field]))) {
      malformed += 1;
      return;
    }
    records.push({ tenantId, table, values: values(normalizeDocument(row)) });
  };

  for (const row of rows(collections, 'devices')) {
    accept(row, 'device_identity_devices', ['deviceId'], (document) => ({
      deviceId: document.deviceId,
      document,
    }));
  }

  for (const row of rows(collections, 'device_certificates')) {
    accept(row, 'device_identity_device_certificates', ['deviceId', 'serial'], (document) => ({
      deviceId: document.deviceId,
      serial: document.serial,
      document,
      revokedAt: dateValue(document.revokedAt),
    }));
  }

  for (const row of rows(collections, 'service_client_certificates')) {
    accept(
      row,
      'device_identity_service_client_certificates',
      ['clientId', 'serial'],
      (document) => ({
        clientId: document.clientId,
        serial: document.serial,
        document,
        revokedAt: dateValue(document.revokedAt),
      }),
    );
  }

  const serviceClients = mergeServiceClients(
    rows(collections, 'service_client_registry'),
    rows(collections, 'service_clients'),
  );
  tenantless += serviceClients.tenantless;
  malformed += serviceClients.malformed;
  records.push(...serviceClients.records);

  const bootstrapSources: Array<{
    name: 'device_bootstrap_tokens' | 'service_client_bootstrap_tokens';
    kind: 'device' | 'service_client';
    subjectField: 'deviceId' | 'clientId';
  }> = [
    { name: 'device_bootstrap_tokens', kind: 'device', subjectField: 'deviceId' },
    {
      name: 'service_client_bootstrap_tokens',
      kind: 'service_client',
      subjectField: 'clientId',
    },
  ];
  for (const source of bootstrapSources) {
    for (const row of rows(collections, source.name)) {
      accept(
        row,
        'device_identity_bootstrap_tokens',
        [source.subjectField, 'tokenHash'],
        (doc) => ({
          subjectKind: source.kind,
          subjectId: doc[source.subjectField],
          tokenHash: doc.tokenHash,
          expiresAt: dateValue(doc.expiresAt),
          usedAt: dateValue(doc.consumedAt) ?? dateValue(doc.invalidatedAt),
        }),
      );
    }
  }

  const authoritySources: Array<{
    name: 'device_certificate_authorities' | 'service_client_certificate_authorities';
    kind: 'device' | 'service_client';
  }> = [
    { name: 'device_certificate_authorities', kind: 'device' },
    { name: 'service_client_certificate_authorities', kind: 'service_client' },
  ];
  for (const source of authoritySources) {
    for (const row of rows(collections, source.name)) {
      accept(row, 'device_identity_certificate_authorities', ['certPem', 'keyPem'], (doc) => ({
        subjectKind: source.kind,
        certPem: doc.certPem,
        keyPem: doc.keyPem,
        issuerCommonName: stringValue(doc.issuerCommonName) || 'Veyviz Identity CA',
      }));
    }
  }

  const certificateSubjects = buildCertificateSubjectIndex(records);
  for (const row of rows(collections, 'certificate_revocations')) {
    const tenantId = stringValue(row.tenantId);
    if (!tenantId) {
      tenantless += 1;
      continue;
    }
    const serial = stringValue(row.serial);
    const subject = serial ? certificateSubjects.get(`${tenantId}\u0000${serial}`) : undefined;
    if (!serial || !subject || subject.ambiguous) {
      malformed += 1;
      continue;
    }
    const doc = normalizeDocument(row);
    records.push({
      tenantId,
      table: 'device_identity_revocations',
      values: {
        subjectKind: subject.kind,
        subjectId: subject.id,
        serial,
        reason: stringValue(doc.reason) || 'legacy_revocation',
        actorId: stringValue(doc.revokedBy) || 'topology-migration',
        revokedAt: dateValue(doc.revokedAt),
      },
    });
  }

  for (const row of rows(collections, 'integration_subscriptions')) {
    accept(row, 'device_identity_integration_subscriptions', ['clientId', 'domain'], (document) => ({
      clientId: document.clientId,
      domain: document.domain,
      enabled: typeof document.enabled === 'boolean' ? document.enabled : true,
      document,
    }));
  }

  return { records: dedupe(records), tenantless, malformed };
}

function mergeServiceClients(registry: JsonRecord[], clients: JsonRecord[]) {
  const chosen = new Map<string, { row: JsonRecord; priority: number; updatedAt: number }>();
  let tenantless = 0;
  let malformed = 0;
  for (const [priority, source] of [registry, clients].entries()) {
    for (const row of source) {
      const tenantId = stringValue(row.tenantId);
      const clientId = stringValue(row.clientId);
      if (!tenantId) {
        tenantless += 1;
        continue;
      }
      if (!clientId) {
        malformed += 1;
        continue;
      }
      const key = `${tenantId}\u0000${clientId}`;
      const updatedAt = Date.parse(String(row.updatedAt ?? row.createdAt ?? 0)) || 0;
      const current = chosen.get(key);
      if (
        !current ||
        updatedAt > current.updatedAt ||
        (updatedAt === current.updatedAt && priority > current.priority)
      ) {
        chosen.set(key, { row, priority, updatedAt });
      }
    }
  }
  return {
    tenantless,
    malformed,
    records: [...chosen.values()].map(({ row }) => {
      const document = normalizeDocument(row);
      return {
        tenantId: String(document.tenantId),
        table: 'device_identity_service_clients' as const,
        values: { clientId: document.clientId, document },
      };
    }),
  };
}

function buildCertificateSubjectIndex(records: MigrationRecord[]) {
  const index = new Map<
    string,
    { kind: 'device' | 'service_client'; id: string; ambiguous?: boolean }
  >();
  for (const record of records) {
    if (
      record.table !== 'device_identity_device_certificates' &&
      record.table !== 'device_identity_service_client_certificates'
    ) {
      continue;
    }
    const serial = stringValue(record.values.serial);
    const kind =
      record.table === 'device_identity_device_certificates' ? 'device' : 'service_client';
    const id = stringValue(kind === 'device' ? record.values.deviceId : record.values.clientId);
    if (!serial || !id) continue;
    const key = `${record.tenantId}\u0000${serial}`;
    const current = index.get(key);
    index.set(
      key,
      current && (current.kind !== kind || current.id !== id)
        ? { ...current, ambiguous: true }
        : { kind, id },
    );
  }
  return index;
}

function dedupe(records: MigrationRecord[]) {
  const output = new Map<string, MigrationRecord>();
  for (const record of records) {
    output.set(recordKey(record), record);
  }
  return [...output.values()];
}

function recordKey(record: MigrationRecord) {
  const values = record.values;
  const identity =
    record.table === 'device_identity_devices'
      ? values.deviceId
      : record.table === 'device_identity_service_clients'
        ? values.clientId
        : record.table === 'device_identity_integration_subscriptions'
          ? `${values.clientId}\u0000${values.domain}`
        : record.table === 'device_identity_device_certificates' ||
            record.table === 'device_identity_service_client_certificates' ||
            record.table === 'device_identity_revocations'
          ? values.serial
          : record.table === 'device_identity_bootstrap_tokens'
            ? `${values.subjectKind}\u0000${values.subjectId}\u0000${values.tokenHash}`
            : values.subjectKind;
  return `${record.tenantId}\u0000${record.table}\u0000${String(identity)}`;
}

function groupRecords(records: MigrationRecord[]) {
  const grouped = new Map<
    string,
    { tenantId: string; table: TargetTable; records: MigrationRecord[] }
  >();
  for (const record of records) {
    const key = `${record.tenantId}\u0000${record.table}`;
    const group = grouped.get(key) ?? {
      tenantId: record.tenantId,
      table: record.table,
      records: [],
    };
    group.records.push(record);
    grouped.set(key, group);
  }
  return [...grouped.values()].sort((a, b) =>
    `${a.tenantId}\u0000${a.table}`.localeCompare(`${b.tenantId}\u0000${b.table}`),
  );
}

export function aggregateDigest(records: MigrationRecord[]) {
  const documents = records.map((record) => stableStringify(record)).sort();
  return createHash('sha256').update(documents.join('\n')).digest('hex');
}

function tenantDigest(tenantId: string) {
  return createHash('sha256').update(`tenant:${tenantId}`).digest('hex').slice(0, 20);
}

function rows(collections: Map<SourceCollection, JsonRecord[]>, name: SourceCollection) {
  return collections.get(name) ?? [];
}

function normalizeDocument(value: JsonRecord): JsonRecord;
function normalizeDocument(value: unknown): unknown;
function normalizeDocument(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeDocument);
  if (typeof value === 'object') {
    const candidate = value as Record<string, unknown> & { toHexString?: () => string };
    if (typeof candidate.toHexString === 'function') return candidate.toHexString();
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(candidate).sort()) {
      if (key === '_id' || key === '__v') continue;
      output[key] = normalizeDocument(candidate[key]);
    }
    return output;
  }
  return value;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify((value as JsonRecord)[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function dateValue(value: unknown) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
