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
  row.entry_hash = computePolicyAuditEntryHash(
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
      prevHash: row.prev_hash ?? '',
      recordedAt: new Date(row.created_at).toISOString(),
    },
    row.entry_hash_version === 2 ? 2 : 1,
  );
  return row;
}

describe('policy audit hash-chain integrity', () => {
  it('canonicalizes nested JSON objects while preserving arrays and JSON values', () => {
    const first = syntheticRow({
      entry_hash_version: 2,
      context_json: {
        z: { zz: true, a: null },
        a: [{ z: 3, a: 1 }, undefined],
        omitted: undefined,
      },
    });
    const reordered = {
      ...first,
      context_json: { a: [{ a: 1, z: 3 }, null], z: { a: null, zz: true } },
    };
    expect(verifyPolicyAuditChain([reordered]).status).toBe('valid');
    expect(
      verifyPolicyAuditChain([
        { ...reordered, context_json: { ...reordered.context_json, a: [null, { a: 1, z: 3 }] } },
      ]).status,
    ).toBe('invalid');
  });

  it('verifies declared versions and links to stored hashes without repairing legacy mismatches', () => {
    const legacy = syntheticRow({ context_json: { zz: 1, a: 2 } });
    const second = syntheticRow({ entry_hash_version: 2, prev_hash: legacy.entry_hash });
    expect(verifyPolicyAuditChain([legacy, second]).status).toBe('valid');
    const reorderedLegacy = { ...legacy, context_json: { a: 2, zz: 1 } };
    expect(verifyPolicyAuditChain([reorderedLegacy, second])).toEqual({
      status: 'invalid',
      entriesChecked: 2,
      invalidEntries: 1,
    });
    expect(
      verifyPolicyAuditChainBatch([{ ...second, entry_hash_version: 1 }], legacy.entry_hash).status,
    ).toBe('invalid');
    expect(
      verifyPolicyAuditChainBatch([{ ...second, entry_hash_version: 9 }], legacy.entry_hash).status,
    ).toBe('invalid');
    expect(
      verifyPolicyAuditChainBatch([{ ...second, prev_hash: 'different' }], legacy.entry_hash)
        .status,
    ).toBe('invalid');
  });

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
