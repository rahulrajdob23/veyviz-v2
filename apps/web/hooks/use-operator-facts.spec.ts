/* eslint-disable @typescript-eslint/no-require-imports */
export {};
import { clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';
let mockStates: unknown[] = [];
let mockStateIndex = 0;
let mockRefs: { current: unknown }[] = [];
let mockRefIndex = 0;
let mockScope: string | null = 'demo:actor:session-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
jest.mock('react', () => ({
  useState: (initial: unknown) => {
    const index = mockStateIndex++;
    if (mockStates[index] === undefined) mockStates[index] = initial;
    return [mockStates[index], (next: unknown) => {
      mockStates[index] = typeof next === 'function'
        ? (next as (current: unknown) => unknown)(mockStates[index]) : next;
    }];
  },
  useRef: (initial: unknown) => mockRefs[mockRefIndex++] ??= { current: initial },
  useCallback: (callback: unknown) => callback,
  useEffect: () => undefined,
}));
const { useOperatorFacts } = require('./use-operator-facts') as typeof import('./use-operator-facts');

const facts = {
  responseVersion: 'operator.site-facts.v1', tenantId: 'demo', siteId: 'site-a', siteLabel: 'Site A',
  reportingTime: { status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null,
    window: null, reason: 'not_configured' },
  areas: [{ responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId: 'demo',
    metric: 'area_people_count', unit: 'people', calculation: 'direct_reading',
    scope: { kind: 'named_area', id: 'area-a', label: 'Area A' }, status: 'available', value: 0,
    observedAt: '2026-10-29T10:00:00.000Z', businessDate: null, timezone: null, timePolicyVersion: null,
    quality: { state: 'good' }, source: { perimeterOrBoundaryIds: ['area-a'], methodVersion: 'v2',
      exactness: 'direct_observation' } }],
  boundaries: [],
};

function render(siteId: string | null = 'site-a', policy = '', tenant: string | null = 'demo') {
  mockStateIndex = 0;
  mockRefIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useOperatorFacts(siteId, policy, tenant ?? undefined);
}
const response = (status = 200) => ({ ok: status === 200, status, json: async () => facts });

describe('useOperatorFacts retained readings', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    clearOperatorReadingSnapshots();
    mockStates = []; mockRefs = []; mockScope = 'demo:actor:session-a';
    jest.mocked(require('@/lib/logout').performLogout).mockClear();
    global.fetch = jest.fn().mockResolvedValue(response()) as unknown as typeof fetch;
  });
  afterEach(() => { global.fetch = originalFetch; });

  it('reports success only for a validated current-scope owner read', async () => {
    expect(await render().refetch()).toBe(true);
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...facts, tenantId: 'foreign' }) });
    expect(await render().refetch()).toBe(false);
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    expect(await render().refetch()).toBe(false);
    mockScope = null;
    expect(await render().refetch()).toBe(false);
  });
  it('does not request or expose retained facts without a canonical current tenant', async () => {
    expect(await render().refetch()).toBe(true);
    expect(render('site-a', '', null).facts).toBeNull();
    const calls = (global.fetch as jest.Mock).mock.calls.length;
    expect(await render('site-a', '', null).refetch()).toBe(false);
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(calls);
  });
  it('ignores a late response after tenant changes even when the site id is unchanged', async () => {
    let resolve!: (value: unknown) => void;
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const pending = render('site-a', '', 'demo').refetch();
    expect(render('site-a', '', 'other').facts).toBeNull();
    resolve(response()); expect(await pending).toBe(false);
    expect(render('site-a', '', 'other').facts).toBeNull();
  });
  it('does not clear a newer tenant zero when the previous response JSON later mismatches', async () => {
    let finishJson!: (value: unknown) => void;
    const json = jest.fn(() => new Promise(resolve => { finishJson = resolve; }));
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, status: 200, json });
    const pendingA = render('site-a', '', 'demo').refetch();
    for (let step = 0; step < 8 && !json.mock.calls.length; step++) await Promise.resolve();
    expect(json).toHaveBeenCalledTimes(1);
    const otherFacts = { ...facts, tenantId: 'other', areas: facts.areas.map(area => ({ ...area, tenantId: 'other' })) };
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, status: 200, json: async () => otherFacts });
    expect(await render('site-a', '', 'other').refetch()).toBe(true);
    expect(render('site-a', '', 'other').facts?.areas[0].value).toBe(0);
    finishJson({ ...facts, tenantId: 'foreign', areas: facts.areas.map(area => ({ ...area, tenantId: 'foreign' })) });
    expect(await pendingA).toBe(false);
    expect(render('site-a', '', 'other').facts).toMatchObject({ tenantId: 'other', areas: [{ value: 0, observedAt: '2026-10-29T10:00:00.000Z' }] });
  });

  it('removes retained readings when current authority needs revalidation', async () => {
    expect(await render().refetch()).toBe(true);
    render().invalidateRetained();
    mockStates = []; mockRefs = [];
    expect(render().facts).toBeNull();
  });

  it('retains the last authorized reading on a temporary failure and clears it on denial', async () => {
    expect(await render().refetch()).toBe(true);
    expect(render().facts?.areas[0].value).toBe(0);
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(503));
    expect(await render().refetch()).toBe(false);
    expect(render()).toMatchObject({ facts: { siteId: 'site-a' }, loading: false });
    expect(render().error).not.toBeNull();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(403));
    expect(await render().refetch()).toBe(false);
    expect(render().facts).toBeNull();
  });

  it('hides retained data synchronously when identity or site changes', async () => {
    await render().refetch();
    expect(render('site-b').facts).toBeNull();
    mockScope = 'other-tenant:actor:session-b';
    expect(render().facts).toBeNull();
    mockScope = null;
    expect(render().facts).toBeNull();
  });

  it('rejects an old response after the authenticated scope changes', async () => {
    let resolve!: (value: unknown) => void;
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = render().refetch();
    mockScope = 'demo:actor:session-b';
    render();
    resolve(response());
    expect(await pending).toBe(false);
    expect(render().facts).toBeNull();
  });

  it('logs out for a current unauthorized response and clears the retained reading', async () => {
    await render().refetch();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(401));
    await render().refetch();
    expect(render().facts).toBeNull();
    expect(require('@/lib/logout').performLogout).toHaveBeenCalledWith({ preserveTaxonomyDraft: true });
  });

  it.each(['session', 'site', 'policy'])('does not log out on a 401 from a stale %s scope', async (changed) => {
    let resolve!: (value: unknown) => void;
    (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = render().refetch();
    if (changed === 'session') mockScope = 'demo:actor:session-b';
    render(changed === 'site' ? 'site-b' : 'site-a', changed === 'policy' ? 'new-policy' : '');
    resolve(response(401));
    await pending;
    expect(require('@/lib/logout').performLogout).not.toHaveBeenCalled();
  });

  it('rejects an otherwise valid response from another site', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ...response(),
      json: async () => ({ ...facts, siteId: 'site-b' }) });
    await render().refetch();
    expect(render().facts).toBeNull();
    expect(render().error).not.toBeNull();
  });

  it('restores a recorded zero after navigation while its original owner reading is revalidated', async () => {
    await render().refetch();
    mockStates = []; mockRefs = [];
    const restored = render();
    expect(restored.facts?.areas[0].value).toBe(0);
    expect(restored.facts?.areas[0].observedAt).toBe('2026-10-29T10:00:00.000Z');
    expect(restored.loading).toBe(true);
  });

  it('coalesces simultaneous reads and runs one trailing read instead of aborting every AI update', async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    (global.fetch as jest.Mock).mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    const first = render().refetch();
    const trailing = render().refetch();
    void render().refetch();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    resolvers[0](response());
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    resolvers[1](response());
    await first; await trailing;
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(render().facts?.areas[0].value).toBe(0);
  });
});
