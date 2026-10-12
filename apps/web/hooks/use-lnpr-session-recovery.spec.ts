/** @jest-environment jsdom */

jest.mock('react', () => ({
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useState: (value: unknown) => [value, jest.fn()],
  useRef: (value: unknown) => ({ current: value }),
  useEffect: (effect: () => unknown) => effect(),
}));
jest.mock('next-auth/react', () => ({ getSession: jest.fn() }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
jest.mock('@/lib/ws-ticket', () => ({ fetchWsTicket: jest.fn() }));

describe('LPR automatic session recovery', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  it.each([401, 403])('preserves drafts only for the real 401 recovery branch (%s)', async (status) => {
    jest.clearAllMocks();
    let getSession!: jest.Mock;
    let performLogout!: jest.Mock;
    globalThis.fetch = jest.fn(async () => ({ ok: false, status } as Response));
    jest.isolateModules(() => {
      getSession = require('next-auth/react').getSession;
      performLogout = require('@/lib/logout').performLogout;
      getSession.mockResolvedValue({ tenant: 'tenant-a', idToken: 'fixture-id', expires: '' });
      const { useLnprStats } = require('./use-lnpr') as typeof import('./use-lnpr');
      useLnprStats({ enabled: true });
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    if (status === 401) {
      expect(performLogout).toHaveBeenCalledTimes(1);
      expect(performLogout).toHaveBeenCalledWith({ tenant: 'tenant-a', idToken: 'fixture-id', preserveTaxonomyDraft: true });
    } else {
      expect(performLogout).not.toHaveBeenCalled();
      expect(getSession).not.toHaveBeenCalled();
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});
