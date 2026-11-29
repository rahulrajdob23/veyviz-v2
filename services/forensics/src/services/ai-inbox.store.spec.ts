import { aiInboxHash, AiInboxStore } from './ai-inbox.store';
import type { AiInboxGrant, AiInboxRequest, AiInboxResult } from '@veyviz/contracts';
import type { PoolClient } from 'pg';

describe('AiInboxStore result application transaction', () => {
  const now = new Date('2026-09-11T08:01:00.000Z');
  const grant: AiInboxGrant = {
    association: {
      tenantId: 'tenant-a',
      serviceClientId: 'ai-client-a',
      connectorAgentId: 'agent-a',
      associationVersion: 1,
      enabled: true,
    },
    installationRef: 'install-a',
    sessionEpoch: 1,
    capabilities: { 'forensics.face_search.v1': 1 },
    cameraRefs: ['camera-a'],
    scopeRefs: ['site-a'],
    kinds: ['read_investigation'],
  };
  const request: AiInboxRequest = {
    schemaVersion: 'veyviz.ai-job.v1.target',
    requestId: 'request-a',
    kind: 'read_investigation',
    binding: {
      tenantId: 'tenant-a',
      serviceClientId: 'ai-client-a',
      connectorAgentId: 'agent-a',
      associationVersion: 1,
      jobId: 'job-a',
      cameraRef: 'camera-a',
      scopeRef: 'site-a',
      subjectRef: 'person-a',
      sourceEpoch: 'source-v1',
      configurationRevision: 'configuration-v1',
      recipeVersion: 'face-search-v1',
      providerVersion: 'provider-v1',
      modelGeneration: 'model-v1',
    },
    capability: 'forensics.face_search.v1',
    requestedInterval: { from: '2026-09-11T08:00:00.000Z', to: '2026-09-11T08:10:00.000Z' },
    createdAt: '2026-09-11T08:00:00.000Z',
    deadlineAt: '2026-09-11T09:00:00.000Z',
    priority: 1,
    costBudget: { maxRuntimeMs: 60000 },
    requester: { owner: 'forensics', referenceId: 'search-a', generation: 1 },
  };
  const lease = {
    leaseToken: 'lease-a',
    leaseEpoch: 1,
    installationRef: grant.installationRef,
    sessionEpoch: grant.sessionEpoch,
  };
  const result: AiInboxResult = {
    boundary: {
      schemaVersion: 'veyviz.ai-job-result-boundary.v1.target',
      resultId: 'result-a',
      binding: request.binding,
      lease,
      status: 'completed',
      observedInterval: request.requestedInterval,
      completeThrough: request.requestedInterval.to,
      coverageState: 'complete',
      evidenceRefs: [],
    },
    facts: { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
  };

  function makeStore() {
    const row = {
      tenant_id: 'tenant-a',
      job_id: 'job-a',
      request_json: request,
      request_hash: 'hash',
      status: 'accepted',
      lease_hash: aiInboxHash(lease.leaseToken),
      lease_epoch: lease.leaseEpoch,
      lease_until: new Date('2026-09-11T08:02:00.000Z'),
      installation_ref: grant.installationRef,
      session_epoch: grant.sessionEpoch,
      result_json: null,
      result_hash: null,
      result_id: null,
      application_state: null,
    };
    const state = { cancelled: false };
    const client = {
      query: jest.fn(async (sql: string, _params?: unknown[]) => {
        if (sql.includes('FROM forensics_ai_tenant_fences')) return { rows: [] };
        if (sql.includes('AS internal_status')) return { rows: [{ internal_status: state.cancelled ? 'cancelled' : 'running' }] };
        if (sql.includes('FROM forensics_searches')) return { rows: [{ search_id: 'search-a' }] };
        if (sql.includes('SELECT count(*)')) return { rows: [{ count: '0' }] };
        return { rows: [row] };
      }),
    };
    const db = {
      transaction: jest.fn(async (run: (tx: PoolClient) => Promise<unknown>) =>
        run(client as never),
      ),
    };
    return { store: new AiInboxStore(db as never), db, client, state };
  }

  it('expands a committed coalesced wake into exact camera routes with retry-stable notice identities', async () => {
    const query = jest.fn(async () => ({ rows: [
      { camera_ref: 'camera-a', route_version: '4' },
      { camera_ref: 'camera-b', route_version: '4' },
      { camera_ref: 'camera-c', route_version: null },
    ] }));
    const store = new AiInboxStore({ query } as never);
    const notice = {
      schemaVersion: 'veyviz.ai-wake.v1', kind: 'ai.jobs.available', noticeId: 'committed-notice-a',
      tenantId: 'tenant-a', connectorAgentId: 'agent-a', serviceClientId: 'ai-client-a', associationVersion: 1,
      createdAt: now.toISOString(), expiresAt: '2026-09-11T08:02:00.000Z',
    } as const;
    const delivery = await store.readWakeDestinations(notice, now);
    expect(delivery).toEqual({ legacy: true, recipients: [
      expect.objectContaining({ family: 'forensics', scopeRef: 'camera-a', routeVersion: 4 }),
      expect.objectContaining({ family: 'forensics', scopeRef: 'camera-b', routeVersion: 4 }),
    ] });
    expect(delivery.recipients[0]?.noticeId).not.toBe(delivery.recipients[1]?.noticeId);
    expect(await store.readWakeDestinations(notice, now)).toEqual(delivery);
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      'tenant-a', 'ai-client-a', 'agent-a', 1, now, new Date(notice.expiresAt),
    ]);
  });

  it('returns only a persisted completion timestamp for the pinned service-client generation', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ updated_at: now }] })
      .mockResolvedValueOnce({ rows: [{ updated_at: 'invalid' }] });
    const store = new AiInboxStore({ query } as never);
    await expect(store.readLastCompletedClientJob('tenant-a', 'client-a', 4)).resolves.toBeNull();
    await expect(store.readLastCompletedClientJob('tenant-a', 'client-a', 5)).resolves.toEqual({
      state: 'job_completed', at: now.toISOString(),
    });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("job.application_state = 'applied'"),
      ['tenant-a', 'client-a', '5']);
    expect(query.mock.calls[1][0]).toContain("dispatch.request_json->'delivery'->>'version' = $3");
    await expect(store.readLastCompletedClientJob('tenant-a', 'client-a', 5)).resolves.toBeNull();
  });

  it('applies the owner result and marks it applied on the same transaction client', async () => {
    const { store, db, client } = makeStore();
    const apply = jest.fn(async (tx: PoolClient, saved: AiInboxRequest) => {
      expect(tx).toBe(client);
      expect(saved).toEqual(request);
    });

    await expect(store.recordResult(grant, 'job-a', result, now, apply)).resolves.toMatchObject({
      accepted: true,
      applicationStatus: 'applied',
      duplicate: false,
    });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(client.query).toHaveBeenCalledTimes(6);
    expect(client.query.mock.calls[5]?.[0]).toContain("application_state='applied'");
  });

  it('does not mark a result applied when owner persistence throws', async () => {
    const { store, client } = makeStore();
    await expect(
      store.recordResult(grant, 'job-a', result, now, async () => {
        throw new Error('forensics write failed');
      }),
    ).rejects.toThrow('forensics write failed');
    expect(client.query).toHaveBeenCalledTimes(5);
    expect(
      client.query.mock.calls.some(([sql]) => String(sql).includes("application_state='applied'")),
    ).toBe(false);
  });

  it('fences cancelled result receipt before payload or owner application writes', async () => {
    const { store, client, state } = makeStore();
    state.cancelled = true;
    const apply = jest.fn();
    await expect(store.recordResult(grant, 'job-a', result, now, apply)).rejects.toThrow('Forensics task is cancelled');
    expect(apply).not.toHaveBeenCalled();
    expect(client.query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    expect(client.query.mock.calls[1][0]).toContain('forensics_ai_jobs');
    expect(client.query.mock.calls[2][0]).toContain('forensics_searches');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('result_json='))).toBe(false);
  });

  it('rolls back late enqueue before publishing a wake notice for a cancelled task', async () => {
    const { store, client, state } = makeStore();
    state.cancelled = true;
    await expect(store.enqueue(request, now, 60000)).rejects.toThrow('Forensics task is cancelled');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO forensics_ai_notices'))).toBe(false);
  });

  it('does not issue a worker lease for a cancelled queued search task', async () => {
    const { store, client, state } = makeStore();
    state.cancelled = true;
    await expect(store.claim(grant, { installationRef: grant.installationRef, sessionEpoch: grant.sessionEpoch,
      maxJobs: 1, waitSeconds: 0, availableSlots: { 'forensics.face_search.v1': 1 } }, now, 30000)).resolves.toEqual([]);
    expect(client.query.mock.calls.some(([sql]) => sql.includes("SET status='leased'"))).toBe(false);
  });
});
