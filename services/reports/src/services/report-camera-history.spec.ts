import { buildReportCameraHistory, type ReportCameraHistoryEvent } from './report-camera-history';

const scope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 1000, to: 11000 };
const capturedAt = '2026-10-30T00:00:00Z';
const event = (changes: Partial<ReportCameraHistoryEvent> = {}): ReportCameraHistoryEvent => ({
  id: 'e1', tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'camera-a', dimension: 'connectivity',
  kind: 'transition', at: 3000, state: 'offline', source: 'camera-owner.history.v1', ...changes,
});

describe('report camera history', () => {
  it('clips and unions state intervals only under complete owner coverage', () => {
    const history = buildReportCameraHistory({ scope, capturedAt,
      events: [event(), event({ id: 'e2', at: 7000, state: 'online' })],
      coverage: [{ cameraId: 'camera-a', dimension: 'connectivity', from: 0, to: 12000,
        stateAtStart: 'online', source: 'camera-owner.history.v1' }],
    });
    const connection = history.cameras[0].dimensions[0];
    expect(connection.durationsMs).toEqual({ online: 6000, offline: 4000 });
    expect(connection.unknownMs).toBe(0);
    expect(history.cameras[0].dimensions[2].durationsMs.confirmed).toBeUndefined();
  });

  it('retains observed tamper spans without claiming continuous tamper duration or recovery', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [event({
      dimension: 'tamper', kind: 'detection', state: 'suspected', at: 2000, endAt: 6000,
      closeReason: 'schedule_ended',
    })] });
    const tamper = history.cameras[0].dimensions[2];
    expect(tamper.durationsMs).toEqual({});
    expect(tamper.unknownMs).toBe(10000);
    expect(tamper.detections).toEqual([expect.objectContaining({ from: 2000, to: 6000, state: 'suspected', closeReason: 'schedule_ended' })]);
    expect(tamper.detections[0].lifecycle).toBe('unknown');
    expect(history.status).toBe('partial');
  });

  it('keeps explicit incident closure separate from physical state recovery', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [event({
      dimension: 'tamper', kind: 'detection', state: 'suspected', at: 0, endAt: 15000,
      lifecycle: 'closed', closeReason: 'configuration_changed',
    })] });
    const tamper = history.cameras[0].dimensions[2];
    expect(tamper.detections[0]).toEqual(expect.objectContaining({ lifecycle: 'closed', clippedStart: true, clippedEnd: true }));
    expect(tamper.durationsMs.clear).toBeUndefined();
    expect(tamper.unknownMs).toBe(10000);
  });

  it('does not infer a continuous state from transitions without coverage', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [event()] });
    expect(history.cameras[0].dimensions[0].unknownMs).toBe(10000);
    expect(history.cameras[0].dimensions[0].durationsMs).toEqual({});
    expect(history.status).toBe('unavailable');
  });

  it('does not double-count overlapping coverage and preserves conflicting intervals as unknown', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [], coverage: [
      { cameraId: 'camera-a', dimension: 'connectivity', from: 0, to: 7000, stateAtStart: 'online', source: 'owner-a' },
      { cameraId: 'camera-a', dimension: 'connectivity', from: 5000, to: 12000, stateAtStart: 'offline', source: 'owner-b' },
    ] });
    const connection = history.cameras[0].dimensions[0];
    expect(connection.durationsMs).toEqual({ online: 4000, offline: 4000 });
    expect(connection.unknownMs).toBe(2000);
    expect(connection.knownMs + connection.unknownMs).toBe(scope.to - scope.from);
  });

  it('rejects foreign scope, reversed time and conflicting event identities', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [event(),
      event({ state: 'online' }), event({ id: 'other-tenant', tenantId: 'tenant-b' }),
      event({ id: 'bad-time', kind: 'detection', endAt: 1000 }),
    ] });
    expect(history.rejectedEvents).toBe(3);
    expect(history.cameras[0].dimensions[0].durationsMs).toEqual({});
  });

  it('treats conflicting simultaneous transitions as unknown until a later definite transition', () => {
    const history = buildReportCameraHistory({ scope, capturedAt,
      events: [event(), event({ id: 'e2', state: 'online' }), event({ id: 'e3', at: 8000, state: 'online' })],
      coverage: [{ cameraId: 'camera-a', dimension: 'connectivity', from: 1000, to: 11000,
        stateAtStart: 'online', source: 'camera-owner.history.v1' }],
    });
    expect(history.cameras[0].dimensions[0].unknownMs).toBe(5000);
    expect(history.cameras[0].dimensions[0].durationsMs).toEqual({ online: 5000 });
  });

  it('keeps missing history unavailable instead of a zero-duration health claim', () => {
    const history = buildReportCameraHistory({ scope, capturedAt, events: [] });
    expect(history.status).toBe('unavailable');
    expect(history.cameras[0].dimensions.every(row => row.unknownMs === 10000 && Object.keys(row.durationsMs).length === 0)).toBe(true);
  });
});
