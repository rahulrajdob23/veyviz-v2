import { clearDrawingCheckpoint, drawingCheckpointMatches, drawingCheckpointStateSchema, DRAWING_CHECKPOINT_KEY, DRAWING_CHECKPOINT_TTL, readDrawingCheckpoint, writeDrawingCheckpoint } from './drawing-checkpoint';

describe('tab-local Drawing checkpoint', () => {
  const scope = { user: 'owner', tenant: 'tenant-a', camera: 'camera-2', site: 'site-a' };
  const state = {
    rois: [{ id: 'line-a', type: 'line', name: 'Unsaved line', points: [{ x: 0.2, y: 0.4 }, { x: 0.5, y: 0.7 }] }],
    drawingRuleSet: null, selectedRoiId: 'line-a', selectedCanonicalRuleId: null, polygonName: 'Unsaved line',
    criteriaAlertTypeKey: '', criteriaSeverity: 'medium', scheduleMode: 'always_active', scheduleStartLocal: '09:00', scheduleEndLocal: '21:00', scheduleDays: ['mon'],
    queueDepthThreshold: 10, crowdThreshold: 25, queueAlertMode: 'queue', dwellThresholdSeconds: 30, minTrackConfidence: 0.7, presenceThreshold: 1,
    contributesToOccupancy: false, contributesToAnalytics: true, gateFlowRole: 'bidirectional', automationAllowed: false, queueDrafts: [],
  };
  const valid = (value: unknown): value is typeof state => drawingCheckpointStateSchema.safeParse(value).success;
  let data: Map<string, string>;
  let storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  beforeEach(() => {
    data = new Map();
    storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); } };
  });
  it('offers the exact state without replaying any network operation', () => {
    expect(writeDrawingCheckpoint(storage, scope, state, [{ x: 0.3, y: 0.5 }], 100)).toBe(true);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toEqual({ scope, state, points: [{ x: 0.3, y: 0.5 }] });
    expect(drawingCheckpointMatches(scope, scope, true)).toBe(true);
  });
  it.each(['user', 'tenant'] as const)('deletes a checkpoint owned by a different %s', key => {
    writeDrawingCheckpoint(storage, scope, state, [], 100);
    expect(readDrawingCheckpoint(storage, { ...scope, [key]: 'different' }, valid, 101)).toBeNull();
    expect(data.has(DRAWING_CHECKPOINT_KEY)).toBe(false);
  });
  it.each(['camera', 'site'] as const)('requires the current authorized %s', key => {
    expect(drawingCheckpointMatches(scope, { ...scope, [key]: 'different' }, true)).toBe(false);
    expect(drawingCheckpointMatches(scope, scope, false)).toBe(false);
  });
  it.each([100 + DRAWING_CHECKPOINT_TTL, 99])('deletes an expired or future checkpoint at %s', now => {
    writeDrawingCheckpoint(storage, scope, state, [], 100);
    expect(readDrawingCheckpoint(storage, scope, valid, now)).toBeNull();
    expect(data.has(DRAWING_CHECKPOINT_KEY)).toBe(false);
  });
  it('clears on explicit discard/save and rejects malformed state', () => {
    writeDrawingCheckpoint(storage, scope, state, [], 100);
    clearDrawingCheckpoint(storage);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
    data.set(DRAWING_CHECKPOINT_KEY, '{bad json');
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
    writeDrawingCheckpoint(storage, scope, { unexpected: true }, [], 100);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
  });
  it('allows authentication to proceed if browser storage is unavailable or full', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(writeDrawingCheckpoint(broken, scope, state, [])).toBe(false);
    expect(readDrawingCheckpoint(broken, scope, valid)).toBeNull();
    expect(() => clearDrawingCheckpoint(broken)).not.toThrow();
    expect(writeDrawingCheckpoint(null, scope, state, [])).toBe(false);
  });
  it('rejects credential/frame fields and malformed geometry rather than restoring them', () => {
    writeDrawingCheckpoint(storage, scope, { ...state, accessToken: 'untrusted' }, [], 100);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
    writeDrawingCheckpoint(storage, scope, { ...state, capturedFrame: { imageBase64: 'untrusted' } }, [], 100);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
    writeDrawingCheckpoint(storage, scope, { ...state, rois: [{ id: 'bad', type: 'line', points: 'bad' }] }, [], 100);
    expect(readDrawingCheckpoint(storage, scope, valid, 101)).toBeNull();
  });
  it('rejects a reassigned email holder with a different subject and a missing subject', () => {
    writeDrawingCheckpoint(storage, scope, state, [], 100);
    expect(readDrawingCheckpoint(storage, { user: 'new-subject', tenant: scope.tenant }, valid, 101)).toBeNull();
    writeDrawingCheckpoint(storage, scope, state, [], 100);
    expect(readDrawingCheckpoint(storage, { user: '', tenant: scope.tenant }, valid, 101)).toBeNull();
  });
  it('permits retry of the same snapshot after a transient storage write failure', () => {
    const setItem = jest.fn().mockImplementationOnce(() => { throw new Error('temporary failure'); }).mockImplementation((key, value) => data.set(key, value));
    const retryable = { ...storage, setItem };
    expect(writeDrawingCheckpoint(retryable, scope, state, [], 100)).toBe(false);
    expect(writeDrawingCheckpoint(retryable, scope, state, [], 101)).toBe(true);
    expect(readDrawingCheckpoint(retryable, scope, valid, 102)?.state).toEqual(state);
    expect(setItem).toHaveBeenCalledTimes(2);
  });
});
