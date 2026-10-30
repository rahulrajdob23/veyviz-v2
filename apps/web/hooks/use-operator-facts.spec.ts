/* eslint-disable @typescript-eslint/no-require-imports */
let mockStates: unknown[] = [];
let mockStateIndex = 0;
let mockRefs: { current: unknown }[] = [];
let mockRefIndex = 0;
let mockScope: string | null = 'demo:actor:session-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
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

function render(siteId: string | null = 'site-a') {
  mockStateIndex = 0;
  mockRefIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useOperatorFacts(siteId);
}
const response = (status = 200) => ({ ok: status === 200, status, json: async () => facts });

describe('useOperatorFacts retained readings', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    mockStates = []; mockRefs = []; mockScope = 'demo:actor:session-a';
    global.fetch = jest.fn().mockResolvedValue(response()) as unknown as typeof fetch;
  });
  afterEach(() => { global.fetch = originalFetch; });

  it('retains the last authorized reading on a temporary failure and clears it on denial', async () => {
    await render().refetch();
    expect(render().facts?.areas[0].value).toBe(0);
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(503));
    await render().refetch();
    expect(render()).toMatchObject({ facts: { siteId: 'site-a' }, loading: false });
    expect(render().error).not.toBeNull();
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(403));
    await render().refetch();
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
    await pending;
    expect(render().facts).toBeNull();
  });

  it('rejects an otherwise valid response from another site', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ...response(),
      json: async () => ({ ...facts, siteId: 'site-b' }) });
    await render().refetch();
    expect(render().facts).toBeNull();
    expect(render().error).not.toBeNull();
  });
});

export {};
