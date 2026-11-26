import { clearOperationsDecision, decideOperationsException, prepareOperationsDecision, prepareOperationsTask,
  prepareOperationsTaskPolicy, prepareRoleQueueAck, readPendingOperationsTask, readOperationsAlertTriage,
  readOperationsTaskPolicy, saveOperationsTaskPolicy, type OperationsLedgerEvent, type OperationsTaskPolicy,
} from './operations-ledger';
import { AUTHENTICATED_SCOPE_HEADER } from './authenticated-scope';

describe('versioned Ledger decisions', () => {
  const event = { id: 'event/1', tenantId: 'tenant-a', version: 4 } as OperationsLedgerEvent;
  beforeEach(() => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } });
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { randomUUID: jest.fn()
      .mockReturnValueOnce('00112233-4455-4677-8899-aabbccddeeff')
      .mockReturnValueOnce('11112233-4455-4677-8899-aabbccddeeff') } });
  });
  it('retains the same identity and version after an uncertain failure, and blocks a different decision', async () => {
    const first = prepareOperationsDecision(event, 'authorized');
    global.fetch = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response);
    await expect(decideOperationsException(event.id, first)).rejects.toThrow('network');
    const retry = prepareOperationsDecision({ ...event, version: 5 }, 'authorized');
    expect(retry).toEqual(first);
    expect(() => prepareOperationsDecision(event, 'resolved')).toThrow();
    await decideOperationsException(event.id, retry);
    expect(global.fetch).toHaveBeenLastCalledWith('/web-api/operations-ledger/v2/exceptions/event%2F1/decision', expect.objectContaining({ method: 'POST', body: JSON.stringify(first) }));
    clearOperationsDecision(event);
    expect(prepareOperationsDecision({ ...event, version: 5 }, 'resolved')).toEqual(expect.objectContaining({ expectedVersion: 5, commandId: '11112233-4455-4677-8899-aabbccddeeff' }));
  });
  it('refuses to manufacture an event version', () => {
    expect(() => prepareOperationsDecision({ ...event, version: undefined }, 'resolved')).toThrow('version');
  });
  it('retains an uncertain task command for explicit retry even after the event version changes', () => {
    const first = prepareOperationsTask(event, 'resolve', undefined, { recordingId: 'existing' });
    expect(readPendingOperationsTask({ ...event, version: 5 })).toEqual(first);
    expect(prepareOperationsTask({ ...event, version: 5 }, 'resolve', undefined, { recordingId: 'existing' })).toEqual(first);
    expect(() => prepareOperationsTask(event, 'verify', undefined, { recordingId: 'existing' })).toThrow();
  });
  it('reuses an uncertain role acknowledgement but isolates another actor', () => {
    const item = { id: 'queue-a', event, createdAt: '2026-11-03T00:00:00Z' };
    const first = prepareRoleQueueAck(item, 'actor-a');
    expect(prepareRoleQueueAck({ ...item, event: { ...event, version: 5 } }, 'actor-a')).toEqual(first);
    const other = prepareRoleQueueAck(item, 'actor-b');
    expect(other.key).not.toBe(first.key);
    expect(other.body.commandId).not.toBe(first.body.commandId);
  });
  it('keeps the original policy command and expected revision while its outcome is uncertain', () => {
    const policy = { attendanceDueMs: 60000, acceptanceDueMs: 1001, reminderMs: 2000, escalationRoleId: 'role-a', transitionRoles: {}, evidenceKinds: {} } as Omit<OperationsTaskPolicy, 'revision'>;
    const raw = prepareOperationsTaskPolicy('tenant-and-actor', 'previous', policy);
    expect(JSON.parse(raw)).toMatchObject({ expectedRevision: 'previous', policy, commandId: '00112233-4455-4677-8899-aabbccddeeff' });
    expect(JSON.parse(raw)).not.toHaveProperty('workflowId');
    expect(sessionStorage.getItem('tenant-and-actor')).toBe(raw);
    expect(() => prepareOperationsTaskPolicy('tenant-and-actor', 'newer', policy)).toThrow('pending');
  });

  it('reads and updates only the named workflow under the same authenticated scope and revision', async () => {
    const workflow = { id: 'front/desk', name: 'Front desk', cameraIds: ['camera-a'] };
    const policy = { attendanceDueMs: 60000, escalationRoleId: 'lead',
      transitionRoles: { accept: ['guard'], attend: ['guard'], resolve: ['lead'], assign: ['dispatcher'] },
      evidenceKinds: {} } as Omit<OperationsTaskPolicy, 'revision'>;
    const key = 'tenant-and-actor:front-desk';
    expect(() => prepareOperationsTaskPolicy(key, null, policy, workflow)).toThrow('revision');
    const body = JSON.parse(prepareOperationsTaskPolicy(key, 'revision-4', policy, workflow));
    expect(body).toMatchObject({ expectedRevision: 'revision-4', workflowId: workflow.id,
      name: workflow.name, cameraIds: workflow.cameraIds, policy });
    const originalFetch = global.fetch;
    const result = (data: object) => ({ ok: true, status: 200, json: async () => data });
    try {
      const fetcher = jest.fn()
        .mockResolvedValueOnce(result({ workflow, policy: { ...policy, revision: 'revision-4' } }))
        .mockResolvedValueOnce(result({ workflow, policy: body.policy }))
        .mockResolvedValueOnce(result({ workflow: { ...workflow, id: 'foreign' }, policy: body.policy }));
      global.fetch = fetcher;
      await expect(readOperationsTaskPolicy('scope-a', workflow.id)).resolves.toMatchObject({ workflow });
      expect(fetcher).toHaveBeenNthCalledWith(1, '/web-api/operations-ledger/v1/task-policy?workflowId=front%2Fdesk',
        expect.objectContaining({ headers: expect.objectContaining({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' }) }));
      await expect(saveOperationsTaskPolicy(body, 'scope-a')).resolves.toMatchObject({ workflow });
      expect(fetcher).toHaveBeenNthCalledWith(2, '/web-api/operations-ledger/v1/task-policy', expect.objectContaining({
        method: 'PUT', body: JSON.stringify(body), headers: expect.objectContaining({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' }),
      }));
      await expect(saveOperationsTaskPolicy(body, 'scope-a')).rejects.toMatchObject({ status: 503 });
    } finally { global.fetch = originalFetch; }
  });
});


describe('scoped Alerts triage audit', () => {
  it('reads verified opening provenance while rejecting unrelated fields', async () => {
    const originalFetch = global.fetch;
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'registry-a', openingAlertId: 'alert-a', sourceEventId: 'event-a' };
    const item = { tenantId: 'tenant-a', transitionId: 'transition-a', incidentId: 'incident-a', cameraId: 'camera-a', triageStatus: 'acknowledged', previousTriageStatus: 'new', triageVersion: 1, occurredAt: 1, actorId: 'actor-a', opening };
    const response = (value: unknown) => ({ ok: true, status: 200, json: async () => ({ items: [value], latest: value, total: 1, generatedAt: 1 }) });
    try {
      global.fetch = jest.fn().mockResolvedValueOnce(response(item)).mockResolvedValueOnce(response({ ...item, untrustedField: true })) as jest.Mock;
      const result = await readOperationsAlertTriage('tenant-and-actor', 'incident-a');
      expect(result.items[0].opening).toEqual(opening);
      await expect(readOperationsAlertTriage('tenant-and-actor', 'incident-a')).rejects.toThrow();
    } finally { global.fetch = originalFetch; }
  });
});
