import { ForensicsStore } from './forensics.store';

describe('ForensicsStore site summary', () => {
  it('returns only aggregate counts and retained-row bounds for the exact camera scope', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          retained_earliest: new Date('2026-09-10T00:00:00.000Z'),
          retained_latest: new Date('2026-09-12T00:00:00.000Z'),
          search_total: '4',
          search_queued: '1',
          search_running: '1',
          search_completed: '1',
          search_failed: '1',
          task_total: '5',
          task_pending: '2',
          task_completed: '2',
          task_failed: '1',
          task_completed_with_results: '1',
          task_completed_without_results: '1',
          result_count: '3',
        },
      ],
    });
    const store = new ForensicsStore({ query } as never);
    const summary = await store.getSiteSummary({
      tenantId: 'tenant-a',
      siteRef: 'site-a',
      cameraRefs: ['camera-a', 'camera-b'],
      from: '2026-09-11T00:00:00.000Z',
      to: '2026-09-12T00:00:00.000Z',
    });

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("source_json ->> 'cameraId' = ANY($3::text[])"),
      [
        'tenant-a',
        'site-a',
        ['camera-a', 'camera-b'],
        '2026-09-11T00:00:00.000Z',
        '2026-09-12T00:00:00.000Z',
      ],
    );
    const sql = query.mock.calls[0]?.[0].replace(/\s+/g, ' ');
    expect(sql).toContain('LEFT JOIN forensics_results r ON r.task_id = t.task_id AND r.tenant_id = $1');
    expect(sql).not.toContain('forensics_search_results');
    expect(summary).toEqual({
      tenantId: 'tenant-a',
      siteRef: 'site-a',
      cameraRefs: ['camera-a', 'camera-b'],
      interval: {
        from: '2026-09-11T00:00:00.000Z',
        to: '2026-09-12T00:00:00.000Z',
      },
      capturedAt: expect.any(String),
      retainedCoverage: {
        earliestEventAt: '2026-09-10T00:00:00.000Z',
        latestEventAt: '2026-09-12T00:00:00.000Z',
        basis: 'retained_search_rows',
        complete: false,
      },
      searches: { total: 4, queued: 1, running: 1, completed: 1, failed: 1 },
      personTasks: {
        total: 5,
        pending: 2,
        completed: 2,
        failed: 1,
        completedWithResults: 1,
        completedWithoutResults: 1,
      },
      resultCount: 3,
    });
    expect(JSON.stringify(summary)).not.toMatch(
      /personName|personId|searchId|taskId|evidence|url/i,
    );
  });

  it('keeps an empty camera list empty and never widens it into a site-wide query', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          retained_earliest: null,
          retained_latest: null,
          search_total: 0,
          search_queued: 0,
          search_running: 0,
          search_completed: 0,
          search_failed: 0,
          task_total: 0,
          task_pending: 0,
          task_completed: 0,
          task_failed: 0,
          task_completed_with_results: 0,
          task_completed_without_results: 0,
          result_count: 0,
        },
      ],
    });
    const store = new ForensicsStore({ query } as never);
    const result = await store.getSiteSummary({
      tenantId: 'tenant-a',
      siteRef: 'all',
      cameraRefs: [],
      from: '2026-09-11T00:00:00.000Z',
      to: '2026-09-12T00:00:00.000Z',
    });
    expect(query.mock.calls[0]?.[1]?.[2]).toEqual([]);
    expect(result.cameraRefs).toEqual([]);
    expect(result.searches.total).toBe(0);
  });
});
