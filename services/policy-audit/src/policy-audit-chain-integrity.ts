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
  created_at: Date | string;
};

export type PolicyAuditChainIntegrity = {
  status: 'valid' | 'invalid';
  entriesChecked: number;
  invalidEntries: number;
};

export type PolicyAuditChainBatchIntegrity = PolicyAuditChainIntegrity & {
  lastEntryHash: string;
};

export function computePolicyAuditEntryHash(fields: PolicyAuditHashFields): string {
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex');
}

export function verifyPolicyAuditChain(
  rows: readonly PolicyAuditChainRow[],
): PolicyAuditChainIntegrity {
  const { lastEntryHash: _lastEntryHash, ...result } = verifyPolicyAuditChainBatch(rows);
  return result;
}

export function verifyPolicyAuditChainBatch(
  rows: readonly PolicyAuditChainRow[],
  initialPrevHash = '',
): PolicyAuditChainBatchIntegrity {
  let expectedPrevHash = initialPrevHash;
  let invalidEntries = 0;

  for (const row of rows) {
    const prevHash = row.prev_hash ?? '';
    const validDecision = row.decision === 'allow' || row.decision === 'deny';
    const recordedAt = normalizeRecordedAt(row.created_at);
    const expectedHash =
      validDecision && recordedAt
        ? computePolicyAuditEntryHash({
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
          })
        : '';

    if (prevHash !== expectedPrevHash || row.entry_hash !== expectedHash) {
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
