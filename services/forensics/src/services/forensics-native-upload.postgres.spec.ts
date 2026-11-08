import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { FORENSICS_DB_MIGRATIONS } from '../persistence/forensics-migrations';
import { openForensicsCloudFixture } from '../persistence/forensics-test-fixture';
import { ForensicsStore } from './forensics.store';
import { aiInboxHash } from './ai-inbox.store';
import { initializeEvidenceNativeUpload, issueEvidenceNativeUpload, beginEvidenceNativeCompletion, settleEvidenceNativeCompletion } from './forensics-evidence-upload';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import type { ForensicsSearchRecord } from './forensics.types';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';

// Intentionally no describe.skip: this qualification must have the real job-owned PostgreSQL server.
describe('Forensics native upload durable PostgreSQL boundaries', () => {
  const schema = `e1_native_${randomBytes(12).toString('hex')}`;
  let admin: Pool, pool: Pool, db: ForensicsDbService, store: ForensicsStore, created = false;
  beforeAll(async () => {
    admin = await openForensicsCloudFixture();
    await admin.query(`CREATE SCHEMA "${schema}"`); created = true;
    pool = new Pool({ connectionString: process.env.FORENSICS_TEST_POSTGRES_URL, max: 4, options: `-c search_path=${schema}` });
    for (const migration of FORENSICS_DB_MIGRATIONS) for (const statement of migration.statements) await pool.query(statement);
    db = new ForensicsDbService(); (db as unknown as { pool: Pool }).pool = pool; store = new ForensicsStore(db);
  }, 60_000);
  afterAll(async () => { if (pool) await pool.end(); if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`); if (admin) await admin.end(); });
  async function seed(label: string, extraTask: Record<string, unknown> = {}) {
    const tenantId = `native-${label}`, id = `search-${label}`, taskId = `task-${label}`, now = new Date().toISOString();
    const request = { requestId: randomUUID(), searchId: id, taskId, resultId: 'result-1', kind: 'frame' as const,
      contentType: 'image/jpeg' as const, byteLength: 16, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' };
    const grant: ForensicsEvidenceUploadGrant = { tenantId, cameraId: 'camera-1', serviceClientId: 'client-1', request,
      bucket: 'fixture-bucket', objectKey: `tenants/${tenantId}/forensics/uploads/${id}/${taskId}/result-1/frame.jpg`, locator: `https://storage.googleapis.com/fixture-bucket/tenants/${tenantId}/forensics/uploads/${id}/${taskId}/result-1/frame.jpg`,
      retentionPolicyRef: 'policy-1:binding-1', retentionDays: 1, expiresAt: Date.now() + 300000 };
    const record: ForensicsSearchRecord = { id, tenantId, status: 'queued', createdAt: now, updatedAt: now,
      source: { type: 'recording', recordingId: 'recording-1', cameraId: 'camera-1' },
      people: [{ personId: 'person-1', personName: 'Fixture', faceUrl: 'https://example.com/face.jpg' }],
      tasks: [{ taskId, personId: 'person-1', personName: 'Fixture', status: 'queued', internalStatus: 'dispatch_pending', submittedAt: now, updatedAt: now, evidenceUploads: [grant], ...extraTask }], results: [], errors: [] };
    await store.saveSearch(record); return { tenantId, id, taskId, grant, record };
  }
  function update(s: Awaited<ReturnType<typeof seed>>, fn: (grant: ForensicsEvidenceUploadGrant) => void) {
    return store.updateSearch(s.tenantId, s.id, record => { fn(record.tasks[0].evidenceUploads![0]); return record; }, { evidenceWrite: true });
  }
  function session(grant: ForensicsEvidenceUploadGrant) { return { version: 1 as const, protocol: 'gcs-resumable-v1' as const,
    bindingHash: grant.nativeInit!.bindingHash, sessionHash: `sha256:${'b'.repeat(64)}`, targetHash: `sha256:${'c'.repeat(64)}`, nonce: randomUUID() }; }
  function receipt(grant: ForensicsEvidenceUploadGrant) { return { nativeWriteSettled: true as const, protocol: grant.nativeSession!.protocol,
    bindingHash: grant.nativeInit!.bindingHash, sessionHash: grant.nativeSession!.sessionHash, sizeBytes: 16, contentType: 'image/jpeg' as const,
    md5Base64: grant.request.md5, version: '123456', timeCreated: new Date().toISOString() }; }
  const proof = () => ({ allowed: true, authorizedUntil: Date.now() + 20000 });
  it('commits one initialization under competing transactions and retains ambiguity on retry', async () => {
    const s = await seed('competing');
    const results = await Promise.allSettled([update(s, g => { initializeEvidenceNativeUpload(g, randomUUID()); }), update(s, g => { initializeEvidenceNativeUpload(g, randomUUID()); })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    await expect(update(s, g => { initializeEvidenceNativeUpload(g, randomUUID()); })).rejects.toThrow();
    const grant = (await store.getSearch(s.tenantId, s.id))!.tasks[0].evidenceUploads![0];
    expect(grant.nativeInit?.state).toBe('reserved'); expect(grant.nativeSession).toBeUndefined();
  });
  it('rolls back descriptor writes before any URL could be exposed', async () => {
    const s = await seed('rollback'), attempt = randomUUID(); await update(s, g => { initializeEvidenceNativeUpload(g, attempt); });
    await expect(update(s, g => { issueEvidenceNativeUpload(g, attempt, session(g)); throw new Error('commit refused'); })).rejects.toThrow('commit refused');
    const grant = (await store.getSearch(s.tenantId, s.id))!.tasks[0].evidenceUploads![0];
    expect(grant.nativeInit?.state).toBe('reserved'); expect(grant.nativeSession).toBeUndefined();
  });
  it('reserves completion once and persists terminal facts without approving evidence', async () => {
    const s = await seed('complete'), attempt = randomUUID();
    await update(s, g => { initializeEvidenceNativeUpload(g, attempt); issueEvidenceNativeUpload(g, attempt, session(g)); });
    const claims = await Promise.allSettled([update(s, g => { beginEvidenceNativeCompletion(g, randomUUID()); }),
      update(s, g => { beginEvidenceNativeCompletion(g, randomUUID()); })]);
    expect(claims.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const operation = (await store.getSearch(s.tenantId, s.id))!.tasks[0].evidenceUploads![0].nativeInit!.operationId!;
    await expect(update(s, g => { settleEvidenceNativeCompletion(g, operation, receipt(g)); throw new Error('receipt commit refused'); }))
      .rejects.toThrow('receipt commit refused');
    expect((await store.getSearch(s.tenantId, s.id))!.tasks[0].evidenceUploads![0].nativeCompletion).toBeUndefined();
    await update(s, g => { settleEvidenceNativeCompletion(g, operation, receipt(g)); });
    const grant = (await store.getSearch(s.tenantId, s.id))!.tasks[0].evidenceUploads![0];
    expect(grant.nativeInit?.state).toBe('completed'); expect(grant.nativeCompletion?.version).toBe('123456'); expect(grant.completedAt).toBeUndefined();
  });
  it('holds unknown initialization, retains SQL references and permanently fences new writes', async () => {
    const s = await seed('held'); await update(s, g => { initializeEvidenceNativeUpload(g, randomUUID()); });
    const dependencies = { send: jest.fn(async () => proof()) };
    const result = await new ForensicsTenantPurgeService(db, dependencies as never).purgeTenant(s.tenantId, 'purge-1');
    expect(result).toMatchObject({ ok: false, retryable: true, reason: 'forensics_purge_native_initialization_unknown' });
    expect(await store.getSearch(s.tenantId, s.id)).not.toBeNull();
    await expect(update(s, () => {})).rejects.toThrow();
    await expect(store.saveSearch({ ...s.record, id: 'replacement-held' })).rejects.toThrow();
    expect(dependencies.send).toHaveBeenCalledTimes(1);
  });
  it('refuses uncovered legacy evidence before requesting physical disposal', async () => {
    const s = await seed('legacy');
    // Persisted external legacy references are inspected independently of the grant ledger.
    await db.query(`INSERT INTO forensics_evidence_artifacts (evidence_artifact_id,tenant_id,search_id,task_id,evidence_kind,evidence_key,evidence_json) VALUES ($1,$2,$3,$4,'frame','legacy',$5::jsonb)`,
      [randomUUID(), s.tenantId, s.id, s.taskId, JSON.stringify({ frameUrl: 'https://legacy.invalid/frame.jpg' })]);
    const dependencies = { send: jest.fn(async () => proof()) };
    expect(await new ForensicsTenantPurgeService(db, dependencies as never).purgeTenant(s.tenantId, 'purge-legacy')).toMatchObject({ ok: false, reason: 'forensics_purge_legacy_media_unreconciled' });
    expect(await store.getSearch(s.tenantId, s.id)).not.toBeNull(); expect(dependencies.send).toHaveBeenCalledTimes(1);
  });
  it('erases only the selected graph after exact native terminal disposition and fresh proof', async () => {
    const s = await seed('removed'), other = await seed('other'), attempt = randomUUID(), operation = randomUUID();
    await update(s, g => { initializeEvidenceNativeUpload(g, attempt); issueEvidenceNativeUpload(g, attempt, session(g)); beginEvidenceNativeCompletion(g, operation); settleEvidenceNativeCompletion(g, operation, receipt(g)); });
    const dependencies = { send: jest.fn(async (command: string) => command === 'forensics.evidence.native-dispose' ? { action: 'removed' } : proof()) };
    const result = await new ForensicsTenantPurgeService(db, dependencies as never).purgeTenant(s.tenantId, 'purge-removed');
    expect(result.ok).toBe(true); expect(await store.getSearch(s.tenantId, s.id)).toBeNull(); expect(await store.getSearch(other.tenantId, other.id)).not.toBeNull();
    expect(dependencies.send.mock.calls.filter(call => call[0] === 'tenancy.tenant.purge_authorize_owner')).toHaveLength(2);
    const tenantHash = aiInboxHash(s.tenantId);
    const retained = await db.query<{ native_disposition_journal: Record<string, Array<{ grant: ForensicsEvidenceUploadGrant }>> }>(
      'SELECT native_disposition_journal FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [tenantHash]);
    const snapshot = retained.rows[0].native_disposition_journal['purge-removed'][0].grant;
    expect(snapshot.nativeDisposition).toMatchObject({ state: 'removed', version: '123456' });
    expect(snapshot.nativeCompletion).toMatchObject({ nativeWriteSettled: true, version: '123456' });
    expect(snapshot.objectKey).toBe(s.grant.objectKey);
    expect(snapshot.completedAt).toBeUndefined();
  });
});
