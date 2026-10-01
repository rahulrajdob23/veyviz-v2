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
    const client = {
      query: jest.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [row] })),
    };
    const db = {
      transaction: jest.fn(async (run: (tx: PoolClient) => Promise<unknown>) =>
        run(client as never),
      ),
    };
    return { store: new AiInboxStore(db as never), db, client };
  }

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
    expect(client.query).toHaveBeenCalledTimes(3);
    expect(client.query.mock.calls[2]?.[0]).toContain("application_state='applied'");
  });

  it('does not mark a result applied when owner persistence throws', async () => {
    const { store, client } = makeStore();
    await expect(
      store.recordResult(grant, 'job-a', result, now, async () => {
        throw new Error('forensics write failed');
      }),
    ).rejects.toThrow('forensics write failed');
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(
      client.query.mock.calls.some(([sql]) => String(sql).includes("application_state='applied'")),
    ).toBe(false);
  });
});
