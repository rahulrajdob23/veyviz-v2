import {
  computePolicyAuditEntryHash,
  type PolicyAuditChainRow,
  verifyPolicyAuditChain,
  verifyPolicyAuditChainBatch,
} from './policy-audit-chain-integrity';

function syntheticRow(overrides: Partial<PolicyAuditChainRow>): PolicyAuditChainRow {
  const row: PolicyAuditChainRow = {
    tenant_id: 'tenant-a',
    actor_id: 'operator',
    action: 'policy.update',
    decision: 'allow',
    reason: null,
    context_json: { policyId: 'policy-1' },
    write_source: 'policy-audit-service',
    request_id: null,
    source_ip: null,
    user_agent: null,
    prev_hash: null,
    entry_hash: '',
    created_at: '2026-07-12T10:00:00.000Z',
    ...overrides,
  };
  row.entry_hash = computePolicyAuditEntryHash({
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
    prevHash: row.prev_hash ?? '',
    recordedAt: new Date(row.created_at).toISOString(),
  });
  return row;
}

describe('policy audit hash-chain integrity', () => {
  it('detects controlled tampering without returning audit row contents', () => {
    const first = syntheticRow({ actor_id: 'operator-1', created_at: '2026-07-12T10:00:00.000Z' });
    const second = syntheticRow({
      actor_id: 'operator-2',
      created_at: '2026-07-12T10:01:00.000Z',
      prev_hash: first.entry_hash,
    });

    expect(verifyPolicyAuditChain([first, second])).toEqual({
      status: 'valid',
      entriesChecked: 2,
      invalidEntries: 0,
    });

    const tampered = { ...second, action: 'policy.delete' };
    const result = verifyPolicyAuditChain([first, tampered]);

    expect(result).toEqual({ status: 'invalid', entriesChecked: 2, invalidEntries: 1 });
    expect(result).not.toHaveProperty('rows');
    expect(JSON.stringify(result)).not.toContain('policy.delete');
  });

  it('carries chain state safely across bounded verification batches', () => {
    const first = syntheticRow({ created_at: '2026-07-12T10:00:00.000Z' });
    const second = syntheticRow({
      created_at: '2026-07-12T10:01:00.000Z',
      prev_hash: first.entry_hash,
    });

    const firstBatch = verifyPolicyAuditChainBatch([first]);
    const secondBatch = verifyPolicyAuditChainBatch([second], firstBatch.lastEntryHash);

    expect(firstBatch).toMatchObject({ status: 'valid', invalidEntries: 0 });
    expect(secondBatch).toMatchObject({ status: 'valid', invalidEntries: 0 });
  });
});
