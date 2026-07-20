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

  it('reports dry runs as test mode even when their state says accepted', () => {
    expect(resolveReportDeliveryVerdict([{ state: 'accepted', dryRun: true }])).toBe('test_mode');
  });

  it('reports submitted, accepted, and legacy sent records as submitted only', () => {
    expect(resolveReportDeliveryVerdict([{ state: 'submitted' }])).toBe('submitted');
    expect(resolveReportDeliveryVerdict([{ state: 'accepted' }])).toBe('submitted');
    expect(resolveReportDeliveryVerdict([{ status: 'sent' }])).toBe('submitted');
  });

  it('requires authenticated callback evidence before reporting delivered', () => {
    expect(resolveReportDeliveryVerdict([{ state: 'delivered' }])).not.toBe('delivered');
    expect(
      resolveReportDeliveryVerdict([
        {
          state: 'delivered',
          callbackEvidence: { authenticatedCallback: true, state: 'delivered' },
        },
      ]),
    ).toBe('delivered');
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

  it('exposes retrying before truthful submission', async () => {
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
        json: async () => ({ data: [{ state: 'submitted' }] }),
      });
    const wait = jest.fn().mockResolvedValue(undefined);
    const onRetrying = jest.fn();
    const onSubmitted = jest.fn();
    const onDelivered = jest.fn();
    const controller = new AbortController();

    await expect(
      pollDashboardReportDelivery('report/123', {
        fetcher,
        signal: controller.signal,
        delaysMs: [1_000, 2_000],
        wait,
        onRetrying,
        onSubmitted,
        onDelivered,
      }),
    ).resolves.toBe('submitted');

    expect(wait).toHaveBeenNthCalledWith(1, 1_000, controller.signal);
    expect(wait).toHaveBeenNthCalledWith(2, 2_000, controller.signal);
    expect(onRetrying).toHaveBeenCalledTimes(1);
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(onDelivered).not.toHaveBeenCalled();
  });

  it('reports test mode without claiming a message was sent', async () => {
    const onTestMode = jest.fn();
    await expect(
      pollDashboardReportDelivery('report-test', {
        fetcher: jest.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ state: 'accepted', dryRun: true }] }),
        }),
        signal: new AbortController().signal,
        delaysMs: [0],
        wait: jest.fn().mockResolvedValue(undefined),
        onTestMode,
      }),
    ).resolves.toBe('test_mode');
    expect(onTestMode).toHaveBeenCalledTimes(1);
  });

  it('reports delivered only from authenticated callback evidence', async () => {
    const onDelivered = jest.fn();
    await expect(
      pollDashboardReportDelivery('report-delivered', {
        fetcher: jest.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                state: 'delivered',
                callbackEvidence: { authenticatedCallback: true, state: 'delivered' },
              },
            ],
          }),
        }),
        signal: new AbortController().signal,
        delaysMs: [0],
        wait: jest.fn().mockResolvedValue(undefined),
        onDelivered,
      }),
    ).resolves.toBe('delivered');
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });

  it('returns a terminal failure without misreporting delivery', async () => {
    const onFailed = jest.fn();
    const onSubmitted = jest.fn();
    const onDelivered = jest.fn();

    await expect(
      pollDashboardReportDelivery('report-404', {
        fetcher: jest.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ status: 'retry_dead' }] }),
        }),
        signal: new AbortController().signal,
        delaysMs: [0],
        wait: jest.fn().mockResolvedValue(undefined),
        onFailed,
        onSubmitted,
        onDelivered,
      }),
    ).resolves.toBe('failed');
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onDelivered).not.toHaveBeenCalled();
  });

  it('keeps a pending job tracked and treats legacy sent as submitted', async () => {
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
    ).resolves.toBe('submitted');
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([10, 20, 20]);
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
  });
});
