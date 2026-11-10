import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { aiInboxHash } from './ai-inbox.store';
import { ForensicsAiExecutionConfigService } from './forensics-ai-execution-config.service';

const from = '2026-09-11T08:00:00.000Z';
const to = '2026-09-11T08:10:00.000Z';
const query = {
  tenantId: 'tenant-a',
  serviceClientId: 'worker-a',
  searchId: 'search-a',
  taskId: 'task-a',
  recordingId: 'recording-a',
  cameraRef: 'camera-a',
  scopeKind: 'site' as const,
  scopeRef: 'site-a',
  subjectRef: 'person-a',
  faceAttachmentId: 'face-a',
  faceUrl: 'https://watchlist.example.test/face.jpg',
};

const input = {
  state: 'active' as const,
  mode: 'mock' as const,
  recipeRef: 'mock_recipe_v1',
  providerRef: 'mock_provider_v1',
  modelRef: 'synthetic_model_v1',
};

function makeService(options: { fencedTenants?: string[] } = {}) {
  const rows: Array<Record<string, unknown>> = [];
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const client = {
    query: jest.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('FROM forensics_ai_tenant_fences')) {
        const tenantHash = values?.[0];
        const fenced = options.fencedTenants?.includes(String(tenantHash));
        return { rows: fenced ? [{ tenant_hash: tenantHash }] : [] };
      }
      if (sql.includes('SELECT * FROM forensics_ai_execution_configurations')) {
        const matching = rows.filter(
          (row) => row.tenant_id === values?.[0] && row.service_client_id === values?.[1],
        );
        return {
          rows: [...matching].sort((a, b) => Number(b.revision) - Number(a.revision)).slice(0, 1),
        };
      }
      if (sql.includes('COALESCE(MAX(revision)')) {
        const matching = rows.filter(
          (row) => row.tenant_id === values?.[0] && row.service_client_id === values?.[1],
        );
        const revision = Math.max(0, ...matching.map((row) => Number(row.revision)));
        return { rows: [{ revision: String(revision) }] };
      }
      if (sql.includes('INSERT INTO forensics_ai_execution_configurations')) {
        const [
          tenant_id,
          service_client_id,
          revision,
          state,
          mode,
          recipe_ref,
          provider_ref,
          model_ref,
          actor_sub,
          photo_subject_enabled,
          photo_max_runtime_ms,
        ] = values ?? [];
        const row = {
          tenant_id,
          service_client_id,
          revision,
          state,
          mode,
          recipe_ref,
          provider_ref,
          model_ref,
          actor_sub,
          photo_subject_enabled,
          photo_max_runtime_ms,
          created_at: new Date('2026-09-11T08:00:00.000Z'),
        };
        rows.push(row);
        return { rows: [row] };
      }
      return { rows: [] };
    }),
  };
  const db = {
    transaction: jest.fn(async (handler: (tx: PoolClient) => Promise<unknown>) =>
      handler(client as never),
    ),
    query: jest.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      const filtered = rows.filter(
        (row) => row.tenant_id === values?.[0] && row.service_client_id === values?.[1],
      );
      if (sql.includes('ORDER BY revision DESC')) {
        return {
          rows: [...filtered].sort((a, b) => Number(b.revision) - Number(a.revision)).slice(0, 1),
        };
      }
      if (sql.includes('AND revision=$3')) {
        return { rows: filtered.filter((row) => Number(row.revision) === Number(values?.[2])) };
      }
      if (sql.includes("state='revoked'")) {
        return {
          rows: filtered.filter(
            (row) => Number(row.revision) > Number(values?.[2]) && row.state === 'revoked',
          ),
        };
      }
      return { rows: [] };
    }),
  };
  const dependencies = {
    send: jest.fn(async (command: string, payload: Record<string, unknown>) => {
      if (command === 'recordings.get') {
        return {
          data: {
            id: 'recording-a',
            tenantId: query.tenantId,
            cameraId: query.cameraRef,
            siteId: query.scopeRef,
            hasMedia: true,
            vaultKey: 'tenant-a/recording-a.mp4',
            tStart: Date.parse(from),
            tEnd: Date.parse(to),
            allowedCameraIds: payload.allowedCameraIds,
          },
        };
      }
      if (command === 'watchlist.get') {
        return {
          data: {
            tenantId: query.tenantId,
            id: query.subjectRef,
            attachments: [{ id: query.faceAttachmentId, url: query.faceUrl }],
          },
        };
      }
      throw new Error(`unexpected command ${command}`);
    }),
  };
  return {
    service: new ForensicsAiExecutionConfigService(db as never, dependencies as never),
    rows,
    calls,
    db,
    client,
    dependencies,
  };
}

describe('Forensics AI execution config owner', () => {
  describe('assignment profile validation', () => {
    const originalEnabled = process.env.FORENSICS_AI_INBOX_ENABLED;
    const originalMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
    beforeEach(() => { process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud'; });
    afterEach(() => {
      if (originalEnabled === undefined) delete process.env.FORENSICS_AI_INBOX_ENABLED;
      else process.env.FORENSICS_AI_INBOX_ENABLED = originalEnabled;
      if (originalMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
      else process.env.AI_SERVICE_DEPLOYMENT_MODE = originalMode;
    });
    const request = { tenantId: 'tenant-a', serviceClientId: 'worker-a',
      requestedCapabilityVersions: { 'forensics.face_search.v1': '1' }, kinds: ['read_investigation'] };
    it('uses the actual active configuration revision and new server-owned capacity one without writing', async () => {
      process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
      const { service, rows } = makeService();
      await service.revise('tenant-a', 'worker-a', input, 'admin-a');
      await service.revise('tenant-a', 'worker-a', { ...input, modelRef: 'mock_model_v2' }, 'admin-a');
      const before = structuredClone(rows);
      expect(await service.validateAssignmentProfile(request)).toEqual({
        validationRevision: 'forensics-face-search-v1-config-2',
        capabilityVersions: { 'forensics.face_search.v1': '1' },
        capabilityLimits: { 'forensics.face_search.v1': 1 }, kinds: ['read_investigation'],
      });
      expect(rows).toEqual(before);
    });
    it.each([
      { requestedCapabilityVersions: { face_search: 'v1' } },
      { requestedCapabilityVersions: { 'forensics.face_search.v1': '2' } },
      { kinds: ['observation_analysis'] },
    ])('refuses an unimplemented profile %j', async mutation => {
      process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
      const { service } = makeService();
      await service.revise('tenant-a', 'worker-a', input, 'admin-a');
      await expect(service.validateAssignmentProfile({ ...request, ...mutation })).rejects.toMatchObject({ status: 400 });
    });
    it('fails closed for disabled intake, missing/foreign configuration and latest disabled revision', async () => {
      const { service } = makeService();
      await service.revise('tenant-a', 'worker-a', input, 'admin-a');
      process.env.FORENSICS_AI_INBOX_ENABLED = 'false';
      await expect(service.validateAssignmentProfile(request)).rejects.toBeInstanceOf(ServiceUnavailableException);
      process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
      await expect(service.validateAssignmentProfile({ ...request, tenantId: 'tenant-b' })).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(service.validateAssignmentProfile({ ...request, serviceClientId: 'worker-b' })).rejects.toBeInstanceOf(ServiceUnavailableException);
      await service.revise('tenant-a', 'worker-a', { ...input, state: 'disabled' }, 'admin-a');
      await expect(service.validateAssignmentProfile(request)).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });
  it('appends monotonic immutable revisions independently per tenant and assigned client', async () => {
    const { service, rows, calls } = makeService();
    const first = await service.revise('tenant-a', 'worker-a', input, 'admin-a');
    const otherTenant = await service.revise('tenant-b', 'worker-a', input, 'admin-b');
    const second = await service.revise(
      'tenant-a',
      'worker-a',
      { ...input, modelRef: 'mock_model_v2' },
      'admin-a',
    );

    expect(first).toMatchObject({ tenantId: 'tenant-a', serviceClientId: 'worker-a', revision: 1 });
    expect(otherTenant).toMatchObject({
      tenantId: 'tenant-b',
      serviceClientId: 'worker-a',
      revision: 1,
    });
    expect(second).toMatchObject({
      tenantId: 'tenant-a',
      serviceClientId: 'worker-a',
      revision: 2,
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ revision: 1, model_ref: 'synthetic_model_v1' });
    expect(calls.filter(({ sql }) => sql.includes('pg_advisory_xact_lock'))).toHaveLength(3);
    expect(second.liveReady).toBe(false);
  });

  it('rejects synthetic references in live mode and writes behind a tenant purge fence', async () => {
    const { service } = makeService();
    await expect(
      service.revise('tenant-a', 'worker-a', { ...input, mode: 'live' }, 'admin-a'),
    ).rejects.toThrow(/Synthetic references/);

    const { service: fenced } = makeService({ fencedTenants: [requireTenantHash('tenant-a')] });
    await expect(fenced.revise('tenant-a', 'worker-a', input, 'admin-a')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('keeps disabled superseded revisions readable for pinned jobs and revocation invalidates them', async () => {
    const { service } = makeService();
    const first = await service.revise('tenant-a', 'worker-a', input, 'admin-a');
    const pinned = await service.readRevision(query, String(first.revision));
    expect(pinned).toMatchObject({
      configurationRevision: '1',
      recipeVersion: input.recipeRef,
      providerVersion: input.providerRef,
      modelGeneration: input.modelRef,
      executionMode: 'mock',
      requestedInterval: { from, to },
    });
    await service.revise('tenant-a', 'worker-a', { ...input, state: 'disabled' }, 'admin-a');
    await expect(service.readRevision(query, String(first.revision))).resolves.toMatchObject({
      configurationRevision: '1',
    });
    const revoked = await service.revoke('tenant-a', 'worker-a', 'admin-a');
    expect(revoked).toMatchObject({ revision: 3, state: 'revoked', liveReady: false });
    await expect(service.readRevision(query, String(first.revision))).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.revoke('tenant-a', 'worker-a', 'admin-a')).resolves.toMatchObject({
      revision: 3,
      state: 'revoked',
    });
  });

  it('does not return a configuration for a different tenant or service client', async () => {
    const { service } = makeService();
    await service.revise('tenant-a', 'worker-a', input, 'admin-a');
    await expect(service.readCommitted({ ...query, tenantId: 'tenant-b' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      service.readCommitted({ ...query, serviceClientId: 'worker-b' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

function requireTenantHash(tenantId: string): string {
  // The same canonical hash used by AiInboxStore's tenant advisory lock.
  return aiInboxHash(tenantId);
}
