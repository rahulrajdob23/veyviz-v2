import { RecordingRetentionPolicyService } from './recording-retention-policy.service';

describe('RecordingRetentionPolicyService future-only authority', () => {
  const policy = { tenantId: 'tenant-A', cameraId: 'resource-A', revision: 4, enabled: true, retentionMs: 1000, effectiveFrom: new Date(5000) };
  const fixture = () => {
    const policies = { findOne: jest.fn(() => ({ sort: () => ({ lean: () => ({ exec: async () => policy }) }) })),
      create: jest.fn(async value => value) };
    const authorizer = { assertAllowed: jest.fn(async () => undefined) };
    return { policies, authorizer, service: new RecordingRetentionPolicyService(policies as never, authorizer as never) };
  };
  it('does not bind delayed old captures, zero clocks or future clocks', async () => {
    const { service } = fixture();
    expect(await service.bindNewCapture('tenant-A', 'resource-A', 0, 2000)).toEqual({});
    expect(await service.bindNewCapture('tenant-A', 'resource-A', 4000, 6000)).toEqual({});
    expect(await service.bindNewCapture('tenant-A', 'resource-A', Date.now() + 1000, Date.now() + 2000)).toEqual({});
  });
  it('derives the exact retain-until from capture end, never signed URL expiry', async () => {
    const { service } = fixture();
    expect(await service.bindNewCapture('tenant-A', 'resource-A', 5000, 6000)).toEqual(expect.objectContaining({ retentionPolicyRevision: 4, retainUntil: new Date(7000) }));
  });
  it('creates only the next immutable revision after current explicit configuration authorization', async () => {
    const { service, authorizer, policies } = fixture();
    const actor = { principalId: 'human-A', assertion: 'proof', authorizedUntil: Date.now() + 29_000 };
    const result = await service.configure('tenant-A', 'resource-A', { expectedRevision: 4, enabled: true, retentionMs: 2000 }, actor);
    expect(authorizer.assertAllowed).toHaveBeenCalledWith('tenant-A', 'resource-A', actor, 'recording.retention.configure');
    expect(policies.create).toHaveBeenCalledWith(expect.objectContaining({ revision: 5, configuredBy: 'human-A', retentionMs: 2000 }));
    expect(result.appliesTo).toBe('future_captures');
    expect(JSON.stringify(policies.create.mock.calls)).not.toContain('proof');
  });
  it('refuses concurrent policy revisions and never rewrites the old version', async () => {
    const { service, policies } = fixture();
    await expect(service.configure('tenant-A', 'resource-A', { expectedRevision: 3, enabled: false }, { principalId: 'human-A', assertion: 'proof', authorizedUntil: Date.now() + 29_000 })).rejects.toThrow('changed');
    expect(policies.create).not.toHaveBeenCalled();
  });
});
