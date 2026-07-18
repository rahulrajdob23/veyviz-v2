import {
  pollDashboardReportDelivery,
  requestDashboardReport,
  resolveReportDeliveryVerdict,
} from './report-delivery-status';

describe('resolveReportDeliveryVerdict', () => {
  it('keeps missing, queued, and sending deliveries pending', () => {
    expect(resolveReportDeliveryVerdict([])).toBe('pending');
    expect(resolveReportDeliveryVerdict([{ status: 'queued' }])).toBe('pending');
    expect(resolveReportDeliveryVerdict([{ status: 'sending' }])).toBe('pending');
  });

  it('reports provider acceptance only after every delivery is sent', () => {
    expect(resolveReportDeliveryVerdict([{ status: 'sent' }, { status: 'sent' }])).toBe('accepted');
    expect(resolveReportDeliveryVerdict([{ status: 'sent' }, { status: 'queued' }])).toBe(
      'pending',
    );
  });

  it('reports retry and terminal failure truthfully', () => {
    expect(resolveReportDeliveryVerdict([{ status: 'retry_scheduled' }])).toBe('retrying');
    expect(resolveReportDeliveryVerdict([{ status: 'failed' }])).toBe('failed');
    expect(resolveReportDeliveryVerdict([{ status: 'retry_dead' }])).toBe('failed');
  });
});

describe('dashboard Send Report lifecycle', () => {
  it('posts immediately, returns the report id, and does not perform a recipient preflight', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ reportId: ' report-123 ' }),
    });

    const onQueued = jest.fn();
    const request = requestDashboardReport({
      fetcher,
      payload: { templateId: 'dashboard-summary', delivery: { enabled: true } },
      missingReportIdMessage: 'Report identifier is missing',
      onQueued,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/web-api/reports/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        templateId: 'dashboard-summary',
        delivery: { enabled: true },
      }),
    });
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/reports/recipients'))).toBe(
      false,
    );
    await expect(request).resolves.toBe('report-123');
    expect(onQueued).toHaveBeenCalledWith('report-123');
  });

  it('polls the returned report id and exposes retrying before truthful provider acceptance', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'retry_scheduled' }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'sent' }] }),
      });
    const wait = jest.fn().mockResolvedValue(undefined);
    const onRetrying = jest.fn();
    const onAccepted = jest.fn();
    const onFailed = jest.fn();
    const controller = new AbortController();

    await expect(
      pollDashboardReportDelivery('report/123', {
        fetcher,
        signal: controller.signal,
        delaysMs: [1_000, 2_000],
        wait,
        onRetrying,
        onAccepted,
        onFailed,
      }),
    ).resolves.toBe('accepted');

    expect(wait).toHaveBeenNthCalledWith(1, 1_000, controller.signal);
    expect(wait).toHaveBeenNthCalledWith(2, 2_000, controller.signal);
    expect(fetcher).toHaveBeenNthCalledWith(1, '/web-api/reports/report%2F123/deliveries', {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    expect(onRetrying).toHaveBeenCalledTimes(1);
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('returns a terminal failure without misreporting provider acceptance', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ status: 'retry_dead' }] }),
    });
    const onRetrying = jest.fn();
    const onAccepted = jest.fn();
    const onFailed = jest.fn();

    await expect(
      pollDashboardReportDelivery('report-404', {
        fetcher,
        signal: new AbortController().signal,
        delaysMs: [0],
        wait: jest.fn().mockResolvedValue(undefined),
        onRetrying,
        onAccepted,
        onFailed,
      }),
    ).resolves.toBe('failed');
    expect(onRetrying).not.toHaveBeenCalled();
    expect(onAccepted).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps a pending job tracked after exhausting the initial backoff schedule', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: [] }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'sending' }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'sent' }] }),
      });
    const wait = jest.fn().mockResolvedValue(undefined);

    await expect(
      pollDashboardReportDelivery('report-pending', {
        fetcher,
        signal: new AbortController().signal,
        delaysMs: [10, 20],
        wait,
      }),
    ).resolves.toBe('accepted');

    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([10, 20, 20]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('stops an indefinitely pending tracker only after explicit abort', async () => {
    const controller = new AbortController();
    const fetcher = jest.fn().mockImplementation(async () => {
      controller.abort();
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    });

    await expect(
      pollDashboardReportDelivery('report-abort', {
        fetcher,
        signal: controller.signal,
        delaysMs: [0],
        wait: jest.fn().mockResolvedValue(undefined),
      }),
    ).resolves.toBe('stopped');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
