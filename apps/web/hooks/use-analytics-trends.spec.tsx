/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAnalyticsTrends } from './use-analytics-trends';
import { clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope: string | null = 'demo:actor:session-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));

const payload = (entries: number) => ({ data: [], recordedActivity: {
  responseVersion: 'analytics.recorded-crossings.v1', status: 'available', tenantId: 'demo', siteId: 'site-a',
  fromInclusive: '2026-10-30T00:00:00.000Z', toExclusive: '2026-10-30T01:00:00.000Z', timezone: 'Asia/Kolkata',
  observedAt: '2026-10-30T00:30:00.000Z', coverage: 'partial', entries, exits: 0,
  buckets: [{ fromInclusive: '2026-10-30T00:00:00.000Z', toExclusive: '2026-10-30T01:00:00.000Z', label: '05:30', entries, exits: 0 }],
} });
const response = (entries: number, status = 200) => ({ ok: status === 200, status, json: async () => payload(entries) });
type Options = Parameters<typeof useAnalyticsTrends>[0];
let result: ReturnType<typeof useAnalyticsTrends>;
function Probe({ options }: { options: Options }) { result = useAnalyticsTrends(options); return null; }

describe('Analytics owner history refresh', () => {
  let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
  const originalFetch = global.fetch;
  const options: Options = { siteId: 'site-a', range: 'Day', locale: 'en', tenantId: 'demo', accessPolicy: 'policy-a', enabled: true };
  const render = async (overrides: Partial<Options> = {}) => {
    await act(async () => { root.render(React.createElement(Probe, { options: { ...options, ...overrides } })); });
  };
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    clearOperatorReadingSnapshots(); mockScope = 'demo:actor:session-a';
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    global.fetch = jest.fn().mockResolvedValue(response(3)) as unknown as typeof fetch;
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); global.fetch = originalFetch; });

  it('retains saved history through route remount while checking the owner, with its original timestamp', async () => {
    await render(); expect(result.recordedActivity?.entries).toBe(3);
    await act(async () => root.unmount()); root = createRoot(host);
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    await render();
    expect(result.loading).toBe(true);
    expect(result.recordedActivity?.observedAt).toBe('2026-10-30T00:30:00.000Z');
    expect(result.trendData[0].entries).toBe(3);
  });

  it('coalesces repeated refreshes and guarantees a trailing read for updates received during a read', async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    (global.fetch as jest.Mock).mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    await render();
    let pending!: Promise<void>;
    await act(async () => { pending = result.refetch(); void result.refetch(); void result.refetch(); });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await act(async () => { resolvers[0](response(3)); });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await act(async () => { resolvers[1](response(0)); await pending; });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(result.recordedActivity?.entries).toBe(0);
    expect(result.trendData[0].entries).toBe(0);
  });

  it('preserves history on owner failure and clears it on denial', async () => {
    await render();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(0, 503));
    await act(async () => { await result.refetch(); });
    expect(result.error).toBe(true); expect(result.recordedActivity?.entries).toBe(3);
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(0, 403));
    await act(async () => { await result.refetch(); });
    expect(result.denied).toBe(true); expect(result.recordedActivity).toBeNull();
    const count = (global.fetch as jest.Mock).mock.calls.length;
    await act(async () => { await result.refetch(); });
    expect(global.fetch).toHaveBeenCalledTimes(count);
    await act(async () => root.unmount()); root = createRoot(host);
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    await render(); expect(result.recordedActivity).toBeNull();
  });

  it('invalidates the session and clears retained readings on an unauthorized response', async () => {
    const { performLogout } = jest.requireMock('@/lib/logout') as { performLogout: jest.Mock };
    await render();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(0, 401));
    await act(async () => { await result.refetch(); });
    expect(result.recordedActivity).toBeNull();
    expect(result.denied).toBe(true);
    expect(performLogout).toHaveBeenCalledWith({ preserveTaxonomyDraft: true });
  });

  it('rejects a late response after a session switch and hides another site or policy synchronously', async () => {
    let resolveOld!: (value: unknown) => void;
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    await render();
    mockScope = 'demo:actor:session-b';
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(0));
    await render();
    await act(async () => { resolveOld(response(99)); });
    expect(result.recordedActivity?.entries).toBe(0);
    (global.fetch as jest.Mock).mockImplementation(() => new Promise(() => {}));
    await render({ siteId: 'site-b' }); expect(result.recordedActivity).toBeNull();
    await render({ accessPolicy: 'policy-b' }); expect(result.recordedActivity).toBeNull();
  });

  it('fences an old in-flight policy response even if that policy is later restored', async () => {
    let resolveOld!: (value: unknown) => void;
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    await render();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(0));
    await render({ accessPolicy: 'policy-b' });
    expect(result.recordedActivity?.entries).toBe(0);
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    await render();
    await act(async () => { resolveOld(response(99)); });
    expect(result.recordedActivity).toBeNull();
    expect(result.loading).toBe(true);
  });
});
