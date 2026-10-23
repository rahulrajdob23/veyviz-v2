import * as React from 'react';
import { useSession } from 'next-auth/react';
import { performLogout } from '@/lib/logout';
import { IdleLogout } from './idle-logout';

jest.mock('react', () => ({ useRef: jest.fn(), useCallback: jest.fn(), useEffect: jest.fn() }));
jest.mock('next-auth/react', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
jest.mock('@/lib/i18n', () => ({ getBrowserLocale: () => 'ar' }));

describe('idle logout recovery', () => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-12T12:00:00Z'));
    jest.clearAllMocks();
    jest.mocked(React.useRef).mockImplementation(value => ({ current: value }));
    jest.mocked(React.useCallback).mockImplementation(callback => callback);
    jest.mocked(React.useEffect).mockImplementation(effect => { cleanup = effect() ?? undefined; });
    jest.mocked(useSession).mockReturnValue({ data: { tenant: 'gated-community', idToken: 'fixture-id', expires: '' }, status: 'authenticated', update: jest.fn() });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      location: { href: 'https://staging.veyviz.com/ar/iam?siteId=site-a#bindings', origin: 'https://staging.veyviz.com' },
      addEventListener: jest.fn(), removeEventListener: jest.fn(),
    } });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      visibilityState: 'visible', addEventListener: jest.fn(), removeEventListener: jest.fn(),
    } });
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    jest.useRealTimers();
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else Reflect.deleteProperty(globalThis, 'window');
    if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor);
    else Reflect.deleteProperty(globalThis, 'document');
  });

  it('captures the current localized destination when the idle timer fires, once', () => {
    IdleLogout();
    const idleMinutes = Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES) || 10;
    jest.advanceTimersByTime(idleMinutes * 60_000 - 1);
    expect(performLogout).not.toHaveBeenCalled();
    window.location.href = 'https://staging.veyviz.com/ar/reports?siteId=site-b&from=100&to=200#preview';
    jest.advanceTimersByTime(1);
    expect(performLogout).toHaveBeenCalledWith({
      tenant: 'gated-community', idToken: 'fixture-id',
      preserveTaxonomyDraft: true,
      redirectTo: `/login?callbackUrl=${encodeURIComponent('/ar/reports?siteId=site-b&from=100&to=200#preview')}`,
    });
    jest.advanceTimersByTime(idleMinutes * 60_000);
    expect(performLogout).toHaveBeenCalledTimes(1);
  });
});
