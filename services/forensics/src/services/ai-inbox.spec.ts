import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { openForensicsCloudFixture } from '../persistence/forensics-test-fixture';
/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { FORENSICS_DB_MIGRATIONS } from '../persistence/forensics-migrations';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import { AiInboxStore } from './ai-inbox.store';
import { AiInboxService } from './ai-inbox.service';
import { AiInboxAuthority, AiInboxGrant, AiInboxRequest } from './ai-inbox.types';

// Hard-required real PostgreSQL: the same marked, build-owned Cloud fixture as native upload tests.
// No optional WASM fixture or skipped branch may count as source qualification.
describe('AI inbox with isolated Cloud PostgreSQL transactions', () => {
  const schema = `e1_inbox_${randomBytes(12).toString('hex')}`;
  let admin: Pool | undefined, pool: Pool | undefined, createdSchema = false;
  let db: ForensicsDbService;
  let store: AiInboxStore;
  let service: AiInboxService;
  let now: Date;
  let grant: AiInboxGrant;
  let authority: AiInboxAuthority;
  let publisher: { publish: jest.Mock };
  const identity = {
    kind: 'service_client',
    tenantId: 'v41_inbox_tenant',
    serviceClientId: 'v41_inbox_ai',
    installationRef: 'v41_inbox_install',
    sessionEpoch: 3,
  };
  const claim = {
    waitSeconds: 0,
    maxJobs: 1,
    availableSlots: { person_presence_interval: 1 },
    installationRef: identity.installationRef,
    sessionEpoch: 3,
  };
  const request = (id = '1'): AiInboxRequest => ({
    schemaVersion: 'veyviz.ai-job.v1.target',
    requestId: `v41_inbox_request_${id}`,
    kind: 'observation_analysis',
    binding: {
      tenantId: identity.tenantId,
      connectorAgentId: 'v41_inbox_box',
      serviceClientId: identity.serviceClientId,
      associationVersion: 2,
      jobId: `v41_inbox_job_${id}`,
      cameraRef: 'v41_inbox_camera',
      scopeRef: 'v41_inbox_scope',
      sourceEpoch: 'source-v1',
      configurationRevision: 'config-v1',
      recipeVersion: 'recipe-v1',
      providerVersion: 'provider-v1',
      modelGeneration: 'model-v1',
    },
    capability: 'person_presence_interval',
    requestedInterval: { from: '2026-09-11T08:00:00Z', to: '2026-09-11T08:00:10Z' },
    createdAt: '2026-09-11T08:00:00Z',
    deadlineAt: '2026-09-11T09:00:00Z',
    priority: 1,
    costBudget: { maxRuntimeMs: 30000 },
    requester: { owner: 'alerts', referenceId: 'v41_inbox_episode', generation: 1 },
  });
  const result = (job: any) => ({
    boundary: {
      schemaVersion: 'veyviz.ai-job-result-boundary.v1.target',
      resultId: `${job.jobId}_result`,
      binding: job.binding,
      lease: lease(job),
      status: 'completed',
      observedInterval: job.requestedInterval,
      completeThrough: job.requestedInterval.to,
      coverageState: 'complete',
      evidenceRefs: ['v41_inbox_evidence'],
    },
    facts: [{ signal: 'person_presence', state: 'available', value: 'absent' }],
  });
  const lease = (job: any) => {
    const { leaseUntil: _leaseUntil, ...value } = job.lease;
    return value;
  };
  const owner = (connection: Pool) => {
    const value = new ForensicsDbService();
    (value as unknown as { pool: Pool }).pool = connection;
    return value;
  };
  const fixturePool = () => new Pool({ connectionString: process.env.FORENSICS_TEST_POSTGRES_URL,
    max: 4, options: `-c search_path=${schema}` });
  const makeService = () =>
    new AiInboxService(
      store,
      authority,
      publisher,
      { enabled: true, leaseMs: 30000, noticeTtlMs: 60000, maxNoticeAttempts: 3 },
      () => now,
    );
  beforeAll(async () => {
    admin = await openForensicsCloudFixture();
    await admin.query(`CREATE SCHEMA "${schema}"`); createdSchema = true;
    pool = fixturePool(); db = owner(pool);
    for (const migration of FORENSICS_DB_MIGRATIONS)
      for (const sql of migration.statements) await db.query(sql);
  }, 60000);
  afterAll(async () => {
    try { await pool?.end(); }
    finally {
      try { if (createdSchema) await admin!.query(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await admin?.end(); }
    }
  });
  beforeEach(async () => {
    await db.query('TRUNCATE forensics_ai_jobs,forensics_ai_notices,forensics_ai_tenant_fences');
    now = new Date('2026-09-11T08:00:10Z');
    grant = {
      association: {
        tenantId: identity.tenantId,
        serviceClientId: identity.serviceClientId,
        connectorAgentId: 'v41_inbox_box',
        associationVersion: 2,
        enabled: true,
      },
      installationRef: identity.installationRef,
      sessionEpoch: 3,
      capabilities: { person_presence_interval: 1 },
      cameraRefs: ['v41_inbox_camera'],
      scopeRefs: ['v41_inbox_scope'],
      kinds: ['observation_analysis'],
    };
    authority = {
      resolveWorker: jest.fn(async () => grant),
      authorizeSourceRequest: jest.fn(async () => grant),
      authorizeNotice: jest.fn(async () => grant.association.enabled),
      validateResult: jest.fn(async () => undefined),
      applyResult: jest.fn(async () => undefined),
    };
    publisher = { publish: jest.fn(async () => undefined) };
    store = new AiInboxStore(db);
    service = makeService();
  });

  it('MQ-04 commits job and hint in one transaction; publication sees saved work', async () => {
    publisher.publish.mockImplementation(async () => {
      expect((await db.query('SELECT status FROM forensics_ai_jobs')).rows).toEqual([
        { status: 'queued' },
      ]);
    });
    await service.submit(request());
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(await service.publishNotices()).toEqual({ published: 1, failed: 0 });
    expect(publisher.publish.mock.calls[0][2]).toEqual({ qos: 1, retain: false });
  });

  it('MQ-04 rolls back job when its durable notice write fails', async () => {
    await db.query(
      "ALTER TABLE forensics_ai_notices ADD CONSTRAINT v41_inbox_fail CHECK (notice_id='never')",
    );
    try {
      await expect(service.submit(request())).rejects.toThrow();
    } finally {
      await db.query('ALTER TABLE forensics_ai_notices DROP CONSTRAINT v41_inbox_fail');
    }
    expect((await db.query('SELECT count(*)::int AS count FROM forensics_ai_jobs')).rows[0].count).toBe(0);
  });

  it('MQ-05 retries same committed notice after lost broker acknowledgement', async () => {
    await service.submit(request());
    publisher.publish.mockRejectedValueOnce(new Error('broker accepted but reply lost'));
    expect(await service.publishNotices()).toEqual({ published: 0, failed: 1 });
    now = new Date(now.getTime() + 1001);
    expect(await service.publishNotices()).toEqual({ published: 1, failed: 0 });
    expect(publisher.publish.mock.calls[0][1]).toEqual(publisher.publish.mock.calls[1][1]);
    expect((await db.query('SELECT count(*)::int AS count FROM forensics_ai_jobs')).rows[0].count).toBe(1);
  });

  it('MQ-05 recovers abandoned publication lease without losing notice identity', async () => {
    await service.submit(request());
    const first = await store.claimNotice(now, 30000);
    expect(first).not.toBeNull();
    now = new Date(now.getTime() + 30001);
    await service.publishNotices();
    expect(JSON.parse(publisher.publish.mock.calls[0][1]).noticeId).toBe(first!.noticeId);
  });

  it('MQ-06 coalesces pending hints while all requests remain durable', async () => {
    await service.submit(request('1'));
    await service.submit(request('2'));
    await service.submit(request('3'));
    expect((await db.query('SELECT count(*)::int AS count FROM forensics_ai_jobs')).rows[0].count).toBe(3);
    expect((await db.query('SELECT count(*)::int AS count FROM forensics_ai_notices')).rows[0].count).toBe(1);
    expect(await service.submit(request('1'))).toEqual({
      jobId: 'v41_inbox_job_1',
      duplicate: true,
    });
    await expect(service.submit({ ...request('1'), priority: 2 })).rejects.toThrow(
      /different content/,
    );
  });

  it('MQ-07 admits bounded competing callers without duplicate jobs across actual PostgreSQL connections', async () => {
    await service.submit(request('1'));
    await service.submit(request('2'));
    const second = makeService();
    const responses = await Promise.all([
      service.claim(identity, claim),
      second.claim(identity, claim),
    ]);
    expect(responses.flatMap((r) => r.jobs).length).toBe(1);
    expect(
      (await db.query("SELECT count(*)::int AS count FROM forensics_ai_jobs WHERE status='leased'")).rows[0]
        .count,
    ).toBe(1);
  });

  it('MQ-07 denies cross-tenant, unsupported capability, wrong camera, wrong installation and device credentials', async () => {
    for (const patch of [
      { tenantId: 'other' },
      { cameraRef: 'other' },
      { scopeRef: 'other' },
      { associationVersion: 1 },
    ]) {
      await expect(
        service.submit({ ...request(), binding: { ...request().binding, ...patch } }),
      ).rejects.toThrow();
    }
    await expect(service.submit({ ...request(), capability: 'execute_code' })).rejects.toThrow();
    await expect(service.claim({ ...identity, kind: 'device' }, claim)).rejects.toThrow();
    await expect(service.claim({ ...identity, tenantId: 'other' }, claim)).rejects.toThrow();
    await expect(service.claim(identity, { ...claim, installationRef: 'other' })).rejects.toThrow();
    await expect(service.submit({ ...request(), callbackUrl: 'https://evil' })).rejects.toThrow();
  });

  it('MQ-21 returns durable duplicate result acknowledgement without repeated write', async () => {
    await service.submit(request());
    const job = (await service.claim(identity, claim)).jobs[0];
    expect((await service.accept(identity, job.jobId, lease(job))).status).toBe('accepted');
    const output = result(job);
    expect(await service.result(identity, job.jobId, output)).toMatchObject({
      accepted: true,
      jobId: job.jobId,
      resultId: output.boundary.resultId,
      applicationStatus: 'applied',
      duplicate: false,
    });
    expect(authority.applyResult).toHaveBeenCalledTimes(1);
    expect(
      (
        await db.query('SELECT application_state FROM forensics_ai_jobs WHERE job_id=$1', [
          job.jobId,
        ])
      ).rows[0].application_state,
    ).toBe('applied');
    now = new Date(now.getTime() + 60000); // Lost reply can be retried after lease expiry; no second analysis.
    expect(await service.result(identity, job.jobId, output)).toMatchObject({
      accepted: true,
      duplicate: true,
    });
    await expect(
      service.result(identity, job.jobId, { ...output, facts: [{ value: 'changed' }] }),
    ).rejects.toThrow(/conflict/);
    expect(
      (await db.query('SELECT count(*)::int AS count FROM forensics_ai_jobs WHERE result_id IS NOT NULL')).rows[0]
        .count,
    ).toBe(1);
  });

  it('rolls back the saved AI result when owner application fails, allowing a safe retry', async () => {
    await service.submit(request());
    const job = (await service.claim(identity, claim)).jobs[0];
    const output = result(job);
    (authority.applyResult as jest.Mock).mockRejectedValueOnce(new Error('owner write failed'));

    await expect(service.result(identity, job.jobId, output)).rejects.toThrow(/owner write failed/);
    expect(
      (
        await db.query(
          'SELECT result_id,application_state FROM forensics_ai_jobs WHERE job_id=$1',
          [job.jobId],
        )
      ).rows[0],
    ).toEqual({ result_id: null, application_state: null });

    await expect(service.result(identity, job.jobId, output)).resolves.toMatchObject({
      accepted: true,
      applicationStatus: 'applied',
      duplicate: false,
    });
    expect(authority.applyResult).toHaveBeenCalledTimes(2);
  });

  it('MQ-22 expired leases redeliver with fencing; old worker cannot accept renew or result', async () => {
    await service.submit(request());
    const first = (await service.claim(identity, claim)).jobs[0];
    now = new Date(now.getTime() + 30001);
    const second = (await service.claim(identity, claim)).jobs[0];
    expect(second.lease.leaseEpoch).toBe(first.lease.leaseEpoch + 1);
    await expect(service.accept(identity, first.jobId, lease(first))).rejects.toThrow(/fenced/);
    await expect(service.renew(identity, first.jobId, lease(first))).rejects.toThrow(/fenced/);
    await expect(service.result(identity, first.jobId, result(first))).rejects.toThrow(/fenced/);
    expect((await service.renew(identity, second.jobId, lease(second))).leaseUntil).toBe(
      new Date(now.getTime() + 30000).toISOString(),
    );
  });

  it('MQ-22 replaced session and revoked association cannot mutate jobs or publish hints', async () => {
    await service.submit(request());
    const job = (await service.claim(identity, claim)).jobs[0];
    grant.sessionEpoch = 4;
    await expect(service.accept(identity, job.jobId, lease(job))).rejects.toThrow(
      /revoked or replaced/,
    );
    grant.sessionEpoch = 3;
    grant.association.enabled = false;
    await expect(service.result(identity, job.jobId, result(job))).rejects.toThrow();
    expect(await service.publishNotices()).toEqual({ published: 0, failed: 1 });
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it('MQ-23 one same-inbox fallback wakes on commit and denies revocation before response', async () => {
    const held = service.claim(identity, { ...claim, waitSeconds: 1 });
    await new Promise((r) => setTimeout(r, 10));
    await expect(service.claim(identity, claim)).rejects.toThrow(/claim controller/);
    await service.submit(request());
    expect((await held).jobs[0].jobId).toBe('v41_inbox_job_1');
    const polling = service.claim(identity, { ...claim, waitSeconds: 1 });
    await new Promise((r) => setTimeout(r, 10));
    grant.association.enabled = false;
    await expect(polling).rejects.toThrow(/revoked or replaced/);
  });

  it('MQ-23 bounded empty fallback performs two scans, no busy polling', async () => {
    const spy = jest.spyOn(store, 'claim');
    expect(await service.claim(identity, { ...claim, waitSeconds: 1 })).toEqual({ jobs: [] });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('MQ-19 requires exact provenance and delegated capability validation before durable result', async () => {
    await service.submit(request());
    const job = (await service.claim(identity, claim)).jobs[0];
    const wrong = result(job);
    wrong.boundary.binding = { ...job.binding, scopeRef: 'other' };
    await expect(service.result(identity, job.jobId, wrong)).rejects.toThrow(/provenance/);
    (authority.validateResult as jest.Mock).mockRejectedValueOnce(
      new Error('evidence not authorized'),
    );
    await expect(service.result(identity, job.jobId, result(job))).rejects.toThrow(/evidence/);
    expect(
      (await db.query('SELECT result_id FROM forensics_ai_jobs')).rows[0].result_id,
    ).toBeNull();
  });

  it('expired business deadline cannot create a late completed result or new lease', async () => {
    await service.submit(request());
    const job = (await service.claim(identity, claim)).jobs[0];
    now = new Date('2026-09-11T10:00:00Z');
    await expect(service.result(identity, job.jobId, result(job))).rejects.toThrow(/expired/);
    expect(await service.claim(identity, claim)).toEqual({ jobs: [] });
  });

  it('missed and expired MQTT hints do not lose authoritative jobs', async () => {
    await service.submit(request());
    now = new Date(now.getTime() + 61000);
    expect(await service.publishNotices()).toEqual({ published: 0, failed: 1 });
    expect((await service.claim(identity, claim)).jobs).toHaveLength(1);
  });

  it('typed rejection frees capacity and never records a false completed observation', async () => {
    await service.submit(request('1'));
    await service.submit(request('2'));
    const job = (await service.claim(identity, claim)).jobs[0];
    expect(
      (await service.reject(identity, job.jobId, { ...lease(job), reason: 'source_unavailable' }))
        .status,
    ).toBe('rejected');
    expect((await service.claim(identity, claim)).jobs).toHaveLength(1);
    expect(
      (await db.query("SELECT count(*)::int AS count FROM forensics_ai_jobs WHERE status='completed'")).rows[0]
        .count,
    ).toBe(0);
  });

  it('defaults-off target refuses all owner operations', async () => {
    const disabled = new AiInboxService(store, authority, publisher, {
      enabled: false,
      leaseMs: 30000,
      noticeTtlMs: 60000,
      maxNoticeAttempts: 3,
    });
    await expect(disabled.submit(request())).rejects.toThrow(/disabled/);
    await expect(disabled.claim(identity, claim)).rejects.toThrow(/disabled/);
    await expect(disabled.publishNotices()).rejects.toThrow(/disabled/);
  });

  it('new AI rows purge by exact tenant and fence a previously authorized delayed insert', async () => {
    const authorized = request();
    await service.submit(authorized);
    const other = {
      ...request('other'),
      binding: { ...request('other').binding, tenantId: 'v41_inbox_other' },
    };
    await store.enqueue(other, now, 60000);
    const purge = new ForensicsTenantPurgeService(db, { send: jest.fn(async () => ({ allowed: true, authorizedUntil: Date.now() + 20000 })) } as never);
    const result = await purge.purgeTenant(identity.tenantId, 'purge-inbox');
    expect(result).toMatchObject({
      ok: true,
      deleted: { forensicsAiJobs: 1, forensicsAiNotices: 1 },
    });
    await expect(store.enqueue(authorized, now, 60000)).rejects.toThrow(/permanently fenced/);
    expect(await purge.purgeTenant(identity.tenantId, 'purge-inbox')).toMatchObject({
      ok: true,
      deleted: { forensicsAiJobs: 0, forensicsAiNotices: 0 },
    });
    expect((await db.query('SELECT tenant_id FROM forensics_ai_jobs')).rows).toEqual([
      { tenant_id: 'v41_inbox_other' },
    ]);
    expect(
      (await db.query('SELECT tenant_hash FROM forensics_ai_tenant_fences')).rows[0].tenant_hash,
    ).toMatch(/^[a-f0-9]{64}$/);
  });

  it('committed job and notice survive actual PostgreSQL client pool close/reopen', async () => {
    let writer: Pool | undefined = fixturePool(), reopened: Pool | undefined;
    try {
      await new AiInboxStore(owner(writer)).enqueue(request(), now, 60000);
      await writer.end(); writer = undefined;
      reopened = fixturePool();
      const recovered = new AiInboxStore(owner(reopened));
      expect((await recovered.claim(grant, claim, now, 30000))[0].jobId).toBe('v41_inbox_job_1');
      expect((await reopened.query('SELECT count(*)::int AS count FROM forensics_ai_notices')).rows[0].count).toBe(1);
    } finally {
      try { await writer?.end(); }
      finally { await reopened?.end(); }
    }
  }, 30000);
});
