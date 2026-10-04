import {
  formatReportJobState,
  pollDashboardReportDelivery,
  requestDashboardReport,
  resolveReportDeliveryVerdict,
  resolveReportInitialDelivery,
} from './report-delivery-status';

describe('resolveReportDeliveryVerdict', () => {
  describe('customer report lifecycle wording', () => {
    it('covers generation, submission, delivery, retry, failure, and test-only truth', () => {
      expect(formatReportJobState('generating')).toBe('Generating report');
      expect(formatReportJobState('generated')).toBe('Report generated');
      expect(formatReportJobState('submitting')).toBe('Sending report');
      expect(formatReportJobState('submitted')).toBe('Submitted to messaging service');
      expect(formatReportJobState('delivered')).toBe('Delivered');
      expect(formatReportJobState('retrying')).toBe('Will retry');
      expect(formatReportJobState('failed')).toBe('Could not be sent');
      expect(formatReportJobState('test_only')).toBe('Test mode — no message was sent');
    });
  });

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

  it('preserves indeterminate acceptance above a dead retry and stops polling without a failure claim',async()=>{
    const job = {state:'unknown',status:'retry_dead',providerAcceptanceState:'indeterminate'};
    expect(resolveReportDeliveryVerdict([job])).toBe('unknown');
    expect(resolveReportInitialDelivery({delivery:{email:{requested:true,jobs:[job]}}})).toEqual({state:'unknown',poll:false});
    const onUnknown=jest.fn(),onFailed=jest.fn(),fetcher=jest.fn(async()=>({ok:true,status:200,json:async()=>({data:[job]})}));
    await expect(pollDashboardReportDelivery('saved-report',{fetcher,signal:new AbortController().signal,
      delaysMs:[0],wait:jest.fn(async()=>{}),onUnknown,onFailed})).resolves.toBe('unknown');
    expect(fetcher).toHaveBeenCalledTimes(1);expect(onUnknown).toHaveBeenCalledTimes(1);expect(onFailed).not.toHaveBeenCalled();
  });
});

describe('dashboard Send Report lifecycle', () => {
  it('posts immediately, returns the report id, and does not perform a recipient preflight', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ reportId: ' report-123 ',delivery:{email:{requested:true,status:'queued',jobs:[{status:'queued'}]}} }),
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

  it.each(['failed','unknown','queued','provider_accepted'])('retains saved report identity but suppresses queue callbacks/polling when %s has no jobs',async status=>{
    const onQueued=jest.fn(),onDelivery=jest.fn();
    const body={reportId:'saved-report',delivery:{email:{requested:true,status,jobs:[]}}};
    await expect(requestDashboardReport({fetcher:jest.fn(async()=>({ok:true,status:201,json:async()=>body})),
      payload:{email:true},missingReportIdMessage:'missing',onQueued,onDelivery})).resolves.toBe('saved-report');
    expect(onQueued).not.toHaveBeenCalled();
    expect(onDelivery).toHaveBeenCalledWith('saved-report',{state:status==='failed'?'failed':'unknown',poll:false});
  });

  it.each([
    [{status:'queued'},'queued',true], [{status:'retry_scheduled'},'retrying',true],
    [{status:'retry_dead',providerAcceptanceState:'rejected'},'failed',false],
    [{status:'sent',providerAcceptanceState:'accepted'},'submitted',true],
    [{status:'sent',dryRun:true},'test_mode',false],
    [{},'unknown',false],
  ])('uses real initial job truth instead of the aggregate delivery label', (job,state,poll)=>{
    expect(resolveReportInitialDelivery({delivery:{email:{requested:true,status:'queued',jobs:[job]}}})).toEqual({state,poll});
  });

  it('keeps email-off generation successful without delivery polling',()=>{
    expect(resolveReportInitialDelivery({delivery:{email:{requested:false,status:'not_requested',jobs:[]}}})).toEqual({state:'generated',poll:false});
  });

  it('notifies submission once and continues to authenticated delivery', async () => {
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
      })
      .mockResolvedValueOnce({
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
    ).resolves.toBe('delivered');

    expect(wait).toHaveBeenNthCalledWith(1, 1_000, controller.signal);
    expect(wait).toHaveBeenNthCalledWith(2, 2_000, controller.signal);
    expect(wait).toHaveBeenNthCalledWith(3, 2_000, controller.signal);
    expect(onRetrying).toHaveBeenCalledTimes(1);
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(onDelivered).toHaveBeenCalledTimes(1);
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

  it('notifies legacy submission once and continues to terminal failure', async () => {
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
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'retry_dead' }] }),
      });
    const wait = jest.fn().mockResolvedValue(undefined);
    const onSubmitted = jest.fn();
    const onFailed = jest.fn();

    await expect(
      pollDashboardReportDelivery('report-pending', {
        fetcher,
        signal: new AbortController().signal,
        delaysMs: [10, 20],
        wait,
        onSubmitted,
        onFailed,
      }),
    ).resolves.toBe('failed');
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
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
