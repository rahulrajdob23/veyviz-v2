import { forensicsPhotoSearchSourceEpoch } from './forensics-ai-source';
import { ForensicsPhotoAiOwner } from './forensics-photo-ai.owner';

describe('photo AI source authority', () => {
  const recording = { tenantId: 'tenant-a', id: 'recording-a', cameraId: 'camera-a', siteId: 'site-a',
    hasMedia: true, vaultKey: 'vault-a', tStart: 1794268800000, tEnd: 1794269400000 };
  const subject = { receipt: { version: 'generation-a' }, verifiedSha256: `sha256:${'a'.repeat(64)}`,
    authority: { policyRevision: 'policy-a' } };
  const sourceEpoch = forensicsPhotoSearchSourceEpoch(recording, { subjectRef: 'subject-a', version: subject.receipt.version,
    sha256: subject.verifiedSha256, policyRevision: subject.authority.policyRevision });
  const request = { capability: 'forensics.photo_subject_search.v1', kind: 'read_investigation',
    requester: { owner: 'forensics', referenceId: 'search-a', generation: 1 }, binding: { tenantId: 'tenant-a', jobId: 'task-a',
      subjectRef: 'subject-a', cameraRef: 'camera-a', scopeRef: 'site-a', scopeKind: 'site', serviceClientId: 'client-a',
      configurationRevision: '1', recipeVersion: 'recipe-a', providerVersion: 'provider-a', modelGeneration: 'model-a', sourceEpoch },
    requestedInterval: { from: new Date(recording.tStart).toISOString(), to: new Date(recording.tEnd).toISOString() } };
  function setup() {
    const search = { tenantId: 'tenant-a', source: { type: 'recording', recordingId: 'recording-a', cameraId: 'camera-a', siteId: 'site-a' },
      requestedBy: { sub: 'operator-a', principalType: 'user' }, tasks: [{ taskId: 'task-a', subjectRef: 'subject-a' }] };
    const subjects = { authorizeSearch: jest.fn().mockResolvedValue(subject) };
    const config = { readCurrentPhotoCapability: jest.fn().mockResolvedValue({ recipeRef: 'recipe-a', providerRef: 'provider-a', modelRef: 'model-a' }) };
    const owner = new ForensicsPhotoAiOwner({ getSearch: jest.fn().mockResolvedValue(search) } as never, subjects as never,
      config as never, { send: jest.fn().mockResolvedValue({ data: recording }) } as never, {} as never, {} as never);
    return { owner, subjects, config };
  }
  it('rechecks the human subject, current config and recording before authorizing', async () => {
    const h = setup();
    await expect(h.owner.authorize(request as never)).resolves.toMatchObject({ subject });
    expect(h.subjects.authorizeSearch).toHaveBeenCalledWith('subject-a', 'recording-a',
      expect.objectContaining({ tenantId: 'tenant-a', principal: expect.objectContaining({ sub: 'operator-a' }) }));
    expect(h.config.readCurrentPhotoCapability).toHaveBeenCalledWith('tenant-a', 'client-a', '1');
  });
  it('rejects a changed subject, scope or source epoch', async () => {
    for (const change of [{ subjectRef: 'other' }, { cameraRef: 'other' }, { sourceEpoch: 'old' }]) {
      await expect(setup().owner.authorize({ ...request, binding: { ...request.binding, ...change } } as never)).rejects.toThrow();
    }
  });
  it('rejects a late result after task cancellation before subject or storage effects', async () => {
    const subjectStore = { assertReadyTx: jest.fn() };
    const owner = new ForensicsPhotoAiOwner({ getSearchForUpdateTx: jest.fn().mockResolvedValue({ tenantId: 'tenant-a',
      source: { type: 'recording', recordingId: 'recording-a', cameraId: 'camera-a', siteId: 'site-a' },
      requestedBy: { sub: 'operator-a', principalType: 'user' },
      tasks: [{ taskId: 'task-a', subjectRef: 'subject-a', internalStatus: 'cancelled' }] }) } as never,
      {} as never, {} as never, {} as never, subjectStore as never, {} as never);
    await expect(owner.apply(request as never, {} as never, {} as never)).rejects.toThrow('changed before result commit');
    expect(subjectStore.assertReadyTx).not.toHaveBeenCalled();
  });
  it('rejects photo result facts outside the bound subject, camera and evidence set', async () => {
    const h = setup(), capturedAt = new Date(recording.tStart + 1000).toISOString();
    const match = { id: 'match-a', subjectRef: 'subject-a', cameraId: 'camera-a', capturedAt, confidence: 0.8, evidenceRef: 'evidence-a' };
    const boundary = { status: 'completed', coverageState: 'complete', observedInterval: request.requestedInterval,
      completeThrough: request.requestedInterval.to, evidenceRefs: ['evidence-a'] };
    for (const changed of [{ ...match, subjectRef: 'other' }, { ...match, cameraId: 'other' }, { ...match, evidenceRef: 'other' }]) {
      await expect(h.owner.validate(request as never, { boundary, facts: { schemaVersion: 'veyviz.forensics.photo-search-result.v1', matches: [changed] } } as never)).rejects.toThrow('outside');
    }
    await expect(h.owner.validate(request as never, { boundary, facts: { schemaVersion: 'veyviz.forensics.photo-search-result.v1', matches: [match] } } as never)).resolves.toBeUndefined();
  });
});
