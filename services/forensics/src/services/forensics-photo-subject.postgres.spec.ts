import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { FORENSICS_DB_MIGRATIONS } from '../persistence/forensics-migrations';
import { openForensicsCloudFixture } from '../persistence/forensics-test-fixture';
import { aiInboxHash } from './ai-inbox.store';
import { initializePhotoSubject, issuePhotoSubject, reservePhotoSubject } from './forensics-photo-subject';
import { ForensicsPhotoSubjectStore } from './forensics-photo-subject.store';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';

describe('photo subject durable owner', () => {
  const schema = `photo_subject_${randomBytes(12).toString('hex')}`;
  let admin: Pool, pool: Pool, store: ForensicsPhotoSubjectStore, db: ForensicsDbService, created = false;
  beforeAll(async () => {
    admin = await openForensicsCloudFixture();
    await admin.query(`CREATE SCHEMA "${schema}"`); created = true;
    pool = new Pool({ connectionString: process.env.FORENSICS_TEST_POSTGRES_URL, max: 4, options: `-c search_path=${schema}` });
    for (const migration of FORENSICS_DB_MIGRATIONS) for (const statement of migration.statements) await pool.query(statement);
    db = new ForensicsDbService(); (db as unknown as { pool: Pool }).pool = pool;
    store = new ForensicsPhotoSubjectStore(db);
  }, 60_000);
  afterAll(async () => { if (pool) await pool.end(); if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`); if (admin) await admin.end(); });

  const input = { subjectRef: 'subject-a', requestId: 'request-a', tenantId: 'tenant-a', actorId: 'user-a',
    recordingId: 'recording-a', cameraId: 'camera-a', createdAt: 100, authorizationDeclared: true, content: { contentType: 'image/jpeg' as const,
      byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' } };
  const policy = { tenantId: 'tenant-a', actorId: 'user-a', recordingId: 'recording-a', cameraId: 'camera-a',
    purpose: 'recording_photo_search' as const, policyRevision: '1', authorizationRef: 'consent-1', authorizationRevision: 'consent-r1', authorizationValidUntil: 5_000,
    authorizationMethod: 'operator_declared' as const, authorizationAt: 100,
    retentionPolicyRef: 'retention-1', retentionDays: 1, retentionUntil: 86_400_100, uploadExpiresAt: 1_000,
    storageBindingId: 'storage-1', storageBindingRevision: 'revision-1', bucket: 'private-evidence',
    objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo' };

  it('serializes idempotent reservations and native initialization without crossing actor or tenant scope', async () => {
    await pool.query('INSERT INTO forensics_photo_policies (tenant_id,revision,config_json,actor_id) VALUES ($1,1,$2::jsonb,$3)',
      ['tenant-a', JSON.stringify({ enabled: true, purpose: policy.purpose, authorizationMode: policy.authorizationMethod, retentionDays: 1, uploadTtlMs: 900,
        retentionPolicyRef: policy.retentionPolicyRef, storageBindingId: policy.storageBindingId,
        storageBindingRevision: policy.storageBindingRevision, bucket: policy.bucket }), 'admin']);
    const subject = reservePhotoSubject(input, policy, 100);
    const results = await Promise.all([store.reserve(subject), store.reserve(subject)]);
    expect(results[0]).toEqual(results[1]);
    expect((await store.findByRequest('tenant-a', 'user-a', 'request-a'))?.request.subjectRef).toBe('subject-a');
    await expect(store.findByRequest('tenant-a', 'user-b', 'request-a')).rejects.toThrow('unavailable');
    expect(await store.findByRequest('tenant-b', 'user-a', 'request-a')).toBeUndefined();
    const changes = await Promise.allSettled([store.update('tenant-a', 'user-a', 'subject-a', value => initializePhotoSubject(value, randomUUID(), policy, 100), true),
      store.update('tenant-a', 'user-a', 'subject-a', value => initializePhotoSubject(value, randomUUID(), policy, 100), true)]);
    expect(changes.filter(value => value.status === 'fulfilled')).toHaveLength(1);
    expect(changes.filter(value => value.status === 'rejected')).toHaveLength(1);
    await expect(store.update('tenant-a', 'user-b', 'subject-a', () => undefined)).rejects.toThrow('unavailable');
    await pool.query('INSERT INTO forensics_photo_policies (tenant_id,revision,config_json,actor_id) VALUES ($1,2,$2::jsonb,$3)',
      ['tenant-a', JSON.stringify({ enabled: false }), 'admin']);
    await expect(store.get('tenant-a', 'user-a', 'subject-a', true)).rejects.toThrow('no longer current');
    await pool.query('INSERT INTO forensics_ai_tenant_fences (tenant_hash) VALUES ($1)', [aiInboxHash('tenant-a')]);
    await expect(store.findByRequest('tenant-a', 'user-a', 'request-a')).rejects.toThrow('fenced');
  });

  it('purges an issued subject only after native abort and deletion proof, retaining a disposition journal', async () => {
    const req = { ...input, tenantId: 'tenant-b', subjectRef: 'subject-b', requestId: 'request-b' };
    const auth = { ...policy, tenantId: 'tenant-b', objectKey: 'tenants/tenant-b/forensics/uploads/subjects/subject-b/photo' };
    const subject = reservePhotoSubject(req, auth, 100), attemptId = randomUUID(), sessionHash = 'sha256:' + 'b'.repeat(64);
    initializePhotoSubject(subject, attemptId, auth, 100);
    issuePhotoSubject(subject, attemptId, { version: 1, protocol: 'gcs-resumable-v1', bindingHash: subject.bindingHash,
      sessionHash, targetHash: 'sha256:' + 'c'.repeat(64), nonce: randomUUID() }, auth, 100);
    await pool.query('INSERT INTO forensics_photo_subjects (tenant_id,subject_ref,request_id,actor_id,record_json) VALUES ($1,$2,$3,$4,$5::jsonb)',
      ['tenant-b', req.subjectRef, req.requestId, req.actorId, JSON.stringify(subject)]);
    const send = jest.fn(async (command: string, body: any) => command === 'tenancy.tenant.purge_authorize_owner'
      ? { allowed: true, authorizedUntil: Date.now() + 10000 }
      : body.action === 'abort' ? { action: 'aborted', nativeAbort: { nativeWriteSettled: true, protocol: 'gcs-resumable-v1',
          bindingHash: subject.bindingHash, sessionHash, outcome: 'aborted' } } : { action: 'missing' });
    const purger = new ForensicsTenantPurgeService(db, { send } as never);
    await expect(purger.purgeTenant('tenant-b', 'purge-b')).resolves.toMatchObject({ ok: true, deleted: { forensicsPhotoSubjects: 1 } });
    const actions = send.mock.calls.filter(([command]) => command === 'forensics.photo.native-dispose').map(([, body]) => body.action);
    expect(actions).toEqual(['abort', 'delete']);
    const fence = await pool.query('SELECT native_disposition_journal FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [aiInboxHash('tenant-b')]);
    expect(fence.rows[0].native_disposition_journal['purge-b'][0]).toMatchObject({ photoSubjectRef: 'subject-b', bindingHash: subject.bindingHash });
  });

  it('holds and retains the fence when native initialization outcome is unknown', async () => {
    const req = { ...input, tenantId: 'tenant-c', subjectRef: 'subject-c', requestId: 'request-c' };
    const auth = { ...policy, tenantId: 'tenant-c', objectKey: 'tenants/tenant-c/forensics/uploads/subjects/subject-c/photo' };
    const subject = reservePhotoSubject(req, auth, 100); initializePhotoSubject(subject, randomUUID(), auth, 100);
    await pool.query('INSERT INTO forensics_photo_subjects (tenant_id,subject_ref,request_id,actor_id,record_json) VALUES ($1,$2,$3,$4,$5::jsonb)',
      ['tenant-c', req.subjectRef, req.requestId, req.actorId, JSON.stringify(subject)]);
    const send = jest.fn(async (_command: string, _body: unknown) => ({ allowed: true, authorizedUntil: Date.now() + 10000 }));
    await expect(new ForensicsTenantPurgeService(db, { send } as never).purgeTenant('tenant-c', 'purge-c'))
      .resolves.toMatchObject({ ok: false, reason: 'forensics_photo_subject_native_initialization_unknown', retryable: true });
    expect((await pool.query('SELECT 1 FROM forensics_photo_subjects WHERE tenant_id=$1', ['tenant-c'])).rows).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [aiInboxHash('tenant-c')])).rows).toHaveLength(1);
    expect(send.mock.calls.every(([command]) => command === 'tenancy.tenant.purge_authorize_owner')).toBe(true);
  });
});
