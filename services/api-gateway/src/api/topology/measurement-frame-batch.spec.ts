/** @jest-environment node */
jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('node:perf_hooks', () => ({ performance: { now: () => Date.now() } }));
import { NEVER, of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';
import { DurableMeasurementOutcomeSchema, MeasurementFrameBatchItemSchema, MeasurementFrameBatchSchema } from './measurement-frame-batch';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import type { RequestUser } from '../../auth/types';

const user = { sub: 'worker-a', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls', roles: [], permissions: [], raw: {} } as RequestUser;
const item = (eventId = 'event-a', assignmentId = 'assignment-a') => ({
  frame: { schemaVersion: 2 as const, eventId, sourceInstanceId: 'source-a', sequence: 1,
    occurredAt: '2026-11-02T00:00:00.000Z', emittedAt: '2026-11-02T00:00:00.000Z',
    registryId: 'camera-a', calibrationVersion: 1, projectionSeq: 1, deliveryMode: 'live' as const,
    observations: [{ geometryId: 'geometry-a', measurementBindingId: 'binding-a', bindingRevisionId: 'revision-a',
      bindingHash: `sha256:${'a'.repeat(64)}`, objectClass: 'person' as const, measurementKind: 'occupancy' as const, occupancy: 0 }] },
  workClaim: { version: 1 as const, assignmentId, workGeneration: 1, installationRef: 'installation-a', sessionEpoch: 1, sourceInstanceId: 'source-a' },
});
const fence = (value: ReturnType<typeof item>) => ({ tenantId: 'tenant-a', registryId: value.frame.registryId,
  assignmentId: value.workClaim.assignmentId, measurementBindingIds: ['binding-a'], publisherId: 'worker-a',
  installationRef: 'installation-a', sessionEpoch: 1, sourceInstanceId: 'source-a', workGeneration: 1,
  state: 'active', expiresAt: '2099-01-01T00:00:00.000Z' });
const terminal = (eventId: string, disposition = 'committed', result = 'accepted') => ({
  version: 1, disposition, receipt: { eventId, result },
});
function fixture(send = jest.fn()) {
  const topologySend = jest.fn();
  jest.mocked(createInternalTcpClient).mockReset().mockReturnValueOnce({ send: topologySend } as never).mockReturnValueOnce({ send } as never);
  const authority = { authorize: jest.fn(async (_tenant: string, _camera: string, _bindings: string[], _user: RequestUser, claim: { assignmentId: string }) => ({
    fence: fence(item('ignored', claim.assignmentId)),
  })) };
  return { service: new AiRuleMeasurementsService(authority as never), send, authority };
}

describe('measurement batch boundary', () => {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'batch-fixture-token'; });
  afterAll(() => { if (token === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = token; });
  it('limits envelopes and validates the strict per-item D1 claim', () => {
    expect(MeasurementFrameBatchSchema.safeParse({ version: 1, items: Array(100).fill(item()) }).success).toBe(true);
    expect(MeasurementFrameBatchSchema.safeParse({ version: 1, items: Array(101).fill(item()) }).success).toBe(false);
    expect(MeasurementFrameBatchSchema.safeParse({ version: 1, items: [] }).success).toBe(false);
    expect(MeasurementFrameBatchSchema.safeParse({ version: 1, items: [item()], publisherId: 'forged' }).success).toBe(false);
    expect(MeasurementFrameBatchItemSchema.safeParse({ frame: item().frame }).success).toBe(false);
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...item(), workClaim: { ...item().workClaim, state: 'active' } }).success).toBe(false);
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...item(), assignmentAuthority: fence(item()) }).success).toBe(false);
    const observations = Array.from({ length: 128 }, (_, index) => ({ ...item().frame.observations[0], measurementBindingId: `binding-${index}` }));
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...item(), frame: { ...item().frame, observations } }).success).toBe(true);
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...item(), frame: { ...item().frame, observations: [...observations, observations[0]] } }).success).toBe(false);
  });
  it('refuses header, unauthenticated actors and unbounded direct-service envelopes', async () => {
    const { service, send } = fixture(); const batch = { version: 1 as const, items: [item()] };
    await expect(service.ingestFrameBatch('tenant-a', batch, user, 'forged')).rejects.toMatchObject({ status: 400 });
    for (const principal of [undefined, { ...user, principalType: 'user' }, { ...user, authnMethod: 'bearer' }, { ...user, tenantId: 'tenant-b' }])
      await expect(service.ingestFrameBatch('tenant-a', batch, principal as RequestUser)).rejects.toMatchObject({ status: 403 });
    await expect(service.ingestFrameBatch('tenant-a', { version: 1, items: ['x'.repeat(MEASUREMENT_V2_LIMITS.maxHttpBatchBytes)] }, user)).rejects.toMatchObject({ status: 413 });
    expect(send).not.toHaveBeenCalled();
  });
  it('enforces the exact normalized 5 MiB envelope limit as a defensive service bound', async () => {
    const f = fixture();
    const overhead = Buffer.byteLength(JSON.stringify({ version: 1, items: [''] }));
    const value = 'x'.repeat(MEASUREMENT_V2_LIMITS.maxHttpBatchBytes - overhead);
    const atLimit = { version: 1 as const, items: [value] };
    expect(Buffer.byteLength(JSON.stringify(atLimit))).toBe(MEASUREMENT_V2_LIMITS.maxHttpBatchBytes);
    const result = await f.service.ingestFrameBatch('tenant-a', atLimit, user);
    expect(result.data.results[0].outcome).toEqual({ version: 1, disposition: 'retry', code: 'invalid_item' });
    await expect(f.service.ingestFrameBatch('tenant-a', { version: 1, items: [value + 'x'] }, user))
      .rejects.toMatchObject({ status: 413 });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('preserves order, exact submitted frame and independent terminal dispositions', async () => {
    const rows = [item('event-a'), item('event-b'), item('event-c'), item('event-d')];
    const send = jest.fn().mockReturnValueOnce(of(terminal('event-a')))
      .mockReturnValueOnce(of(terminal('event-b', 'duplicate-committed', 'duplicate')))
      .mockReturnValueOnce(of({ version: 1, disposition: 'rejection-recorded', receipt: { eventId: 'event-c', result: 'rejected', reason: 'schema_invalid' } }))
      .mockReturnValueOnce(of(terminal('event-d', 'conflict-recorded', 'conflict')));
    const f = fixture(send); const snapshot = structuredClone(rows);
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: rows }, user);
    expect(result.data.results.map(row => row.outcome.disposition)).toEqual(['committed', 'duplicate-committed', 'rejection-recorded', 'conflict-recorded']);
    expect(result.data.results.map(row => row.index)).toEqual([0, 1, 2, 3]);
    expect(rows).toEqual(snapshot);
    for (let index = 0; index < rows.length; index++) {
      expect(send.mock.calls[index][0]).toEqual({ cmd: 'analytics.measurement-frame.submit-durable.v1' });
      expect(send.mock.calls[index][1]).toMatchObject({ tenantId: 'tenant-a', publisherId: 'worker-a', body: snapshot[index].frame, assignmentAuthority: fence(rows[index]) });
      expect(f.authority.authorize.mock.calls[index]).toEqual(['tenant-a', 'camera-a', ['binding-a'], user, rows[index].workClaim, 'source-a']);
    }
  });
  it('returns malformed, foreign-tenant and invalid-claim items as retry without touching the owner', async () => {
    const f = fixture(jest.fn().mockReturnValue(of(terminal('event-ok'))));
    const ok = item('event-ok');
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [
      { frame: ok.frame }, { ...item('foreign'), frame: { ...ok.frame, tenantId: 'tenant-b', eventId: 'foreign' } },
      { ...item('mismatch'), workClaim: { ...ok.workClaim, sourceInstanceId: 'other' } }, ok,
    ] }, user);
    expect(result.data.results.map(row => row.outcome.disposition)).toEqual(['retry', 'retry', 'retry', 'committed']);
    expect(result.data.results.slice(0, 3).every(row => row.outcome.disposition === 'retry' && row.outcome.code === 'invalid_item')).toBe(true);
    expect(result.data.results[0].eventId).toBeUndefined();
    expect(f.send).toHaveBeenCalledTimes(1); expect(f.authority.authorize).toHaveBeenCalledTimes(1);
  });
  it.each([
    terminal('wrong-event'), terminal('event-a', 'committed', 'conflict'),
    { ...terminal('event-a'), privateField: 'must-not-escape' }, { version: 1, disposition: 'retry', code: '' },
  ])('refuses malformed, contradictory or mismatched owner outcome', async (outcome) => {
    const f = fixture(jest.fn().mockReturnValue(of(outcome)));
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [item()] }, user);
    expect(result.data.results[0].outcome).toEqual({ version: 1, disposition: 'retry', code: 'owner_commit_unconfirmed' });
    expect(JSON.stringify(result)).not.toContain('must-not-escape');
  });
  it('fails closed if authority is unavailable or does not match the original actor and camera', async () => {
    const f = fixture();
    f.authority.authorize.mockRejectedValueOnce(new Error('private identity endpoint'))
      .mockResolvedValueOnce({ fence: { ...fence(item()), registryId: 'camera-b' } } as never);
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [item('a', 'one'), item('b', 'two')] }, user);
    expect(result.data.results.every(row => row.outcome.disposition === 'retry')).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private identity endpoint'); expect(f.send).not.toHaveBeenCalled();
  });
  it('rejects a valid but oversized normalized frame before any authority or owner work', async () => {
    const huge = item('large');
    const frame = { ...huge.frame, ruleEvidence: Array.from({ length: 16 }, (_, index) => ({
      ruleId: `rule-${index}`, ruleRevisionId: 'revision', measurable: true,
      evidenceRefs: { trackRefIds: Array(128).fill('a'.repeat(128)) },
    })) };
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...huge, frame }).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(frame))).toBeGreaterThan(MEASUREMENT_V2_LIMITS.maxFrameBytes);
    const f = fixture();
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [{ ...huge, frame }] }, user);
    expect(result.data.results[0]).toMatchObject({ eventId: 'large', outcome: { disposition: 'retry', code: 'invalid_item' } });
    expect(f.authority.authorize).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
  it('accepts the exact normalized frame-byte limit and rejects one byte beyond it', async () => {
    const original = item('edge');
    const frame = { ...original.frame, ruleEvidence: Array.from({ length: 16 }, (_, index) => ({
      ruleId: `rule-${index}`, ruleRevisionId: 'revision', measurable: true,
      evidenceRefs: { trackRefIds: Array(128).fill('a'.repeat(128)) },
    })) };
    let excess = Buffer.byteLength(JSON.stringify(frame)) - MEASUREMENT_V2_LIMITS.maxFrameBytes;
    for (const rule of frame.ruleEvidence) for (let index = 0; index < rule.evidenceRefs.trackRefIds.length && excess > 0; index++) {
      const size = Math.min(excess, 127);
      rule.evidenceRefs.trackRefIds[index] = 'a'.repeat(128 - size); excess -= size;
    }
    expect(excess).toBe(0);
    expect(Buffer.byteLength(JSON.stringify(frame))).toBe(MEASUREMENT_V2_LIMITS.maxFrameBytes);
    expect(MeasurementFrameBatchItemSchema.safeParse({ ...original, frame }).success).toBe(true);
    const f = fixture(jest.fn().mockReturnValue(of(terminal('edge'))));
    const accepted = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [{ ...original, frame }] }, user);
    expect(accepted.data.results[0].outcome.disposition).toBe('committed');
    const shortRule = frame.ruleEvidence.find(rule => rule.evidenceRefs.trackRefIds.some(ref => ref.length < 128))!;
    const index = shortRule.evidenceRefs.trackRefIds.findIndex(ref => ref.length < 128);
    shortRule.evidenceRefs.trackRefIds[index] += 'a';
    const oversized = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [{ ...original, frame }] }, user);
    expect(oversized.data.results[0].outcome).toEqual({ version: 1, disposition: 'retry', code: 'invalid_item' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('sanitizes an owner retry and holds later items in the same assignment', async () => {
    const f = fixture(jest.fn().mockReturnValue(of({ version: 1, disposition: 'retry', code: 'private-owner-detail' })));
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [item('a'), item('b')] }, user);
    expect(result.data.results.map(row => row.outcome)).toEqual([
      { version: 1, disposition: 'retry', code: 'owner_retry' },
      { version: 1, disposition: 'retry', code: 'assignment_pending' },
    ]);
    expect(f.send).toHaveBeenCalledTimes(1); expect(JSON.stringify(result)).not.toContain('private-owner-detail');
  });

  it('preserves an approved configuration retry reason without treating it as committed', async () => {
    const f = fixture(jest.fn().mockReturnValue(of({ version: 1, disposition: 'retry', code: 'configuration_stale' })));
    const result = await f.service.ingestFrameBatch('tenant-a', { version: 1, items: [item()] }, user);
    expect(result.data.results[0].outcome).toEqual({ version: 1, disposition: 'retry', code: 'configuration_stale' });
  });

  it('stops an uncertain assignment while allowing another assignment to progress', async () => {
    jest.useFakeTimers();
    try {
      const send = jest.fn().mockReturnValueOnce(NEVER).mockReturnValueOnce(of(terminal('event-c')));
      const f = fixture(send);
      const pending = f.service.ingestFrameBatch('tenant-a', { version: 1, items: [
        item('event-a', 'first'), item('event-b', 'first'), item('event-c', 'other'),
      ] }, user);
      await jest.advanceTimersByTimeAsync(5001);
      const result = await pending;
      expect(result.data.results.map(row => row.outcome)).toEqual([
        { version: 1, disposition: 'retry', code: 'owner_commit_unconfirmed' },
        { version: 1, disposition: 'retry', code: 'assignment_pending' },
        terminal('event-c'),
      ]);
      expect(f.authority.authorize).toHaveBeenCalledTimes(2); expect(send).toHaveBeenCalledTimes(2);
    } finally { jest.useRealTimers(); }
  });
  it('returns unsent work as retry when the 20-second budget expires during authority lookup', async () => {
    jest.useFakeTimers();
    try {
      const f = fixture();
      f.authority.authorize.mockImplementationOnce(async () => new Promise(resolve => setTimeout(() => resolve({ fence: fence(item('a', 'first')) }), 20_000)));
      const pending = f.service.ingestFrameBatch('tenant-a', { version: 1, items: [item('a', 'first'), item('b', 'other')] }, user);
      await jest.advanceTimersByTimeAsync(20_001);
      const result = await pending;
      expect(result.data.results[0].outcome).toMatchObject({ disposition: 'retry' });
      expect(result.data.results[1].outcome).toEqual({ version: 1, disposition: 'retry', code: 'deadline_exceeded' });
      expect(f.send).not.toHaveBeenCalled(); expect(f.authority.authorize).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it('accepts only an owner receipt matching its terminal disposition', () => {
    expect(DurableMeasurementOutcomeSchema.safeParse(terminal('event-a')).success).toBe(true);
    expect(DurableMeasurementOutcomeSchema.safeParse(terminal('event-a', 'duplicate-committed', 'accepted')).success).toBe(false);
  });
});
