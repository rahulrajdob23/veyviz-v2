import { MobilePriorityService } from './mobile-priority.service';

describe('MobilePriorityService', () => {
  it('scores critical recent alerts into the critical band', () => {
    const service = new MobilePriorityService();

    const result = service.score(
      {
        severity: 'critical',
        status: 'open',
        createdAt: 1_000,
      },
      1_000 + 60_000,
    );

    expect(result.score).toBeGreaterThanOrEqual(100);
    expect(result.band).toBe('critical');
    expect(result.reasons).toEqual(
      expect.arrayContaining(['critical_alert', 'recent_activity']),
    );
  });

  it('does not let resolved stale items outrank active work', () => {
    const service = new MobilePriorityService();

    const result = service.score(
      {
        severity: 'medium',
        status: 'resolved',
        createdAt: 1_000,
      },
      1_000 + 48 * 60 * 60 * 1000,
    );

    expect(result.score).toBeLessThan(40);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['resolved_or_acknowledged', 'stale_activity']),
    );
  });

  it('prioritizes offline cameras without requiring alert data', () => {
    const service = new MobilePriorityService();

    const result = service.score({ cameraStatus: 'offline' });

    expect(result.band).toBe('medium');
    expect(result.reasons).toContain('camera_offline_or_critical');
  });
});

