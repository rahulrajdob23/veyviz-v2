import { createHash } from 'crypto';

export type PolicyAuditHashFields = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason: string;
  context: Record<string, unknown>;
  writeSource: string;
  requestId: string;
  sourceIp: string;
  userAgent: string;
  prevHash: string;
  recordedAt: string;
};

export type PolicyAuditChainRow = {
  tenant_id: string;
  actor_id: string;
  action: string;
  decision: string;
  reason: string | null;
  context_json: Record<string, unknown> | null;
  write_source: string;
  request_id: string | null;
  source_ip: string | null;
  user_agent: string | null;
  prev_hash: string | null;
  entry_hash: string;
  entry_hash_version?: number;
  created_at: Date | string;
  expired?: false;
};

export type PolicyAuditVerificationRow =
  | PolicyAuditChainRow
  | (Pick<PolicyAuditChainRow, 'prev_hash' | 'entry_hash' | 'created_at'> & { expired: true });

export type PolicyAuditChainIntegrity = {
  status: 'valid' | 'invalid';
  entriesChecked: number;
  invalidEntries: number;
};

export type PolicyAuditChainBatchIntegrity = PolicyAuditChainIntegrity & {
  lastEntryHash: string;
};

export function computePolicyAuditEntryHash(
  fields: PolicyAuditHashFields,
  version: 1 | 2 = 1,
): string {
  // Preserve v1 bytes; JSON normalization matches the values persisted in jsonb.
  const payload =
    version === 1
      ? JSON.stringify(fields)
      : canonicalJson(JSON.parse(JSON.stringify({ entryHashVersion: version, ...fields })));
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function verifyPolicyAuditChain(
  rows: readonly PolicyAuditChainRow[],
): PolicyAuditChainIntegrity {
  const { lastEntryHash: _lastEntryHash, ...result } = verifyPolicyAuditChainBatch(rows);
  return result;
}

export function verifyPolicyAuditChainBatch(
  rows: readonly PolicyAuditVerificationRow[],
  initialPrevHash = '',
): PolicyAuditChainBatchIntegrity {
  let expectedPrevHash = initialPrevHash;
  let invalidEntries = 0;

  for (const row of rows) {
    const prevHash = row.prev_hash ?? '';
    if (row.expired) {
      if (prevHash !== expectedPrevHash || !/^[a-f0-9]{64}$/.test(row.entry_hash)) {
        invalidEntries += 1;
      }
      expectedPrevHash = row.entry_hash;
      continue;
    }
    const validDecision = row.decision === 'allow' || row.decision === 'deny';
    const version = row.entry_hash_version ?? 1;
    const validVersion = version === 1 || version === 2;
    const recordedAt = normalizeRecordedAt(row.created_at);
    const expectedHash =
      validVersion && validDecision && recordedAt
        ? computePolicyAuditEntryHash(
            {
              tenantId: row.tenant_id,
              actorId: row.actor_id,
              action: row.action,
              decision: row.decision as 'allow' | 'deny',
              reason: row.reason ?? '',
              context: row.context_json ?? {},
              writeSource: row.write_source,
              requestId: row.request_id ?? '',
              sourceIp: row.source_ip ?? '',
              userAgent: row.user_agent ?? '',
              prevHash,
              recordedAt,
            },
            version,
          )
        : '';

    if (!validVersion || prevHash !== expectedPrevHash || row.entry_hash !== expectedHash) {
      invalidEntries += 1;
    }
    expectedPrevHash = row.entry_hash;
  }

  return {
    status: invalidEntries === 0 ? 'valid' : 'invalid',
    entriesChecked: rows.length,
    invalidEntries,
    lastEntryHash: expectedPrevHash,
  };
}

function normalizeRecordedAt(value: Date | string): string | undefined {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
