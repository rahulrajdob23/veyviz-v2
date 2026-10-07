import { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

function makeClient() {
  return {
    query: jest.fn(),
    release: jest.fn(),
  };
}

function attachPool(service: PolicyAuditRuntimeService, client: ReturnType<typeof makeClient>) {
  Reflect.set(service, 'pool', {
    connect: jest.fn().mockResolvedValue(client),
    query: client.query,
  });
}

describe('PolicyAuditRuntimeService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T15:30:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('serializes audit hash-chain writes with a tenant advisory transaction lock', async () => {
    const service = new PolicyAuditRuntimeService();
    const client = makeClient();
    attachPool(service, client);
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ entry_hash: 'a'.repeat(64), created_at: new Date('2026-07-05T15:29:59.999Z') }],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      service.record({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'policy.update',
        decision: 'allow',
      }),
    ).resolves.toEqual({ ok: true });

    expect(client.query.mock.calls.map(([query]) => query)).toEqual([
      'begin',
      'select pg_advisory_xact_lock(927314, hashtext($1))',
      'select entry_hash, created_at from policy_audit_entries where tenant_id = $1 order by created_at desc, id desc limit 1',
      expect.stringContaining('insert into policy_audit_entries'),
      'commit',
    ]);
    expect(client.query.mock.calls[1][1]).toEqual(['tenant-a']);
    expect(client.query.mock.calls[3][1][10]).toBe('a'.repeat(64));
    expect(client.query.mock.calls[3][1][14]).toBe(2);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and releases the client when an audit write fails', async () => {
    const service = new PolicyAuditRuntimeService();
    const client = makeClient();
    attachPool(service, client);
    const failure = new Error('insert failed');
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      service.record({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'policy.update',
        decision: 'deny',
      }),
    ).rejects.toThrow('insert failed');

    expect(client.query.mock.calls.map(([query]) => query)).toEqual([
      'begin',
      'select pg_advisory_xact_lock(927314, hashtext($1))',
      'select entry_hash, created_at from policy_audit_entries where tenant_id = $1 order by created_at desc, id desc limit 1',
      expect.stringContaining('insert into policy_audit_entries'),
      'rollback',
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('queries one tenant in chain order and returns only aggregate integrity status', async () => {
    const service = new PolicyAuditRuntimeService();
    const client = makeClient();
    attachPool(service, client);
    client.query.mockResolvedValueOnce({ rows: [] });

    await expect(service.verifyChain({ tenantId: ' tenant-a ' })).resolves.toEqual({
      status: 'valid',
      entriesChecked: 0,
      invalidEntries: 0,
    });

    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('where tenant_id = $1'), [
      'tenant-a',
      null,
      '0',
      500,
    ]);
    expect(client.query.mock.calls[0][0]).toContain('order by created_at asc, id asc');
  });
});
