import { ForensicsDispatchOutboxStore } from './forensics-outbox.store';

describe('photo dispatch claim identity', () => {
  const now = '2026-09-11T08:00:00.000Z';
  const binding = { tenantId: 'tenant-a', connectorAgentId: 'agent-1', serviceClientId: 'client-1',
    associationVersion: 1, jobId: 'task-1', cameraRef: 'camera-1', scopeRef: 'site-1', scopeKind: 'site',
    subjectRef: 'subject-1', sourceEpoch: 'epoch-1', configurationRevision: 'config-1',
    recipeVersion: 'recipe-1', providerVersion: 'provider-1', modelGeneration: 'model-1' };
  const aiRequest = { schemaVersion: 'veyviz.ai-job.v1.target', requestId: 'request-1', kind: 'read_investigation', binding,
    capability: 'forensics.photo_subject_search.v1', requestedInterval: { from: now, to: '2026-09-11T08:30:00.000Z' },
    createdAt: now, deadlineAt: '2026-09-11T09:00:00.000Z', priority: 1, costBudget: { maxRuntimeMs: 60000 },
    requester: { owner: 'forensics', referenceId: 'search-1', generation: 1 } };
  const row = () => ({ outbox_id: 'outbox-1', tenant_id: 'tenant-a', search_id: 'search-1', task_id: 'task-1',
    person_id: null, subject_ref: 'subject-1', status: 'processing', attempt_count: 1, max_attempts: 3,
    created_at: now, updated_at: now, next_attempt_at: now, lease_until: null, last_attempt_at: null,
    accepted_at: null, completed_at: null, external_job_id: null, last_error: null,
    request_json: { target: 'ai_inbox', subjectKind: 'photo', subjectRef: 'subject-1', tenantId: 'tenant-a',
      searchId: 'search-1', taskId: 'task-1', source: { type: 'recording', recordingId: 'recording-1' }, aiRequest } });
  function store(value: unknown) {
    const query = jest.fn().mockResolvedValue({ rows: [value] });
    return new ForensicsDispatchOutboxStore({ transaction: async (fn: (client: unknown) => unknown) => fn({ query }) } as never, {} as never);
  }
  it('claims a photo subject without constructing a person', async () => {
    const [claimed] = await store(row()).claimDueDispatches(1);
    expect(claimed.subjectRef).toBe('subject-1');
    expect(claimed.personId).toBeUndefined();
    expect(claimed.request).not.toHaveProperty('person');
  });
  it('rejects changed subject, tenant or capability bindings', async () => {
    const original = row();
    const cases = [
      { ...original, subject_ref: 'other' },
      { ...original, person_id: 'person-1' },
      { ...original, request_json: { ...original.request_json, aiRequest: { ...aiRequest, capability: 'forensics.face_search.v1' } } },
      { ...original, request_json: { ...original.request_json, aiRequest: { ...aiRequest, binding: { ...binding, tenantId: 'other' } } } },
    ];
    for (const item of cases) await expect(store(item).claimDueDispatches(1)).rejects.toThrow();
  });
});
